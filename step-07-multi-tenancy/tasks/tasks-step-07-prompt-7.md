# Step 07 — Prompt 7: Prove isolation

## Prompt 7 — Prove isolation

**The prompt, verbatim (from `README.md`, "Build it with Claude Code," instruction 7):**

> Create test/tenancy/ (inside the existing test/ folder, so the copied Vitest config runs it) with two companies, one shared-tier and one dedicated, and tests that act as company A and try to reach company B through every tool, resource and prompt: guessed order IDs, note and resource URIs, KV keys, a query with its WHERE clause removed (RLS must still block it), switching to a company the user doesn't belong to, and access after removal. Every attempt must fail, and the suite must run with npm test. Record the results in TENANCY.md.

**Two things worth saying up front, before the tasks:**

1. **"Every tool, resource and prompt"** — this server, as it stands today, has no `registerResource` or `registerPrompt` calls at all. Every piece of data this server exposes goes through a tool (`list_orders`, `get_company_settings`, etc.). The running example's early "notes" resources (steps 2–4) were dropped once the sales data moved to Neon in step 5. So "resource and prompt" isolation doesn't apply yet — there's nothing of that kind to test. This gets written down as a finding in `TENANCY.md`, not silently skipped.
2. **"One shared-tier and one dedicated"** — every existing cross-tenant test (`test/tenant-isolation.test.ts`, from Prompt 3) uses two *shared-tier* companies (`org-acme-matrix`, `org-beta-matrix`), both on the same Hyperdrive binding. Nothing yet proves isolation **across the shared/dedicated boundary** — a dedicated company (`org-acme-enterprise`, its own Hyperdrive, its own Neon branch) attacking a shared-tier company, or vice versa. That's the main genuinely new thing this prompt adds, not a rerun of Prompt 3's tests.

**Broken into 7 tasks:**
1. Seed `org-acme-enterprise` with real sample data, and set up `test/tenancy/` with a shared fixtures helper so every test file in the folder reuses one set of identities and helpers.
2. Cross-tenant via tool arguments, across the shared/dedicated boundary — the dedicated company attacks the shared company's orders, and the shared company attacks the dedicated company's orders.
3. A forged pagination cursor — build a `list_orders` cursor from one company's own data, feed it to the other company, confirm nothing leaks.
4. The KV settings cache — confirm `get_company_settings`'s cache key can never be guessed or crossed, because it's built only from the verified identity, never from tool input.
5. A query with its `WHERE` clause removed — proves RLS alone blocks an unscoped `SELECT *`, not just the application remembering to filter.
6. Never-a-member, and access after removal — proven for the dedicated tier this time (Prompt 5's task 7 already proved removal for a shared-tier company).
7. Record the results in `TENANCY.md`, including the "no resources or prompts exist yet" finding.

### Task 1 — Seed `org-acme-enterprise`, set up `test/tenancy/` fixtures ✅ done

**Purpose:** two things need to exist before any cross-tier test can run:

1. **Real data for the dedicated company.** `org-acme-enterprise` has had a schema (via migrations) since Prompt 4, but nothing has ever put sample customers, products or orders into it — every existing test attacks between `org-acme-matrix` and `org-beta-matrix`, both shared-tier. Without real rows on the dedicated branch, there's nothing for a cross-tier attack to even try to reach.
2. **One shared fixtures file**, so `test/tenancy/`'s several test files (tasks 2–6) don't each redefine `connectAsIdentity()` and `firstCustomerAndProduct()` from scratch — they already exist in `test/tenant-isolation.test.ts`; this task copies that same pattern into one file the new tests import from.

**Why seeding the dedicated branch needs its own careful step, not just `npm run seed:my-company`:** that script reads `DATABASE_URL` from `.dev.vars`, which is permanently pointed at the **shared** `step-07` branch (Part 3 of `NOTES.md`). To seed the dedicated branch instead, `DATABASE_URL` has to point at *that* branch's **owner** connection string for one throwaway run — the same pattern already used in Prompt 4, task 5 to apply migrations there, done directly in your own terminal so the connection string never has to go into chat.

**Manual instructions:**
1. In your own terminal, inside `step-07-multi-tenancy/`, get the `step-07-enterprise-acme` Neon branch's **owner** connection string from the Neon console (same branch Prompt 4, task 5 created).
2. Run the seed script with `DATABASE_URL` set only for that one command (PowerShell):
   ```powershell
   $env:DATABASE_URL = "<step-07-enterprise-acme owner connection string>"; npx tsx scripts/seed-my-company.ts org-acme-enterprise; Remove-Item Env:\DATABASE_URL
   ```
   That seeds `org-acme-enterprise` with the same sample customers/products/categories/orders every other company's seed copies from the `demo` org — each fresh branch gets its own `demo` rows from migration `0002_normalize_to_3nf.sql`, so this works the same way it did for `org-acme-matrix`/`org-beta-matrix`.
3. Create the `test/tenancy/` folder, and add `test/tenancy/fixtures.ts` (not a `.test.ts` file, so Vitest won't try to run it as its own suite).
4. Run `npm run typecheck`, then `npm test`, to confirm nothing broke (no new tests yet — this task is just the fixtures).

**Code** (`test/tenancy/fixtures.ts` — new file):
```ts
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpRequestContext } from "@modelcontextprotocol/server";
import { buildServer } from "../../src/index";
import { forTenant } from "../../src/tenant";
import type { Pool } from "pg";

/** Two shared-tier companies (Prompt 3's own fixtures), plus the one dedicated company (Prompt 4, task 5). */
export const acme = { userId: "user-acme", tenant: "org-acme-matrix", role: "owner" };
export const beta = { userId: "user-beta", tenant: "org-beta-matrix", role: "owner" };
export const acmeEnterprise = { userId: "user-acme-enterprise", tenant: "org-acme-enterprise", role: "owner" };

export async function connectAsIdentity(identity: { userId: string; tenant: string; role: string }) {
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

export async function firstCustomerAndProduct(pool: Pool, tenant: string) {
	return await forTenant(pool, tenant, async (client) => {
		const customer = await client.query("SELECT customer_id FROM customers LIMIT 1");
		const product = await client.query("SELECT product_id FROM products LIMIT 1");
		return {
			customerId: String(customer.rows[0].customer_id),
			productId: String(product.rows[0].product_id),
		};
	});
}
```

**Code** (which pool each company needs — `env.HYPERDRIVE` for the two shared-tier companies, `env.HYPERDRIVE_ENTERPRISE_ACME` for the dedicated one; each test file in `test/tenancy/` picks the right one per company, same as `getPoolForOrg()` does inside the server itself):
```ts
import { Pool } from "pg";
import { env } from "cloudflare:test";

const sharedPool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
const enterprisePool = new Pool({ connectionString: env.HYPERDRIVE_ENTERPRISE_ACME.connectionString });
```

Run the seed command, add the fixtures file, run `npm run typecheck` and `npm test`, and tell me the results.

**Verified:** `org-acme-enterprise` seeded successfully (confirmed by a throwaway test querying it through the connector role via `env.HYPERDRIVE_ENTERPRISE_ACME`, which returned a real customer and product row, then deleted — not part of the permanent suite). `test/tenancy/fixtures.ts` created exactly as proposed. Typecheck clean; `npm test` — 7 test files, 34 tests, all still passing (no new tests yet, as expected — this task only adds fixtures, same pre-existing `pg-cloudflare` socket-teardown noise in the console as always, unrelated and unaffected). Note: the enterprise branch's `step06_connector` password appeared in plaintext in the throwaway check's console output — folded into the existing standing reminder in `NOTES.md` to rotate both branches' passwords once step-07 is fully wrapped up.

### Task 2 — Cross-tenant across the shared/dedicated boundary ✅ done

**Purpose:** the main genuinely new thing this prompt asks for. Every existing cross-tenant test pits two *shared-tier* companies against each other — isolated only by RLS's `org_id` filter, both on the same Hyperdrive binding, same Neon branch. Never tested: the tenant *router* itself (`getPoolForOrg()` in `src/tenant.ts`), which picks a *different Hyperdrive binding entirely* depending on a company's tier. If that routing logic ever had a bug, a shared-tier company could end up querying the dedicated company's actual database, or vice versa — RLS alone can't catch that, since RLS only enforces isolation *within one database*, not which database a request lands on.

So this task reruns the same two attacks Prompt 3 already proved for two shared companies (`list_orders` filtered by another company's real `customerId`, and `create_order` against another company's real `customerId`) — this time with one company on each side of the shared/dedicated boundary, in both directions (a routing bug could plausibly be one-directional, so only testing one side could pass by accident).

**Code** (`test/tenancy/cross-tier.test.ts`):
```ts
import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { env } from "cloudflare:test";
import { acmeEnterprise, beta, connectAsIdentity, firstCustomerAndProduct } from "./fixtures";

describe("cross-tenant across the shared/dedicated boundary", () => {
	it("the dedicated company can't see or touch the shared company's orders", async () => {
		const sharedPool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
		const enterprisePool = new Pool({ connectionString: env.HYPERDRIVE_ENTERPRISE_ACME.connectionString });
		try {
			const betaIds = await firstCustomerAndProduct(sharedPool, beta.tenant);
			const enterpriseIds = await firstCustomerAndProduct(enterprisePool, acmeEnterprise.tenant);

			const enterpriseClient = await connectAsIdentity(acmeEnterprise);

			const listResult = await enterpriseClient.callTool({
				name: "list_orders",
				arguments: { customerId: betaIds.customerId, limit: 50 },
			});
			expect(listResult.isError).toBeFalsy();
			expect((listResult.structuredContent as { orders: unknown[] }).orders).toEqual([]);

			const createResult = await enterpriseClient.callTool({
				name: "create_order",
				arguments: { customerId: betaIds.customerId, items: [{ productId: enterpriseIds.productId, quantity: 1 }] },
			});
			expect(createResult.isError).toBe(true);
			expect((createResult.content as Array<{ text: string }>)[0].text).toBe(`Customer ${betaIds.customerId} was not found.`);
		} finally {
			await sharedPool.end().catch(() => {});
			await enterprisePool.end().catch(() => {});
		}
	});

	it("the shared company can't see or touch the dedicated company's orders", async () => {
		const sharedPool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
		const enterprisePool = new Pool({ connectionString: env.HYPERDRIVE_ENTERPRISE_ACME.connectionString });
		try {
			const betaIds = await firstCustomerAndProduct(sharedPool, beta.tenant);
			const enterpriseIds = await firstCustomerAndProduct(enterprisePool, acmeEnterprise.tenant);

			const betaClient = await connectAsIdentity(beta);

			const listResult = await betaClient.callTool({
				name: "list_orders",
				arguments: { customerId: enterpriseIds.customerId, limit: 50 },
			});
			expect(listResult.isError).toBeFalsy();
			expect((listResult.structuredContent as { orders: unknown[] }).orders).toEqual([]);

			const createResult = await betaClient.callTool({
				name: "create_order",
				arguments: { customerId: enterpriseIds.customerId, items: [{ productId: betaIds.productId, quantity: 1 }] },
			});
			expect(createResult.isError).toBe(true);
			expect((createResult.content as Array<{ text: string }>)[0].text).toBe(`Customer ${enterpriseIds.customerId} was not found.`);
		} finally {
			await sharedPool.end().catch(() => {});
			await enterprisePool.end().catch(() => {});
		}
	});
});
```

**Verified:** typecheck clean; `npm test` — 8 test files, 36 tests (34 + these 2 new ones), all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as always — unrelated, unaffected). Both directions across the shared/dedicated boundary hold: neither `list_orders` nor `create_order` can see or touch the other side's customer, regardless of which Hyperdrive binding each company's identity routes to.

### Task 3 — A forged pagination cursor ✅ done

**Purpose:** `list_orders`'s pagination cursor (`src/index.ts`) is plain `btoa(JSON.stringify({ date, id }))` — not signed or encrypted. Anyone who gets a cursor back from their own `list_orders` call can decode it, see its shape, and build their own cursor claiming to be positioned after any `(date, id)` pair they like — including one copied straight from another company's real order. This task does exactly that: company A takes a cursor built from company B's real order and feeds it into its own call.

**Why the test exists even though the design already looks safe:** the cursor only ever adds one extra `WHERE` condition, ANDed together with `o.org_id = $1` (company A's own id) — and RLS enforces that same `org_id` filter underneath regardless. So a forged cursor can only ever change where in A's own rows the page starts; it has no way to reach into B's rows. The test's job is to actually prove that rather than just trust the reasoning: the call must succeed without error, and none of the rows it returns may ever be B's real order.

**Code** (`test/tenancy/forged-cursor.test.ts`):
```ts
import { describe, expect, it } from "vitest";
import { acme, beta, connectAsIdentity } from "./fixtures";

describe("a forged pagination cursor can't cross tenants", () => {
	it("feeding another company's real cursor into list_orders never returns their data", async () => {
		const betaClient = await connectAsIdentity(beta);
		const betaFirstPage = await betaClient.callTool({ name: "list_orders", arguments: { limit: 1 } });
		expect(betaFirstPage.isError).toBeFalsy();
		const betaOrders = (betaFirstPage.structuredContent as { orders: Array<{ orderId: string; orderDate: string }> }).orders;
		expect(betaOrders.length).toBeGreaterThan(0);
		const betaOrder = betaOrders[0];

		// Build the exact cursor list_orders itself would build from beta's own
		// row — nothing stops anyone from reconstructing this: it's plain
		// base64 JSON, not signed or opaque to the caller.
		const forgedCursor = btoa(JSON.stringify({ date: betaOrder.orderDate, id: betaOrder.orderId }));

		const acmeClient = await connectAsIdentity(acme);
		const acmeResult = await acmeClient.callTool({
			name: "list_orders",
			arguments: { cursor: forgedCursor, limit: 50 },
		});

		// The cursor is accepted (it's valid JSON — forging it isn't an error
		// in itself), but it can only ever skip ahead within acme's own rows.
		expect(acmeResult.isError).toBeFalsy();
		const acmeOrders = (acmeResult.structuredContent as { orders: Array<{ orderId: string }> }).orders;
		expect(acmeOrders.every((o) => o.orderId !== betaOrder.orderId)).toBe(true);
	});
});
```

**Verified:** typecheck clean; `npm test` — 9 test files, 37 tests (36 + this new one), all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as always — unrelated, unaffected). A cursor forged from another company's real order is accepted without error but never surfaces that company's data.

### Task 4 — The KV settings cache can't cross tenants ✅ done

**Purpose:** `get_company_settings` caches under `tenantKey({ orgId: identity.tenant }, "settings")`, and takes no arguments at all — the only thing that decides which key gets read or written is `identity.tenant`, from the verified token, never from tool input. So there's no tool-level way for company A to even construct a request naming company B's key — there's no parameter to put it in. This task proves that directly rather than just by reading the code: seed two **different** cached values straight into KV, one under each company's own real key, then confirm each company's own `get_company_settings` call returns only its own value.

**Code** (`test/tenancy/kv-settings-cache.test.ts`):
```ts
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { acme, beta, connectAsIdentity } from "./fixtures";
import { tenantKey } from "../../src/tenant";

describe("the company-settings KV cache never crosses tenants", () => {
	it("each company's cached settings are keyed by its own verified identity, never crossable", async () => {
		const acmeSettings = { currency: "USD", fiscalYearStart: 1, salesThreshold: 1000 };
		const betaSettings = { currency: "EUR", fiscalYearStart: 4, salesThreshold: 5000 };

		await env.SETTINGS_KV.put(tenantKey({ orgId: acme.tenant }, "settings"), JSON.stringify(acmeSettings), { expirationTtl: 60 });
		await env.SETTINGS_KV.put(tenantKey({ orgId: beta.tenant }, "settings"), JSON.stringify(betaSettings), { expirationTtl: 60 });

		try {
			const acmeClient = await connectAsIdentity(acme);
			const acmeResult = await acmeClient.callTool({ name: "get_company_settings", arguments: {} });
			expect(acmeResult.isError).toBeFalsy();
			expect(acmeResult.structuredContent).toEqual(acmeSettings);

			const betaClient = await connectAsIdentity(beta);
			const betaResult = await betaClient.callTool({ name: "get_company_settings", arguments: {} });
			expect(betaResult.isError).toBeFalsy();
			expect(betaResult.structuredContent).toEqual(betaSettings);
		} finally {
			// Clean up so this doesn't leak a stale cached value into another test/run.
			await env.SETTINGS_KV.delete(tenantKey({ orgId: acme.tenant }, "settings"));
			await env.SETTINGS_KV.delete(tenantKey({ orgId: beta.tenant }, "settings"));
		}
	});
});
```

**Verified:** typecheck clean; `npm test` — 10 test files, 38 tests (37 + this new one), all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as always — unrelated, unaffected). Each company's cached settings are returned only to that company, even with two different cached values seeded side by side.

### Task 5 — A query with its `WHERE` clause removed ✅ done

**Purpose:** every tool is careful to add `WHERE org_id = $1` to its SQL — but that's the *second* line of defense, not the first. This task proves the first line directly: **even a query naming no `org_id` filter at all** still gets filtered by Postgres's row-level security policy underneath. RLS isn't a convention developers have to remember in every query — it's enforced by the database itself regardless of the application code. The test also reuses the **same pooled connection** for both companies, one right after another, which ties to `forTenant()`'s "one company per transaction" design (book lesson 19.9): proving its `set_config(...)` genuinely resets per transaction, instead of leaking one company's setting into the next call on a reused connection.

**Code** (`test/tenancy/unscoped-query.test.ts`):
```ts
import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { env } from "cloudflare:test";
import { acme, beta } from "./fixtures";
import { forTenant } from "../../src/tenant";

describe("RLS alone blocks a query with no WHERE clause at all", () => {
	it("a totally unscoped SELECT still returns only the current company's rows", async () => {
		const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
		try {
			// No "WHERE org_id = ..." anywhere in this query — RLS is the only thing
			// that could possibly be filtering these rows by company.
			const acmeRows = await forTenant(pool, acme.tenant, (client) =>
				client.query<{ org_id: string }>("SELECT org_id FROM customers"));
			expect(acmeRows.rows.length).toBeGreaterThan(0);
			expect(acmeRows.rows.every((r) => r.org_id === acme.tenant)).toBe(true);

			// Same pooled connection, right after — proving forTenant() resets the
			// company per transaction instead of leaking acme's setting into this one.
			const betaRows = await forTenant(pool, beta.tenant, (client) =>
				client.query<{ org_id: string }>("SELECT org_id FROM customers"));
			expect(betaRows.rows.length).toBeGreaterThan(0);
			expect(betaRows.rows.every((r) => r.org_id === beta.tenant)).toBe(true);
		} finally {
			await pool.end().catch(() => {});
		}
	});
});
```

**Verified:** typecheck clean; `npm test` — 11 test files, 39 tests (38 + this new one), all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as always — unrelated, unaffected). RLS alone holds with no application-level filter at all, even reusing one pooled connection across both companies in sequence.

### Task 6 — Never a member, and removal, for the dedicated tier ✅ done

**Purpose:** two gaps Prompts 3 and 5 hadn't closed. First, "switching to a company the user doesn't belong to" had never actually been tested on its own — every existing test was about someone *removed* or *demoted*, never someone who was simply never added. Second, the dedicated tier had never been run through `resolveTenant()` at all. Since Better Auth's D1 membership data is **not** tenant-routed the way Neon business data is (every company, shared or dedicated, uses the same D1 database), tier shouldn't matter to `resolveTenant()` — this task proves that assumption rather than just stating it, by rerunning Prompt 5 task 7's removal check against `org-acme-enterprise`.

**Code** (`test/tenancy/dedicated-membership.test.ts`):
```ts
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
```

**Pitfall hit and fixed:** the first version used `env.AUTH_DB` without applying the auth migrations first, and failed with `D1_ERROR: no such table: user` — every test *file* gets its own fresh, schema-less D1 instance, so the migration-loading `beforeAll` from `test/index.test.ts` had to be copied in here too (with the glob path adjusted from `../migrations/*.sql` to `../../migrations/*.sql`, since this file is one directory deeper).

**Verified:** typecheck clean; `npm test` — 12 test files, 41 tests (39 + these 2 new ones), **1 pre-existing failure, unrelated to this task** (see the standalone finding below) — both of this task's new tests pass. Neither "never a member" nor "removed" grants access, for the dedicated tier exactly as already proven for the shared tier.

**Finding — a pre-existing, unrelated flake surfaced while verifying this task, fixed afterward at the user's request:** `test/tenant-isolation.test.ts`'s "a new order created by one company is invisible to another" (from Prompt 3) failed with `expected 50 to be 51`. Investigated with a throwaway check (since deleted): `create_order` has no cleanup, so every test run across every session had left one more permanent order in Neon for acme's first customer — that count had reached 58, past `list_orders`'s hard page cap of 50, so the test's `before + 1` assertion could never pass through that capped count again.

**Fix applied** (`test/tenant-isolation.test.ts`): added an `orderCountFor()` helper that counts directly against the database (`SELECT COUNT(*) FROM orders WHERE customer_id = $1`, inside `forTenant()`) instead of through `list_orders`'s capped page; switched the test's before/after counts to use it; added a direct check that the newly created order's id never appears in beta's own `list_orders` result (the isolation claim the test is actually about); and deleted the order the test creates in a `finally` block, so the count stops growing on every future run — removing the root cause, not just working around today's number.

**Verified:** typecheck clean; `npm test` run twice in a row — 12 test files, 41 tests, all passing both times (confirming the fix is stable, not a one-off). The pre-existing flake is now resolved.

### Task 7 — Record the results in `TENANCY.md` ✅ done

**Purpose:** Prompt 7's own instructions ask for the results to be recorded in `TENANCY.md`. §6 (the "no resources or prompts" finding) was already written ahead of schedule in Task 1's lead-up; this task adds the closing piece — a table of all six attack angles and their outcome, plus the pre-existing Prompt 3 flake surfaced in Task 6.

**What was added:** a new `## 7. Prompt 7: results` section in `TENANCY.md`, with a table listing each `test/tenancy/` file, what it attacks, and its result, followed by the pre-existing-flake note from Task 6.

## Prompt 7 — done

All 7 tasks complete. `test/tenancy/` now holds 6 files (`fixtures.ts` plus 5 test files, 2 of which — `cross-tier.test.ts` — cover both directions of the shared/dedicated boundary, for 7 new tests total across the new files) attacking: the shared/dedicated boundary via tool arguments, a forged pagination cursor, the KV settings cache, an unscoped query (RLS alone), and never-a-member/removal for the dedicated tier. Every attempt failed. `TENANCY.md` §§6–7 record the "no resources or prompts exist yet" finding and the full results table. A pre-existing, unrelated flake in a Prompt 3 test (surfaced while verifying Task 6, whose own accumulated order data had exceeded `list_orders`'s page cap) was fixed at the user's request — see Task 6's finding above. Final state: typecheck clean; `npm test` run twice — 12 test files, 41 tests, all passing both times.
