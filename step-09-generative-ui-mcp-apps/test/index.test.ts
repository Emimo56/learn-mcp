import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpRequestContext } from "@modelcontextprotocol/server";
import { buildServer } from "../src/index";
import { resolveTenant } from "../src/tenant";
// Every migration file's SQL, inlined at build time, so the one test below
// that queries `member`/`user` directly can have those tables — the test's
// own D1 is fresh and schema-less on every Vitest run, unlike the persisted
// database `npm run dev` applies migrations to. `eager: true` loads every
// match immediately instead of handing back lazy import() functions, and
// `?raw` + `import: "default"` give each one's content as plain text.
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

/**
 * Prompt 5 put a real OAuth wall in front of /mcp, so buildServer() now only
 * ever runs for a caller requireMcpAuth has already 	verified. Testing tool
 * logic by replaying that OAuth dance over HTTP would mean re-testing Better
 * Auth itself (already proven by curl in LOCAL-TESTING-STEP-04.md) on every
 * single test. Instead, each test connects an in-memory MCP client straight
 * to a server built for a chosen identity — the same `ctx.authInfo.extra`
 * shape the real /mcp route constructs after its live `member` recheck
 * (index.ts) — with no HTTP, no token, no database round trip involved.
 */
async function connectAsIdentity(identity: { userId: string; tenant: string; role: string }) {
	const ctx: McpRequestContext = {
		era: "modern",
		authInfo: { token: "", clientId: "", scopes: [], extra: identity },
	};
	const server = buildServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test-client", version: "0.0.0" });
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	return client;
}

const rashid = { userId: "user-rashid", tenant: "org-acme", role: "owner" };
const sana = { userId: "user-sana", tenant: "org-beta", role: "owner" };


describe("tenant isolation (Prompt 6)", () => {  //from step -04


	it("lets the company's owner list members, but blocks a plain member", async () => {
		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(rashid.userId, "Rashid", "rashid@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "organization" (id, name, slug, createdAt) values (?,?,?,?)')
				.bind(rashid.tenant, "Acme", "acme", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-rashid", rashid.tenant, rashid.userId, "owner", new Date().toISOString()),
		]);

		const ownerClient = await connectAsIdentity(rashid);
		const ownerResult = await ownerClient.callTool({ name: "list_company_members", arguments: {} });
		expect(ownerResult.isError).toBeFalsy();
		expect((ownerResult.structuredContent as { members: Array<{ role: string }> }).members).toEqual([
			expect.objectContaining({ role: "owner" }),
		]);

		// Not a token-claim check: a member's identity.role is re-read live
		// (index.ts), so a plain "member" is blocked even with a perfectly
		// valid, unexpired identity — the same live recheck as the Rashid
		// stale-token scenario, just caught on the write side instead.
		const memberClient = await connectAsIdentity({ userId: "user-member", tenant: rashid.tenant, role: "member" });
		const memberResult = await memberClient.callTool({ name: "list_company_members", arguments: {} });
		expect(memberResult.isError).toBe(true);
		expect((memberResult.content as Array<{ text: string }>)[0].text).toContain("Only an admin");
	});
});


describe("remove_member (Prompt 5, task 7)", () => {
	it("lets an admin remove a member, who is re-checked out on their very next call", async () => {
		const owner = { userId: "user-remove-owner", tenant: "org-remove-test", role: "owner" };
		const target = { userId: "user-remove-target", tenant: owner.tenant, role: "member" };

		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(owner.userId, "Owner", "owner-remove@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?,?,?,?,?,?)')
				.bind(target.userId, "Target", "target-remove@acme.test", 1, new Date().toISOString(), new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "organization" (id, name, slug, createdAt) values (?,?,?,?)')
				.bind(owner.tenant, "Remove Test Co", "remove-test-co", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-remove-owner", owner.tenant, owner.userId, "owner", new Date().toISOString()),
			env.AUTH_DB.prepare('insert into "member" (id, organizationId, userId, role, createdAt) values (?,?,?,?,?)')
				.bind("member-remove-target", target.tenant, target.userId, "member", new Date().toISOString()),
		]);

		let tenantContext = await resolveTenant(env.AUTH_DB, { userId: target.userId, orgId: target.tenant });
		expect(tenantContext).not.toBeNull();

		const ownerClient = await connectAsIdentity(owner);
		const result = await ownerClient.callTool({ name: "remove_member", arguments: { email: "target-remove@acme.test" } });
		expect(result.isError).toBeFalsy();

		tenantContext = await resolveTenant(env.AUTH_DB, { userId: target.userId, orgId: target.tenant });
		expect(tenantContext).toBeNull();
	});

	it("blocks a plain member from removing anyone", async () => {
		const memberClient = await connectAsIdentity({ userId: "user-remove-blocked", tenant: "org-acme", role: "member" });
		const result = await memberClient.callTool({ name: "remove_member", arguments: { email: "anyone@acme.test" } });
		expect(result.isError).toBe(true);
		expect((result.content as Array<{ text: string }>)[0].text).toContain("Only an admin");
	});
});


describe("update_company_settings (Prompt 5, task 4)", () => {
	it("blocks a plain member from updating settings", async () => {
		const memberClient = await connectAsIdentity({ userId: "user-settings-blocked", tenant: "org-acme", role: "member" });
		const result = await memberClient.callTool({ name: "update_company_settings", arguments: { currency: "EUR" } });
		expect(result.isError).toBe(true);
		expect((result.content as Array<{ text: string }>)[0].text).toContain("Only an admin");
	});
});

describe("invite_member (Prompt 5, task 5)", () => {
	it("blocks a plain member from inviting anyone", async () => {
		const memberClient = await connectAsIdentity({ userId: "user-invite-blocked", tenant: "org-acme", role: "member" });
		const result = await memberClient.callTool({ name: "invite_member", arguments: { email: "someone@acme.test", role: "member" } });
		expect(result.isError).toBe(true);
		expect((result.content as Array<{ text: string }>)[0].text).toContain("Only an admin");
	});
});

describe("widgets (Prompt 4)", () => {
	it("list_orders still returns the same data, now with a widget attached", async () => {
		// org-acme (the `rashid` fixture) has no seeded tenant-router row, only
		// D1 auth data — use a seeded, routable tenant for this DB-backed call.
		const client = await connectAsIdentity({ userId: "user-widgets", tenant: "org-acme-matrix", role: "owner" });

		const result = await client.callTool({ name: "list_orders", arguments: {} });
		expect(result.isError).toBeFalsy();
		expect(result.structuredContent).toHaveProperty("orders");
		expect(result.structuredContent).toHaveProperty("nextCursor");
	});

	it("serves the orders-table widget as a real ui:// resource", async () => {
		const client = await connectAsIdentity(rashid);

		const { resources } = await client.listResources();
		const widget = resources.find((r) => r.uri === "ui://widgets/orders-table.html");
		expect(widget).toBeDefined();

		const { contents } = await client.readResource({ uri: "ui://widgets/orders-table.html" });
		expect(contents[0].mimeType).toBe("text/html;profile=mcp-app");
		const widgetContent = contents[0];
		if (!("text" in widgetContent)) throw new Error("expected text content");
		expect(widgetContent.text).toContain("<script");
	});
});

describe("widgets (Prompt 5)", () => {
	it("serves the sales-chart and order-form widgets as real ui:// resources", async () => {
		const client = await connectAsIdentity(rashid);

		const { resources } = await client.listResources();
		const uris = resources.map((r) => r.uri);
		expect(uris).toContain("ui://widgets/sales-chart.html");
		expect(uris).toContain("ui://widgets/order-form.html");

		const { contents } = await client.readResource({ uri: "ui://widgets/sales-chart.html" });
		const content = contents[0];
		if (!("text" in content)) throw new Error("expected text content");
		expect(content.text).toContain("<script");
	});
});
