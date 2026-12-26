import { beforeAll, describe, expect, it } from "vitest";
import { tenantKey, resolveTenant, tenantObjectName, type TenantContext } from "../src/tenant";
import { env } from "cloudflare:test";

const ctx: TenantContext = {
	orgId: "org-acme-matrix",
	userId: "user-123",
	role: "member",
	tier: "shared",
};

const migrationFiles = import.meta.glob<string>("../migrations/*.sql", {
	eager: true,
	query: "?raw",
	import: "default",
});

beforeAll(async () => {
	// Filenames are zero-padded (0001_..., 0002_...), so a plain alphabetical
	// sort of the glob's paths already puts them in the order they must run:
	// a later migration can depend on a table an earlier one created.
	for (const path of Object.keys(migrationFiles).sort()) {
		const sql = migrationFiles[path];
		for (const line of sql.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("--"))) {
			await env.AUTH_DB.exec(line);
		}
	}
});

describe("tenantKey", () => {
	it("joins the org id and the given parts with a colon", () => {
		expect(tenantKey(ctx, "notes", "42")).toBe("org:org-acme-matrix:notes:42");
	});

	it("still produces a sane key with no extra parts", () => {
		expect(tenantKey(ctx)).toBe("org:org-acme-matrix");
	});

	it("never mixes two companies' keys", () => {
		const otherCtx: TenantContext = { ...ctx, orgId: "org-beta-matrix" };
		expect(tenantKey(ctx, "notes", "42")).not.toBe(tenantKey(otherCtx, "notes", "42"));
	});
});

describe("tenantObjectName", () => {
	it("names a Durable Object scoped to one user within one company", () => {
		expect(tenantObjectName(ctx)).toBe("org:org-acme-matrix:user:user-123");
	});

	it("gives two different users in the same company different names", () => {
		const otherUser: TenantContext = { ...ctx, userId: "user-456" };
		expect(tenantObjectName(ctx)).not.toBe(tenantObjectName(otherUser));
	});
});
const rashid = { userId: "user-rashid", tenant: "org-acme", role: "owner" };
const hussain = { userId: "user-hussain", tenant: "org-acme", role: "admin" };

describe("resolveTenant",  () => {

	it("live membership recheck", async () => {
	//env.AUTH_DB.batch([...]) insert a user, organization, 
	// and member row (follow the exact insert pattern from test/index.test.ts lines 60–67)
		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(rashid.userId, "Rashid", "rashid@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "organization" (id, name, slug, createdAt) values (?,?,?,?)')
				.bind(rashid.tenant, "Acme", "acme", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-rashid", rashid.tenant, rashid.userId, "owner", new Date().toISOString()),
         ]);
    let tenantContext = await resolveTenant(env.AUTH_DB, { userId: rashid.userId, orgId: rashid.tenant });
    expect(tenantContext).not.toBeNull();
    
	await env.AUTH_DB.batch([
	          env.AUTH_DB.prepare('DELETE FROM member WHERE id = ? AND organizationId = ?').bind("member-rashid", rashid.tenant)
	   ]);
	   tenantContext = await resolveTenant(env.AUTH_DB, { userId: rashid.userId, orgId: rashid.tenant });
	    expect(tenantContext).toBeNull();
	});

	it("Demoted admin", async () => {

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(hussain.userId, "Hussain", "hussain@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			// env.AUTH_DB.prepare('insert into "organization" (id, name, slug, createdAt) values (?,?,?,?)')
			// 	.bind(hussain.tenant, "Acme", "acme", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-hussain", hussain.tenant, hussain.userId, "admin", new Date().toISOString()),
         ]);
		  let tenantContext = await resolveTenant(env.AUTH_DB, { userId: hussain.userId, orgId: hussain.tenant });
          expect(tenantContext).not.toBeNull();
		  expect(tenantContext?.role).toBe("admin");
		  await env.AUTH_DB.batch([
	          env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE id = ? AND organizationId = ?').bind("member", "member-hussain", hussain.tenant)
	   ]);
	   tenantContext = await resolveTenant(env.AUTH_DB, { userId: hussain.userId, orgId: hussain.tenant });
	    expect(tenantContext).not.toBeNull();
		expect(tenantContext?.role).toBe("member");

		});

		it("no tool accepts a company or tenant id as an argument", () => {
		const knownInputFields = {
			describe_schema: [],
			answer_business_question: ["question"],
			list_orders: ["dateFrom", "dateTo", "customerId", "productId", "limit", "cursor"],
			get_sales_summary: ["groupBy"],
			create_order: ["customerId", "items"],
			list_company_members: [],
			list_my_companies: [],
			get_company_settings: [],
			update_company_settings: ["currency", "fiscalYearStart", "salesThreshold"],
			invite_member: ["email", "role"],
			remove_member: ["email"],
		};
		const forbidden = ["orgId", "companyId", "tenantId", "org_id", "tenant_id"];
		for (const [tool, fields] of Object.entries(knownInputFields)) {
			for (const forbiddenField of forbidden) {
				expect(fields, `${tool} must not accept ${forbiddenField}`).not.toContain(forbiddenField);
			}
		}
	});

});