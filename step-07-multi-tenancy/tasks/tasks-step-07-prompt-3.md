# Step 07 — Prompt 3: tenant module

## Prompt 3 — tenant module

Original prompt (step README, instruction 3):

> Add a tenant module that resolves `{ orgId, userId, role, tier }` once per request and passes it to every tool, resource and prompt handler. The company comes only from the verified token: the user picks it when they connect, and a token speaks for one company for its whole life. On every request, check that the user is still a member of that company and read their current role from the membership table, so a removed member or a demoted admin loses access on the next call. Membership decides which company's data a call may touch; the role decides what the call may do there. Add negative tests: a removed member's token, a demoted admin calling an admin tool, and a tool argument that names another company. No tool may accept an org_id or user_id as input. Add helpers `tenantKey(ctx, ...parts)` for KV keys, `tenantObjectName(ctx)` for Durable Object names, and a `TenantEnvelope` type (`{ orgId, userId, requestId }`) for later queue messages, Workflow params, tasks and events, with unit tests.

Broken into 6 small tasks, done one at a time.

### Task 1 — Add `resolveTenant()` to the tenant module ✅ done

**Purpose:** today, the logic that turns a verified token into `{ userId, tenant, role }` lives inline inside the `/mcp` route in `src/index.ts`. Every later step (KV, Durable Objects, queues, Workflows, Tasks, Events) will need that same shape, so pulling it into one function means a future fix only has to happen once.

**Instructions:**
1. Open `src/tenant.ts`.
2. Add a `TenantContext` type: `{ orgId: string; userId: string; role: string; tier: "shared" | "dedicated" }`.
3. Add an async `resolveTenant(authDb, claims)` function that queries D1's `member` table for `{ organizationId: claims.orgId, userId: claims.userId }`, and:
   - returns `null` if no membership row is found,
   - otherwise returns `{ orgId, userId, role: membership.role, tier: "shared" }` (`tier` is hardcoded until prompt 4 adds a real `tenants` table).
4. Run `npm run typecheck` until it's clean.

**Verified:** typecheck clean (after three rounds of fixing syntax from a hand-written draft: a comma/semicolon slip, two exports accidentally nested inside `forTenant`'s body, and two stray closing braces).

### Task 2 — Wire `resolveTenant()` into the `/mcp` route ✅ done

**Purpose:** swap the route's inline D1 query for a call to the function from task 1, without changing any tool's behavior.

**Instructions:**
1. In `src/index.ts`, inside the `requireMcpAuth(auth, async (verifiedRequest, claims) => { ... })` callback, find the inline membership/role lookup.
2. Import `resolveTenant` from `./tenant`.
3. Replace the inline query with `const tenantContext = await resolveTenant(workerEnv.AUTH_DB, { userId, orgId: tenant })` — using the already-narrowed `userId`/`tenant` locals, not raw `claims.sub`/`claims.tenant`.
4. Check `if (tenantContext === null)` → return the same 403 as before.
5. Build `authInfo.extra` from `{ userId, tenant, role: tenantContext.role }` — keep the field name `tenant` (not `orgId`), since every tool handler still reads `identity.tenant`.
6. Run `npm run typecheck` and `npm test`; both must stay clean/green.

**Verified:** typecheck clean (after fixing a duplicate/orphaned block of old code left over from the swap, and a wrong property name — `resolveTenant` takes `orgId`, not `tenant`); `npm test` — 5 test files, 18 tests, all passing.

### Task 3 — Move `create_order` onto `forTenant()` ✅ done

**Purpose:** every other Neon-backed tool calls the shared `forTenant(pool, orgId, fn)` helper; `create_order` hand-rolls the same `BEGIN`/`set_config`/`COMMIT`/`ROLLBACK` pattern inline. Centralizing it means the "set the tenant per transaction" rule (book lesson [19.9](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/one-company-per-transaction/)) lives in exactly one place.

**Instructions:**
1. In `create_order`'s handler, replace the manual `const client = await pool.connect(); try { BEGIN; set_config; ... } finally { client.release(); }` with `const outcome = await forTenant(pool, identity.tenant, async (client) => { ... });` — delete the manual `BEGIN`/`set_config`/`COMMIT`/connect/release lines.
2. Inside that callback, keep every query as-is, but return **plain data**, not MCP-response-shaped objects:
   - customer not found → `return { kind: "customer_not_found" as const };`
   - product(s) not found → `return { kind: "products_not_found" as const, missing };`
   - success → `return { kind: "created" as const, orderId, orderDate, total };`
3. Delete the manual `ROLLBACK` calls at the two early-return points — nothing was written yet at that point, so `forTenant()` committing an empty transaction there is harmless.
4. After the `forTenant(...)` call, switch on `outcome.kind` and build the three actual tool responses from it.
5. Remove the now-unused surrounding `try`/`catch`/`finally`.
6. Run `npm run typecheck`, then `npm test`.

**Pitfall already hit once:** if the `forTenant()` callback returns MCP-response-shaped objects (`{ isError, content }`) and the handler just does `return outcome;`, TypeScript's generic inference on `forTenant<T>()` can break `registerTool`'s overload resolution with a confusing `ZodRawShape` error that looks like it's about the input schema — it isn't. Keep the callback's return value as plain data; build the real response outside it.

**Notes to go over:**
- `outcome` is just data, not an MCP response — it's whatever the `forTenant()` callback returns (`{ kind: "customer_not_found" }`, `{ kind: "products_not_found", missing }`, or `{ kind: "created", orderId, orderDate, total }`), tagged with `kind` so the code after `forTenant()` can tell the three cases apart and build the actual `{ isError, content }` / `{ content, structuredContent }` response from it.
- Two different things were being conflated in the old code: **throwing/rolling back** is for when something *went wrong* (a failed query, a dropped connection) — `forTenant()` already rolls back and rethrows if the callback throws. **"Customer not found" / "product not found" are not errors** — they're valid answers from a `SELECT` that found nothing. No `INSERT` has run yet at that point, so there's nothing to protect with a rollback; committing a transaction that only read is a no-op on the data. Manually rolling back there was the old code being tidy about ending its own transaction — now `forTenant()` owns that lifecycle, so the callback's only job is to report what it found.
- Direction of data flow: `forTenant()` creates the `client` itself and passes it **into** the callback as an argument; it does not receive anything from the callback except via the callback's return value, which becomes `forTenant()`'s own return value (`outcome`).

**Verified:** typecheck clean, `npm test` — 5 test files, 18 tests, all passing.

### Task 4 — Remove `compare_designs` ✅ done

**Purpose:** `compare_designs` reads `staging.flat_sales`, which has no `org_id` column and never gets row-level security — it returns the same answer no matter which company calls it. That's inconsistent with every other tool now that tenancy is the architecture, not an add-on.

**Instructions:**
1. Delete the `compare_designs` tool registration from `src/index.ts` (the `server.registerTool("compare_designs", ...)` block and its `COMPARISONS` lookup object, if nothing else uses it).
2. Check `test/index.test.ts` and any other test referencing `compare_designs` or `COMPARISONS`; remove those references too.
3. Decide (and write down in `NOTES.md`) what happens to `staging.flat_sales` itself — leaving the table and its migration alone is fine; it's just no longer exposed through a tool.
4. Run `npm run typecheck` and `npm test`.

**Verified:** typecheck clean; `npm test` — 5 test files, 18 tests, all passing (no test referenced `compare_designs` or `COMPARISONS`, so nothing else needed changing). Documented in `NOTES.md` under "Prompt 3 — the tenant module".

### Task 5 — Add `tenantKey`, `tenantObjectName`, `TenantEnvelope` + unit tests ✅ done

**Purpose:** none of this is used by any tool yet — that's the point. These are built now so every *later* step reaches for the same convention instead of inventing its own:
- **KV** (notes, steps 2–4; config/caches later): keys should be built with `tenantKey()`, not hand-written strings.
- **Durable Objects** (step 11): need one name per user-within-company to address an object — `tenantObjectName()`.
- **Queues, Workflows, Tasks, Events** (steps 12–15): all need to carry *who this background work is for* across a boundary where the live request's `identity` no longer exists — that's `TenantEnvelope`.

Building these now means that when step 11 or 12 arrives, "the company's identity is always encoded the same way, in one place" is already settled.

**Instructions:**
1. In `src/tenant.ts`, add `tenantKey`, joining the org id and any number of parts into one KV-style key:
   ```ts
   export function tenantKey(ctx: TenantContext, ...parts: string[]): string {
       return ["org", ctx.orgId, ...parts].join(":");
   }
   ```
   (e.g. `tenantKey(ctx, "notes", "42")` → `"org:acme123:notes:42"`.)
2. Add `tenantObjectName`, naming a Durable Object scoped to one user within one company:
   ```ts
   export function tenantObjectName(ctx: TenantContext): string {
       return `org:${ctx.orgId}:user:${ctx.userId}`;
   }
   ```
3. Add the `TenantEnvelope` type — the shape every future queue message, Workflow param, task and event will carry:
   ```ts
   export type TenantEnvelope = {
       orgId: string;
       userId: string;
       requestId: string;
   };
   ```
4. Create `test/tenant.test.ts` with plain unit tests (no server/database needed — these are pure functions):
   - `tenantKey(ctx, "notes", "42")` produces exactly `"org:<orgId>:notes:42"`.
   - `tenantKey(ctx)` with no extra parts still produces a sane `"org:<orgId>"`.
   - two different `orgId`s never produce the same `tenantKey(...)` for the same parts.
   - `tenantObjectName(ctx)` produces exactly `"org:<orgId>:user:<userId>"`.
   - two different `userId`s in the same company produce different `tenantObjectName(...)` values.
5. Run `npm run typecheck` and `npm test`.

**Verified:** typecheck clean; `npm test` — 6 test files, 23 tests, all passing (18 existing + 5 new in `test/tenant.test.ts`).

### Task 6 — Add the three negative tests ✅ done

**Purpose:** prompt 3 explicitly asks for these, and none currently exist — today's tests build `identity` directly via `connectAsIdentity()` (every test file's helper), which hands the server a role straight from the test, bypassing `resolveTenant()` and its live D1 recheck entirely. So the one thing tasks 1–2 actually built (a removed member or a demoted admin losing access on their *next* call, not their next token) has never been exercised by a test.

**Why not test it through the real `/mcp` route:** `test/index.test.ts`'s own comment explains the existing tests connect an in-memory client straight to a server built for a chosen identity precisely to avoid re-testing Better Auth's OAuth dance over HTTP on every test. So tests 1 and 2 below call `resolveTenant()` directly instead — that's the exact function the live recheck lives in, and it's what the `/mcp` route calls.

Tests live in `test/tenant.test.ts`, in a `describe("resolveTenant", () => { ... })` block, using `env.AUTH_DB` from `cloudflare:test` (needs the same migration `beforeAll` as `test/index.test.ts` — loop over `import.meta.glob("../migrations/*.sql", ...)` and `env.AUTH_DB.exec(line)` for each line — since each test file gets its own fresh, table-less D1).

#### Test 1 — Removed member's token ✅ done

**What it proves:** `resolveTenant()` is called twice with the *exact same* unchanged claims (`{ userId: "user-rashid", orgId: "org-acme" }`) — simulating one token used for two requests. Between the two calls, the `member` row is deleted (an owner removed Rashid from the company), but the token itself never changes, expires, or gets revoked. The test asserts call 1 finds the membership and call 2 doesn't — proving removal takes effect on the very next call, not on token expiry.

**Instructions:**
1. Seed a `user`, `organization`, and `member` row for `rashid` via `env.AUTH_DB.batch([...])` (same insert pattern as `test/index.test.ts` lines 60–67).
2. Call `resolveTenant(env.AUTH_DB, { userId: rashid.userId, orgId: rashid.tenant })`, assert non-`null`.
3. `DELETE FROM member WHERE id = ? AND organizationId = ?` for that same member row.
4. Call `resolveTenant()` again with the *same* claims, assert `null`.

**Pitfall hit:** the `DELETE` was first bound to `rashid.userId` ("user-rashid") instead of the member row's own `id` ("member-rashid") — those are two different columns on the same row (`userId` vs. `id`). Binding the wrong one meant zero rows matched, the membership was never actually deleted, and call 2 still found it. Fix: bind the member row's real `id`.

**Verified:** passes.

#### Test 2 — Demoted admin ✅ done

**What it proves:** same idea as test 1, but for a role *change* rather than a removal — someone stays a member but loses their old role (admin → member) between two calls with the same claims. This catches a different bug than test 1: `resolveTenant()` could correctly detect "still a member" (test 1 passes) while still returning a *stale cached* role — test 2 is what would catch that.

**Instructions:**
1. Seed a **different** user (`hussain`, not `rashid` — test 1 already deleted its member row, and reusing the same org id would collide) with `role: "admin"`.
2. Call `resolveTenant()`, assert non-`null` and `.role === "admin"`.
3. `UPDATE member SET role = 'member' WHERE id = ? AND organizationId = ?` for that row.
4. Call `resolveTenant()` again with the same claims, assert `.role === "member"`.

**Pitfall hit, twice:** first, `hussain`'s setup re-inserted an `organization` row with the same id (`"org-acme"`) and slug (`"acme"`) that test 1's `rashid` already created in the same D1 — D1 state persists across tests in one file (no reset between them), so this hit `UNIQUE constraint failed: organization.slug`. Second, when fixing that, the `organization` insert was commented out in the *wrong* test (test 1, which runs first and is the one that actually needs to create Acme) instead of test 2 (which runs second and should reuse the org test 1 already made) — this flipped the error to `FOREIGN KEY constraint failed` in test 1, since its `member` row then referenced an `organization` that didn't exist yet. Fix: keep the `organization` insert in test 1 only; test 2's setup only inserts its own `user` and `member` rows.

**Verified:** passes — 7/7 in this file, 25/25 across the whole suite.

#### Test 3 — Tool argument naming another company

**What it proves:** no tool lets a caller reach another company's data by passing an ID that happens to belong to it — the server never trusts an ID's *origin*, only whether it matches a row scoped to the caller's own `org_id`. Two parts:

**3a — Structural check:** confirm no tool's `inputSchema` has a field that names a company directly (`orgId`, `companyId`, `tenantId` or similar) — i.e. no tool can even be *asked* to act on another company, because tenancy never arrives as a tool argument in the first place (it's injected from `identity`, resolved once per request).
- In `test/index.test.ts` or a new test, list every tool name you've registered (`describe_schema`, `answer_business_question`, `list_orders`, `get_sales_summary`, `create_order`, `list_company_members`) and assert, for each one's known input fields (`customerId`, `productId`, `dateFrom`, etc., as already written in `src/index.ts`), that none is named `orgId`/`companyId`/`tenantId`. This can be a simple hardcoded list check — the point is documenting the invariant in a test, not reflecting over Zod internals.

**3b — Behavioral check:** reusing the `acme`/`beta` pattern and `firstCustomerAndProduct` helper from `tenant-isolation.test.ts`:
1. Get `acme`'s and `beta`'s first customer/product IDs.
2. Connect as `acme`, call `create_order` with `beta`'s `customerId` (and any valid `productId`/`quantity`).
3. Assert `isError: true` and the content text is `` `Customer ${betaCustomerId} was not found.` `` — the exact same wording a truly-missing customer gets (lesson 19.10), never a success, never another company's data.

**Where this test's data actually lives:** `firstCustomerAndProduct` runs `forTenant(pool, ...)` against `new Pool({ connectionString: env.HYPERDRIVE.connectionString })`. `env.HYPERDRIVE` is the same binding from `cloudflare.config.ts`; in a test it's Cloudflare's local Hyperdrive *simulation*, backed by `.env.local`'s `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`. That string points at the real, remote Neon step-07 branch, authenticated as `step06_connector` — there is no local database. So this test genuinely exercises RLS against the real database, the same role Hyperdrive itself connects as in production (full explanation in `NOTES.md`, "Part 4 — How `env.HYPERDRIVE` resolves when tests run").

**Instructions for both:**
1. Write 3a and 3b as separate `it(...)` blocks.
2. Run `npm run typecheck` and `npm test`; all three new tests (1, 2, 3a, 3b) plus the existing 23 should pass.

**Pitfall hit:** 3b was first written inside `test/tenant.test.ts`, which doesn't define `Pool`, `connectAsIdentity`, `firstCustomerAndProduct`, `acme` or `beta` — those all live in `tenant-isolation.test.ts`. Fix: moved 3b into `tenant-isolation.test.ts`'s `describe("tenant isolation data matrix", ...)` block, where everything it needs already exists; 3a (no database needed) stayed in `tenant.test.ts`.

**Verified:** typecheck clean; `npm test` — 6 test files, 27 tests, all passing.

## Prompt 3 — status: all 6 tasks done

Everything the original prompt asked for is in place and tested:
- Tenant resolved once per request, live-rechecked against D1 on every call (tasks 1–2).
- Every Neon-backed tool goes through `forTenant()`, including `create_order` (task 3).
- The one tool that couldn't be scoped to a company (`compare_designs`) is gone (task 4).
- `tenantKey`, `tenantObjectName`, `TenantEnvelope` are ready for KV/Durable Objects/Queues/Workflows/Tasks/Events to use later (task 5).
- All three negative tests pass: removed member, demoted admin, and a tool argument naming another company — both the structural guarantee (no tool accepts a company/tenant id) and the behavioral one (another company's real id still gets "not found") (task 6).

Full suite: typecheck clean, 6 test files, 27 tests passing.
