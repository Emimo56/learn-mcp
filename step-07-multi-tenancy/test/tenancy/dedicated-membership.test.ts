import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { resolveTenant } from "../../src/tenant";
import { connectAsIdentity } from "./fixtures";

// This file's D1 is fresh and schema-less on every Vitest run (each test file
// gets its own isolated D1 instance), so the auth migrations have to be
// applied here too — same pattern as test/index.test.ts.
const migrationFiles = import.meta.glob<string>("../../migrations/*.sql", {
	eager: true,
	query: "?raw",
	import: "default",
});

beforeAll(async () => {
	for (const path of Object.keys(migrationFiles).sort()) {
		const sql = migrationFiles[path];
		for (const line of sql.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("--"))) {
			await env.AUTH_DB.exec(line);
		}
	}
});

describe("never a member, and removal, proven for the dedicated tier", () => {
	it("a real member of one company has no access to another, even one they've never touched", async () => {
		const owner = { userId: "user-tenancy-enterprise-owner", tenant: "org-acme-enterprise" };
		const outsider = { userId: "user-tenancy-outsider", tenant: "org-acme-matrix" };

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(owner.userId, "Enterprise Owner", "enterprise-owner@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "organization" (id, name, slug, createdAt) values (?,?,?,?)')
				.bind(owner.tenant, "Acme Enterprise", "acme-enterprise", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-tenancy-enterprise-owner", owner.tenant, owner.userId, "owner", new Date().toISOString()),
		]);

		// outsider has never been added to org-acme-enterprise at all — not removed, never there.
		const neverAMember = await resolveTenant(env.AUTH_DB, { userId: outsider.userId, orgId: owner.tenant });
		expect(neverAMember).toBeNull();

		// A real membership in org-acme-enterprise grants nothing in org-acme-matrix either.
		const noAccessElsewhere = await resolveTenant(env.AUTH_DB, { userId: owner.userId, orgId: outsider.tenant });
		expect(noAccessElsewhere).toBeNull();
	});

	it("removal from the dedicated-tier company takes effect on the very next call", async () => {
		// Reuses "org-acme-enterprise" from the test above — no second organization
		// insert here, or it collides on the unique slug (the same D1-state-persists
		// gotcha noted for this exact pattern back in Prompt 3's notes).
		const owner = { userId: "user-tenancy-enterprise-owner2", tenant: "org-acme-enterprise" };
		const target = { userId: "user-tenancy-enterprise-target", tenant: owner.tenant };

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(owner.userId, "Owner2", "enterprise-owner2@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(target.userId, "Target", "enterprise-target@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-tenancy-enterprise-owner2", owner.tenant, owner.userId, "owner", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-tenancy-enterprise-target", target.tenant, target.userId, "member", new Date().toISOString()),
		]);

		let tenantContext = await resolveTenant(env.AUTH_DB, { userId: target.userId, orgId: target.tenant });
		expect(tenantContext).not.toBeNull();

		const ownerClient = await connectAsIdentity({ ...owner, role: "owner" });
		const result = await ownerClient.callTool({ name: "remove_member", arguments: { email: "enterprise-target@acme.test" } });
		expect(result.isError).toBeFalsy();

		tenantContext = await resolveTenant(env.AUTH_DB, { userId: target.userId, orgId: target.tenant });
		expect(tenantContext).toBeNull();
	});
});
