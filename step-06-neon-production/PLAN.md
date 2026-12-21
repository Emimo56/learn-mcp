# Step 6: Production data access — Hyperdrive, branches, roles, pagination, writes, RLS

## Context

Step 5 gave the server a normalized schema and read-only tools that connect straight to a single Neon branch with one shared role. That's fine for one person testing, but Stockroom's first paying customers mean many concurrent tool calls, large result sets, writes that must not half-succeed, and — most importantly — the real risk that a bug in one `WHERE org_id = $1` clause shows one company another company's orders. Prompt 2 (this plan) covers prompts 3–6 of the step: Hyperdrive + branches + least-privilege role, pagination, a transactional write tool, and row-level security. Nothing is written yet — this is the plan to review first.

---

## 📘 Learn first — what each lesson/doc actually teaches

**Lesson 19.17 — the database behind a stateless server**
- A burst of tool calls can exhaust a database's connection limit; a sleeping free-tier database is also slow to wake.
- Each Worker isolate is stateless and holds nothing between requests, so a pool *inside one isolate* isn't shared account-wide — many isolates each opening connections can still overwhelm the database.
- Fix: a connection service (Hyperdrive) sits between all the Workers and Postgres, keeping one shared pool.
- Set a connect timeout (covers wake-up latency) and a query timeout per transaction; one tool call = one transaction = one borrowed connection, returned on commit.
- Return a clear, structured error when a limit is hit — never a crash or silence — and never log business data.

**Lesson 19.8 — row-level security**
- An app-code filter only protects the queries that remember to include it; one forgotten `WHERE` leaks everything.
- RLS is a Postgres feature: a policy is a yes/no test applied to *every* query on the table, no matter what the query says.
- Hidden rows are invisible — updates/deletes on them do nothing, inserts of them fail.
- Policy compares each row to a per-transaction setting (`app.tenant_id`); if it's unset, the reader sees nothing — "default deny."
- `USING` governs which existing rows a command can see/touch; `WITH CHECK` governs which rows it can write.
- Multiple permissive policies OR together — a stray `USING (true)` policy can silently expose everyone.
- Table owners and `BYPASSRLS` roles skip RLS entirely; `FORCE ROW LEVEL SECURITY` makes the owner obey policies too.

**Lesson 19.9 — one company per transaction**
- A pooled connection is reused across requests, so a company set on the *connection* can leak into the next caller's transaction.
- Use `set_config('app.tenant_id', $1, true)` — the `true` means "local to this transaction," cleared automatically at `COMMIT`.
- Always pass the company as a bound parameter, never string-concatenated into SQL.
- Operating rule: one tool call → one transaction → company comes only from the verified token, never from tool input.

**Field guide F3 — Hyperdrive from zero**
- Hyperdrive resets any `SET` state when a connection returns to its pool, so a tenant setting from one request can't leak to the next through Hyperdrive itself — but keep transactions short regardless.
- Setup: `cf hyperdrive create` (or Wrangler, if caching-disable isn't yet in the `cf` flag set) against the role's **direct** (non-pooled) connection string, then bind the returned ID as `HYPERDRIVE` in `cloudflare.config.ts`.
- Hyperdrive caches read results for ~60s by default (+15s stale) — off by default would be safer for tenant data; **this step turns caching off explicitly**.
- Local dev has no real Hyperdrive — `cf dev` reads a local override connection string from `.dev.vars` instead.

**Lesson 19.10 — what still leaks outside RLS**
- Keys checked cross-company: a duplicate-key error can confirm another company's row exists → put `org_id` in every key so collisions only happen inside one company.
- Different error text for "exists elsewhere" vs "exists nowhere" leaks data → every "not found" is identical.
- Roles/functions that skip policies (superuser, `BYPASSRLS`, `SECURITY DEFINER`) → the connector role must never be one, and must never call a `SECURITY DEFINER` function or a non-`security_invoker` view.
- Backups/exports run as an all-seeing role export everything → export as the scoped reader role with one company set.
- Hand-written SQL can target the wrong role entirely → the server never builds SQL from model/user input; every value is a bound parameter.
- Logs/traces can carry row data or connection strings → log only company id, tool, outcome, time.
- `TRUNCATE` bypasses RLS entirely → revoke it from both roles.

**Lesson 19.12 — proving the data stays apart**
- A "data matrix" tries every role × every company × every table/tool, including refused writes, and must find nothing of another company's.
- Plant deliberate bugs on a throwaway branch to prove the checks actually catch something — not just that they pass.
- Some bugs are invisible in the data itself (e.g., a query missing its `org_id` parameter is still hidden by RLS) — a check of the **queries' own text**, run against a role that bypasses RLS, is what catches those.
- The matrix needs its own reproducible test data/branch — it's re-run on every change, not just once.

**Cloudflare Hyperdrive + Neon docs** — create a dedicated Neon role for Hyperdrive, use its **direct** (not `-pooler`) connection string, create the config with `cf hyperdrive create --origin-* ...`, bind the returned ID, use `pg` ≥ 8.16.3 (we're on `^8.13.1` — bump needed), read `env.HYPERDRIVE.connectionString`.

**Neon connection pooling docs** — Neon's own pooler (PgBouncer, transaction mode) is what Hyperdrive sits in front of either way; `SET`/session-level features don't survive transaction pooling, which is exactly why `set_config(..., true)` (transaction-local) is the right call, not `SET`.

**Neon branching docs** — a branch is a copy-on-write clone; branching never loads the parent; branches can be created from any existing branch (so `step-06-dev`/`step-06-test` come from `step-06`, which itself came from `step-05`, per `AGENTS.md`).

**Neon roles docs** — a role created via **SQL** (`CREATE ROLE`) gets *no* privileges beyond the public schema by default and must be granted everything explicitly — this is exactly the least-privilege starting point we want for the connector role. A role created via the Neon console/API instead joins `neon_superuser`, which carries `BYPASSRLS` — **never create the connector role that way**.

**PostgreSQL row security docs** — confirms `ENABLE` leaves the owner exempt by default; `FORCE` is required to bind the owner; `WITH CHECK` defaults to the `USING` expression when omitted (so an explicit permissive `WITH CHECK (true)` is a real, plantable bug, not a safe shortcut); policies restrict `SELECT`/`INSERT`/`UPDATE`/`DELETE` but never `TRUNCATE` or FK/PK integrity checks.

---

## Plan

### 1. Branches and roles (prompt 3, part A)

- Neon branches, exactly as prompt 3 asks for — no more: `step-06` (production, child of `step-05`), `step-06-dev` (local dev, child of `step-06`). No separate test branch. The connector-role test and the data-matrix test (prompt 6) run against `step-06-dev`, the same branch local development already uses.
- New migration `db/migrations/0003_create_connector_role.sql`, written and run first against `step-06-dev` (via `scripts/migrate.ts`, with `.dev.vars`'s `DATABASE_URL` pointed at the dev branch), then run again against `step-06` (production) once it's confirmed working, by the **owner** role via `scripts/migrate.ts`:
  ```sql
  CREATE ROLE step06_connector WITH LOGIN PASSWORD '...' NOBYPASSRLS;
  GRANT CONNECT ON DATABASE neondb TO step06_connector;
  GRANT USAGE ON SCHEMA public TO step06_connector;
  GRANT SELECT, INSERT, UPDATE, DELETE ON customers, categories, products, orders, order_items TO step06_connector;
  REVOKE TRUNCATE ON customers, categories, products, orders, order_items FROM step06_connector, <owner_role>;
  ```
  Created by SQL, never the console/API, so it never joins `neon_superuser` (which carries `BYPASSRLS`).
- New test `test/connector-role.test.ts` (runs against `step-06-dev`, via `env.DATABASE_URL`): queries `pg_roles` for `rolbypassrls` on `step06_connector` and fails if true.
- Password: generated once, written only into `.dev.vars` (local) and as a `cf workers secrets update` value (deployed) — never into a migration file or chat.

### 2. Hyperdrive (prompt 3, part B)

- `src/db.ts`: change `getPool` to prefer `env.HYPERDRIVE.connectionString` and fall back to `env.DATABASE_URL` only when `HYPERDRIVE` isn't bound (local dev without the binding simulated). Keep the existing module-level cached pool pattern (lesson 19.17's "keep one connection in a module-level variable, reuse per isolate" — already right).
- `cloudflare.config.ts`: add `HYPERDRIVE: bindings.hyperdrive({ id: "..." })`. Remove `DATABASE_URL` as a Worker secret once Hyperdrive is wired (per `AGENTS.md`: "the Worker reaches Neon only through Hyperdrive and holds no connection string"). `scripts/migrate.ts` / `scripts/seed-my-company.ts` keep using a raw `DATABASE_URL` from `.dev.vars` (git-ignored), since they're run locally by the owner role, not through the Worker.
- Bump `pg` to `^8.16.3` in `package.json` (Cloudflare's Neon doc requires it for Hyperdrive compatibility).
- Write the `hyperdrive.json`/`cf hyperdrive create --origin-* ... --caching-disabled` command *without* the password and hand it to the learner to run in their own terminal (per `AGENTS.md`) against `step06_connector`'s **direct** (non-pooled) connection string on the `step-06` branch; the learner pastes back the returned Hyperdrive ID for `cloudflare.config.ts`.
- Caching explicitly disabled: a cache keyed on SQL text + params, not on `app.tenant_id`, could hand one company's cached result to another company's identical-looking query.

### 3. List and summary tools (prompt 4)

- `list_orders`: filters (`dateFrom`/`dateTo`, `customerId`, `productId`, all optional, Zod-validated), cursor pagination (`cursor`/`limit`, capped e.g. at 50), ordered by `(order_date, order_id)` for a stable cursor. Reuses the join shape from `BUSINESS_QUESTIONS.recent_orders`.
- `get_sales_summary`: `groupBy: "month" | "product" | "customer"`, reuses `monthly_revenue`/`top_products`/`best_customers` query shapes.
- Both go through the new `forTenant` helper (next section) instead of calling `pool.query` directly, and both keep responses small (page size caps, summary rows only — no raw table dumps).

### 4. Transactional write tool (prompt 5)

- `create_order`: Zod input (`customerId`, `items: [{ productId, quantity }]`, non-empty, quantities > 0).
- Inside one `forTenant` transaction: validate the customer and every product belong to the caller's `org_id` (identical "not found" error whether missing or another company's — closes the 19.10 gap), look up each product's **current** `price` and copy it into `order_items.unit_price` (matches the step-5 design decision), insert the order then its items, commit.
- Annotations: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`.
- Clear, recoverable Zod/validation errors (e.g., "product X does not exist" using the same wording as "not visible to you") rather than a raw DB error.

### 5. Row-level security (prompt 6)

- New migration `db/migrations/0004_row_level_security.sql`: for every business table —
  ```sql
  ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
  ALTER TABLE customers FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON customers
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));
  -- repeated for categories, products, orders, order_items
  REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM step06_connector;
  ```
  Policy has no `TO <role>` clause, so it binds **every** role including the owner (closing the "owner's own scripts silently see nothing" trap, but see below).
- New helper `src/tenant.ts`: `forTenant(pool, orgId, fn)` — `BEGIN`, `SELECT set_config('app.tenant_id', $1, true)`, run `fn(client)`, `COMMIT`/`ROLLBACK` on error, always `release()`. Every tool (`answer_business_question`, `compare_designs`, `list_orders`, `get_sales_summary`, `create_order`) switches from `pool.query(..., [identity.tenant])` to `forTenant(pool, identity.tenant, ...)`.
- **`scripts/seed-my-company.ts` needs a real rewrite, not just a tweak**: once `FORCE ROW LEVEL SECURITY` is on, a single SQL statement can't read `demo`'s rows (needs `app.tenant_id='demo'`) *and* write the new company's rows (needs `app.tenant_id=<orgId>`) in the same transaction. The script will instead: (1) open a transaction with `app.tenant_id='demo'`, `SELECT` the demo rows into memory, commit/release; (2) open a second transaction with `app.tenant_id=<orgId>`, `INSERT` the buffered rows as literal values. No cross-tenant subquery, no bypass role needed.
- `scripts/migrate.ts` is unchanged — it only runs DDL (table/policy/role creation), which RLS doesn't govern.
- Close the remaining 19.10 gaps: no `SECURITY DEFINER` functions in this schema (none exist — verified by scan, keep it that way); no views yet (none to worry about, but note the `security_invoker` rule for later); `TRUNCATE` revoked from both roles; `console.error` calls already avoid printing row data — keep that pattern.
- **Data matrix test** (`test/data-matrix.test.ts`, run against `step-06-dev`): acts as company A against every table/tool, asserts it never sees/affects company B's rows, including refused writes. Plant, verify-caught, then remove:
  1. A policy with `WITH CHECK (true)` (matrix catches it: a write test exposes a cross-company write succeeding).
  2. A query that calls `pool.query` directly instead of going through `forTenant` (matrix catches it: the un-set tenant means RLS's "default deny" either returns nothing or errors, flagged as unexpected).
  3. A tool query with a correct `forTenant` wrapper but a `WHERE` clause missing `org_id` (RLS still hides the other company's rows here — the **data matrix passes**, because RLS is still the backstop; document in `NOTES.md`, per lesson 19.12, that this bug needs a separate **query-text check**, not the matrix). Add `scripts/check-queries.ts` (or similar), a small static check that every business-table query string contains `org_id` — run in CI/tests, not by `forTenant` itself.

### 6. Testing targets for this phase

- `step-06-dev` Neon branch — the connector role and the two planted-then-removed bugs run against the same branch local development already uses, via `npm test` with the existing `DATABASE_URL` from `.dev.vars`. No separate test branch.
- Existing tests (`list_company_members`, OAuth network) are untouched and keep passing.

## Files to change

- `src/db.ts` (Hyperdrive-first pool), `src/tenant.ts` (new, `forTenant`), `src/index.ts` (tools routed through `forTenant`; add `list_orders`, `get_sales_summary`, `create_order`)
- `cloudflare.config.ts` (`HYPERDRIVE` binding, drop `DATABASE_URL`)
- `db/migrations/0003_create_connector_role.sql`, `db/migrations/0004_row_level_security.sql` (new)
- `scripts/seed-my-company.ts` (rewritten for RLS), `scripts/check-queries.ts` (new, static check)
- `test/connector-role.test.ts`, `test/data-matrix.test.ts` (new, both run against `step-06-dev`)
- `package.json` (`pg` bump)
- `NOTES.md` (document which check catches which planted bug, per lesson 19.12)

## Verification

1. `npm run typecheck` and `npm test` (existing + new tests) pass.
2. `connector-role.test.ts` fails if `step06_connector` ever gets `BYPASSRLS` (catch it by temporarily creating the role via console to see the test fail, then recreate it correctly via SQL).
3. `data-matrix.test.ts` passes clean, then plant each of the three bugs one at a time, confirm bugs 1–2 fail the matrix and bug 3 doesn't (confirming it needs `check-queries.ts` instead), then remove all three.
4. Manually confirm Hyperdrive caching is off (`cf hyperdrive get <id>` or two identical reads after a data change, expecting fresh results both times).
5. `npm run dev` locally against `step-06-dev` still works end to end: list, summarize, and create an order.
6. Not yet deployed — deploy and cross-client (Claude/ChatGPT) testing is prompt 7, out of scope for this plan.
