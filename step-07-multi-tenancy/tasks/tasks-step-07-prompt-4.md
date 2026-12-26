# Step 07 — Prompt 4: tenant router

## Prompt 4 — tenant router

Original prompt (step README, instruction 4):

> Add a tenants table (org_id, tier, database binding name) and a tenant router that returns the right database client: shared-tier companies use the shared Hyperdrive config with the company set for one transaction (as in step 6), and an enterprise company uses its own Hyperdrive config pointing at its own Neon database. Create that dedicated database and its own Hyperdrive config the same way as in step 6 (you write hyperdrive.json without the password, I run npx cf hyperdrive create and give you the ID), apply the same numbered migrations to both, and add an npm script that runs migrations across every tenant database. Make sure no tool code knows which tier it is using.

Broken into 7 small tasks, done one at a time.

1. **Create the `tenants` table** (`org_id`, `tier`, `database_binding_name`) — a new numbered migration in `db/migrations/`.
2. **Seed today's companies into it** — both existing companies (acme, beta) as `tier: "shared"`, pointed at the `HYPERDRIVE` binding.
3. **Build the tenant router** — a function that, given an org id, looks up its row in `tenants` and returns the right `Pool` (rework `src/db.ts`'s single global pool into one pool per binding name, cached).
4. **Swap every tool's `getPool(env)` call for the router** — so no tool code ever branches on, or even sees, which tier a company is on.
5. **Set up one dedicated enterprise company by hand** — a new Neon database, a new Hyperdrive config, a new binding in `cloudflare.config.ts` (the `hyperdrive.json`-without-password / `cf hyperdrive create` / give-me-the-ID pattern from step 6).
6. **Migrate every tenant database with one command** — an npm script that runs the same numbered migrations across the shared database and every dedicated one.
7. **Prove it** — a test where a shared-tier company's queries land in the shared database and a dedicated company's queries land in its own, with no tool-level tier check anywhere.

### Task 1 — Create the `tenants` table ✅ done

**Purpose:** nothing in the database currently says what tier a company is on, or which database/Hyperdrive binding its queries should go through — `resolveTenant()` just hardcodes `tier: "shared"` for everyone because there's nowhere real to look it up. This table is that lookup: one row per company, naming its tier and the exact Cloudflare binding name (from `cloudflare.config.ts`) that serves it. Every later task in this prompt reads from it — the router (task 3) to decide where a query goes, the migration script (task 6) to know which databases exist.

**Why it's not RLS-protected:** this table is metadata *about* companies, read by infrastructure code (the router), not business data belonging to any one company — so it lives in the shared Neon branch like any other reference table, no `org_id` policy needed.

**Instructions:**
1. Create `db/migrations/0007_create_tenants_table.sql` (next number after `0006_grant_sequence_privileges.sql`).
2. Write the table with `org_id` as primary key, `tier` restricted by a `CHECK` constraint (not a Postgres enum — a `CHECK` is a one-line change to add a third tier later; an enum needs its own `ALTER TYPE` migration), `database_binding_name` as plain text (there's no table of "bindings" to foreign-key to — bindings live in `cloudflare.config.ts`, a file, not a table), and a `created_at` timestamp.
3. Apply it with `npm run db:migrate` (the existing migration runner — tracks what's applied in `schema_migrations`, so it's safe to rerun; reads the owner `DATABASE_URL` from `.dev.vars`, so run it in your own terminal, not through Claude).

**Code** (`db/migrations/0007_create_tenants_table.sql`):
```sql
CREATE TABLE tenants (
	org_id TEXT PRIMARY KEY,
	tier TEXT NOT NULL CHECK (tier IN ('shared', 'dedicated')),
	database_binding_name TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

**Verified:** `npm run db:migrate` applied `0007_create_tenants_table.sql` against the step-07 Neon branch.

### Task 2 — Seed today's companies into `tenants` ✅ done

**Purpose:** the router (task 3) looks up a company's row in `tenants` before it can send a query anywhere — a company with no row has nowhere to route to. Every `org_id` with real data needs a row before the router goes live.

**Checked which companies actually exist** in the step-07 branch (`SELECT org_id, count(*) FROM customers GROUP BY org_id`) rather than assuming it was just acme/beta: five distinct `org_id`s, each with 8 rows — `org-acme-matrix`, `org-beta-matrix`, `demo` (all from `scripts/seed-my-company.ts`/earlier fixtures), plus two Better Auth-generated org ids (`27OqfeP5QzbeGolKRVocupxv7OZ7maKH`, `ZrMewExKxmP724CdgpzN2cAGlX6IDU8w`) from real sign-ins during earlier testing. All five needed a row, not just the two named ones.

**Instructions:**
1. Create `db/migrations/0008_seed_tenants.sql`.
2. Insert all five as `tier: 'shared'`, `database_binding_name: 'HYPERDRIVE'` — the only binding that exists until task 5.
3. Use `ON CONFLICT (org_id) DO NOTHING` so rerunning (or a later step copying this migration forward) never fails.
4. Apply with `npm run db:migrate` (owner role, your own terminal, real remote Neon branch — same as task 1).

**Code** (`db/migrations/0008_seed_tenants.sql`):
```sql
INSERT INTO tenants (org_id, tier, database_binding_name) VALUES
	('org-acme-matrix', 'shared', 'HYPERDRIVE'),
	('org-beta-matrix', 'shared', 'HYPERDRIVE'),
	('demo', 'shared', 'HYPERDRIVE'),
	('27OqfeP5QzbeGolKRVocupxv7OZ7maKH', 'shared', 'HYPERDRIVE'),
	('ZrMewExKxmP724CdgpzN2cAGlX6IDU8w', 'shared', 'HYPERDRIVE')
ON CONFLICT (org_id) DO NOTHING;
```

**Verified:** `SELECT * FROM tenants` shows all 5 rows, all `shared`/`HYPERDRIVE`.

### Task 3 — Build the tenant router ✅ done

**Purpose:** `getPool(env)` in `src/db.ts` always resolves to the one `HYPERDRIVE` binding — nothing could route a company's queries to a different database even if it wanted to. This task builds the piece that makes "shared vs. dedicated" real: given an `org_id`, look up its row in `tenants`, find the binding name it points to, and return a `Pool` connected through *that* binding.

**Design choice:** reworked `src/db.ts`'s single module-level `pool` singleton into a `Map<string, Pool>` cached by connection string, instead of changing `getPool(env)`'s signature — every existing tool call to `getPool(env)` keeps working unchanged (task 4 is what actually swaps those over). Added `getPoolForOrg(env, orgId)` to `src/tenant.ts`, which queries the shared database for the binding name, then reuses `getPool()` (and its cache) to fetch the pool for that binding.

**Code** (`src/db.ts` — pool cache):
```ts
const pools = new Map<string, Pool>();

function getCachedPool(connectionString: string): Pool {
	let pool = pools.get(connectionString);
	if (!pool) {
		pool = new Pool({ connectionString });
		pool.on("error", (err) => {
			console.error("Unexpected error on idle Neon client", err);
		});
		pools.set(connectionString, pool);
	}
	return pool;
}

export function getPool(env: DbEnv): Pool {
	const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
	if (!connectionString) {
		throw new Error("No database connection available: neither HYPERDRIVE nor DATABASE_URL is bound.");
	}
	return getCachedPool(connectionString);
}
```

**Code** (`src/tenant.ts` — router):
```ts
type TenantRouterEnv = {
	HYPERDRIVE?: { connectionString: string };
	[bindingName: string]: unknown;
};

export async function getPoolForOrg(env: TenantRouterEnv, orgId: string): Promise<Pool> {
	const metadataPool = getPool(env);
	const { rows } = await metadataPool.query<{ database_binding_name: string }>(
		"SELECT database_binding_name FROM tenants WHERE org_id = $1",
		[orgId],
	);
	const row = rows[0];
	if (!row) {
		throw new Error(`No tenants row for org "${orgId}" - it must be seeded before it can be routed`);
	}
	const binding = env[row.database_binding_name] as { connectionString?: string } | undefined;
	if (!binding?.connectionString) {
		throw new Error(`Binding "${row.database_binding_name}" for org "${orgId}" is not configured.`);
	}
	return getPool({ HYPERDRIVE: binding as { connectionString: string } });
}
```

**Pitfall hit:** the first draft had several typos from hand-typing it — `getPool` called with no `import { getPool } from "./db";`; the function's own parameter named `end` instead of `env` (so every later reference to `env` inside the function didn't exist); `HPERDRIVE` typo twice (the type field and the final `getPool({ HYPERDRIVE: ... })` call); and `connectonString: stringPre` (two typos compounding). All caught by `npm run typecheck`, fixed one at a time.

**What this does *not* yet prove:** right now, every seeded company's `database_binding_name` is `'HYPERDRIVE'`, so `getPoolForOrg(env, orgId)` and `getPool(env)` resolve to the exact same connection string → the same cached `Pool` object, for any org. That's expected — the cache key is the *connection string*, not the org id or binding name as such, so nothing meaningfully "routes" differently yet. It only starts actually returning a different `Pool` once a second binding exists (task 5) and some company's `tenants` row points at it.

**Verified:** typecheck clean; `npm test` — 6 test files, 27 tests, all still passing (this code isn't called by any tool yet, so this just confirms nothing broke).

### Task 4 — Swap every tool's `getPool(env)` for the router ✅ done

**Purpose:** the router and `tenants` table both existed after task 3, but nothing called them — every tool still queried through `getPool(env)`, which only ever resolves to the one `HYPERDRIVE` binding. This is the "turn it on" step.

**Why it was almost a one-line change per tool:** checked every call site first — exactly 4, in `answer_business_question`, `list_orders`, `get_sales_summary`, `create_order`. All 4 already had `identity.tenant` sitting right there (used immediately after by `forTenant()`), so the swap is just `const pool = getPool(env);` → `const pool = await getPoolForOrg(env, identity.tenant);` at each one. None of the 4 mention `tier`/`shared`/`dedicated` anywhere — the prompt's "no tool code knows which tier it is using" requirement falls out for free from the router's own design (task 3).

**Instructions:**
1. Import `getPoolForOrg` from `./tenant` alongside the existing `forTenant`/`resolveTenant` import.
2. At each of the 4 call sites, swap `const pool = getPool(env);` for `const pool = await getPoolForOrg(env, identity.tenant);` (the `await` is new — the router queries `tenants` first, so it's async; safe to add since all 4 handlers are already `async` functions).
3. Remove the now-unused `import { getPool } from "./db";` once nothing in `src/index.ts` calls it directly anymore.
4. Run `npm run typecheck` and `npm test`.

**Verified:** typecheck clean; `npm test` — 6 test files, 27 tests, all passing. This time the router is actually exercised by every existing test that touches Neon — same result as before the swap, confirming the routing is transparent (every company still resolves to the shared `HYPERDRIVE` binding, per task 2's seed).

### Task 5 — Set up one dedicated enterprise company by hand ✅ done

**Purpose:** tasks 1–4 all worked with data that already existed in the one shared branch — the router had nothing to route *differently*, since only one binding (`HYPERDRIVE`) existed. This task creates a second, genuinely separate Neon database used by exactly one company (`org-acme-enterprise`), so the router has a second binding to actually route to.

**What was done:**
1. Created a new Neon branch, `step-07-enterprise-acme`, from the project's root (empty), not from `step-07` — so it starts with no tables and no other company's data.
2. Applied all 8 files in `db/migrations/` against it directly, by pointing `DATABASE_URL` at this branch's owner connection string for one throwaway run of `scripts/migrate.ts` (not through `.dev.vars`, which stays pointed at the shared `step-07` branch) — it built the full schema (flat_sales, the normalized tables, RLS policies, and the `step06_connector` role) fresh. (Side effect: this branch now has its own unused copy of the seeded `tenants` table from `0008` — harmless, since the router never reads this branch's copy.)
3. Set the new branch's `step06_connector` role's password directly via `ALTER ROLE ... WITH PASSWORD`, using a throwaway script (`scripts/set-connector-password.ts`, deleted once it worked) — Neon's own console "reset password" button doesn't work on this role, since it was created by raw SQL (`CREATE ROLE ... WITH LOGIN`, no password clause) rather than through Neon's own role-creation flow.
4. **`cf hyperdrive create --body` doesn't work on this `cf` version** (same thing we'd already found setting up `step-07`'s own Hyperdrive config) — hit `Invalid JSON in --body`, switched to the two-step flow: `cf hyperdrive create --name ... --origin-scheme postgresql --origin-user step06_connector --origin-password ... --origin-host ... --origin-port 5432 --origin-database neondb`, then `cf hyperdrive edit <id> --caching-disabled`. `hyperdrive.json` was written then deleted unused.
5. Created Hyperdrive config `d17132881dac4e029b123cccfb8325f1` (`learn-mcp-step-07-enterprise-acme`), caching disabled.
6. Added the `HYPERDRIVE_ENTERPRISE_ACME` binding to `cloudflare.config.ts`.
7. Added `db/migrations/0009_seed_enterprise_tenant.sql` — one row, `org-acme-enterprise` / `dedicated` / `HYPERDRIVE_ENTERPRISE_ACME` — applied to the **shared** `step-07` branch (the `tenants` table is routing metadata about every company, read only through the shared binding, regardless of which company it describes).
8. Added `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE_ACME` to `.env.local` — needed because the Cloudflare Vitest pool refuses to start at all if *any* declared Hyperdrive binding lacks a local-dev connection string, even one no test uses yet (hit as `Hyperdrive binding "HYPERDRIVE_ENTERPRISE_ACME" must define dev.connectionString for local development`, a collection-level failure, not a per-test one).

**Verified:** typecheck clean; `SELECT * FROM tenants` on the shared branch shows all 6 rows (5 shared + 1 dedicated); `npm test` — 6 test files, 27 tests, all passing (same known-benign socket-teardown errors as every prior run).

### Task 6 — One npm script to migrate every tenant database ✅ done

**Purpose:** with two branches now (task 5), a new migration file only reaches the shared `step-07` branch unless someone remembers to run it against every other tenant database by hand — exactly the kind of thing that gets forgotten as more dedicated companies are added.

**Design:** extracted `scripts/migrate.ts`'s core logic (create `schema_migrations` if missing, find unapplied files, run them in a transaction, record them) into a reusable `applyMigrations(databaseUrl)` in a new `scripts/migrate-lib.ts`. `scripts/migrate.ts` now just calls it with `DATABASE_URL` (unchanged behavior for the single-database case). A new `scripts/migrate-all-tenants.ts` loops over an explicit list of `{ label, envVar }` pairs — one per Neon branch — and calls the same function for each. Each `envVar` names that branch's **owner** connection string in `.dev.vars` (migrations need DDL privileges the connector role doesn't have); a new dedicated company added later just needs one more entry in that list plus its own env var.

**Pitfall hit:** `DATABASE_URL_ORG_ACME_ENTERPRISE` wasn't actually added to `.dev.vars` on the first attempt — the script correctly threw `DATABASE_URL_ORG_ACME_ENTERPRISE is not set for "org-acme-enterprise (step-07-enterprise-acme)"` rather than silently skipping or connecting to the wrong database. Fixed by adding that line (the enterprise branch's `neondb_owner` connection string, the same one used for task 5's one-off migration run) to `.dev.vars`.

**Verified:** `npm run db:migrate:all` — shared branch printed all 9 files as `Skipping ... (already applied)`, enterprise branch applied the ones it was still missing; typecheck clean; `npm test` — 6 test files, 27 tests, all passing.

### Task 7 — Prove it with a test ✅ done

**Purpose:** every earlier task wired things up, but nothing yet *demonstrates* that a shared company and a dedicated company are actually treated differently, or that tool code stays ignorant of tier (the prompt's explicit requirement). Three checks: (1) a shared company's `getPoolForOrg()` call returns the same `Pool` object as `getPool(env)`; (2) a dedicated company's call returns a different `Pool` object that actually connects; (3) a structural check that `src/index.ts` never mentions `tier`, `'shared'`, or `'dedicated'`.

**Why `toBe`/`not.toBe` (object identity), not just "no error":** the pool cache in `src/db.ts` keys by connection string — two calls into the same connection string reuse the identical `Pool` instance, two different ones never do. So identity is a precise, direct test of "did this route somewhere different," not an indirect proxy for it.

**Instructions:**
1. Create `test/tenant-router.test.ts` (new file, dedicated to this task).
2. Write the code below.
3. Run `npm run typecheck`, then `npm test`.

**Code** (`test/tenant-router.test.ts`):
```ts
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { getPool } from "../src/db";
import { getPoolForOrg } from "../src/tenant";
import indexSource from "../src/index.ts?raw";

describe("getPoolForOrg", () => {
	it("routes a shared-tier company to the same pool as getPool(env)", async () => {
		const sharedPool = getPool(env);
		const routedPool = await getPoolForOrg(env, "org-acme-matrix");
		expect(routedPool).toBe(sharedPool);
	});

	it("routes the dedicated-tier company to a different pool that actually connects", async () => {
		const sharedPool = getPool(env);
		const dedicatedPool = await getPoolForOrg(env, "org-acme-enterprise");
		expect(dedicatedPool).not.toBe(sharedPool);

		const { rows } = await dedicatedPool.query("SELECT 1 AS ok");
		expect(rows[0].ok).toBe(1);
	});
});

describe("tool code never checks company tier", () => {
	it("src/index.ts never references tier, 'shared', or 'dedicated'", () => {
		expect(indexSource).not.toMatch(/\btier\b/);
		expect(indexSource).not.toMatch(/['"]shared['"]/);
		expect(indexSource).not.toMatch(/['"]dedicated['"]/);
	});
});
```

**Pitfall hit:** the structural check originally used `readFile("src/index.ts", "utf8")` from `node:fs/promises`, which failed with `no such file or directory, readAll '/bundle/src/index.ts'` — tests under the Cloudflare Vitest plugin run inside a sandboxed Workers runtime (Miniflare), which has no real filesystem access to the project directory at runtime, only whatever got bundled in. Fixed by switching to Vite's `?raw` import suffix (`import indexSource from "../src/index.ts?raw";`), which inlines the file's text as a string **at build time**, before the Workers sandbox ever runs — no runtime filesystem access needed. `tsconfig.json` already has `vite/client` in its `types`, which is what makes TypeScript recognize the `?raw` suffix.

**Verified:** typecheck clean; `npm test` — 7 test files, 30 tests, all passing (same known-benign socket-teardown errors as every prior run). Both routing assertions passed on the first real run: `org-acme-matrix` resolved to the same `Pool` object as `getPool(env)`, `org-acme-enterprise` resolved to a different one that successfully ran `SELECT 1`.

**Prompt 4 status: all 7 tasks done.**
