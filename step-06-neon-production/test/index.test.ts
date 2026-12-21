import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpRequestContext } from "@modelcontextprotocol/server";
import { buildServer } from "../src/index";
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
 * ever runs for a caller requireMcpAuth has already verified. Testing tool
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
