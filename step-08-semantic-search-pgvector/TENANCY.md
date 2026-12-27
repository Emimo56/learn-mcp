# Tenancy decision record

## 1. Comparing the three isolation models

Sources: Neon's [multitenancy guide](https://neon.com/docs/guides/multitenancy) and book lesson [19.7, Shared tables, or a database per company?](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/).

| | Shared schema + RLS | Schema per company | Database (Neon project) per company |
|---|---|---|---|
| **Isolation** | Enforced by <mark style="background-color:#90EE90">an `org_id` column + row-level security, which compares it with `app.tenant_id` (set per transaction), on every business table — `flat_sales` has none</mark>. A forgotten filter still returns only the current company's rows (fails closed). Weaker than the other two: isolation lives in policy, not in a hard boundary. | A named set of tables per company; the connection's search path decides which one a query sees. A forgotten filter reads whichever schema the connection happens to be set to — same fail-open risk as a missing RLS policy, just at a different layer. | Neon calls this "complete data isolation" / "instance-level isolation" — each tenant has its own Postgres instance, so there is no shared table or policy to get wrong. |
| **Cost per extra company** | "A few rows." Cheapest to add. | "A set of tables." Still cheap, but schemas don't reduce Neon's own operational cost or billing versus a project per tenant. | A dedicated compute per project. Neon's scale-to-zero keeps an idle tenant "practically free," but this is the most expensive model to run at scale. |
| **Migrations** | One migration run, once, across all companies. Simplest to keep in sync. | One migration run per schema — more moving parts, and the book lesson warns schema-per-tenant "introduces additional risks" without reducing complexity. | One migration run per project/branch, but Neon's guide shows this is automatable (their example runs Drizzle migrations per project in a GitHub Actions matrix). Highest operational surface, lowest risk of cross-tenant mistakes. |
| **Noisy neighbours** | Worst here: "One company's heavy queries slow the others," since everyone shares the same compute and tables. | Not addressed directly by either source; still shares the underlying database's compute. | Best here: each project has its own compute, so "a spike in usage for one tenant doesn't affect others." |
| **Backups / compliance** | Hardest to meet strict per-company requirements (e.g. "this company's data must live in one region" or "restore this company without touching anyone else's"). Compliance "grows more complex as you add more users." | Limits Neon's own point-in-time recovery: restoring one schema without affecting the others isn't a first-class feature. | Per-project point-in-time recovery and region placement — Neon's guide calls this out as the main reason to pick this model for regulated or contractually isolated customers. |

## 2. Decision

**Default every company to shared schema with row-level security.** It is the cheapest to run, the simplest to migrate, and — per lesson 19.7 — the model Stockroom's own reference customer (Brightline) uses. Shared tables already exist from step 6, with RLS enforced per transaction via `forTenant()`.

**Give an enterprise tier <mark style="background-color:#90EE90">its own Neon project (with its own database)</mark>**, routed to from the same tools through a tenant router (prompt 4), only when there's a reason that can be written down: a contract requiring data in one region, a company whose volume would slow every shared-tier company, or its own backup/restore schedule. This matches the book's closing rule in 19.7 ("move a company out only for a reason you can write down") and Neon's own guidance that project-per-tenant is the right choice specifically when per-customer compliance or backup isolation is required — not as a default.

We are **not** using schema-per-company anywhere: both sources agree it adds operational risk without the cost savings of staying shared or the isolation strength of a dedicated database — there's no case where it beats one of the other two.

## 3. Every place this server touches company data today

Checked directly against `src/index.ts` (7 registered tools; no resources, prompts, KV, or logging currently touch company data — those come in later prompts/steps):

| Tool | Data store | How it's scoped today |
|---|---|---|
| `describe_schema` | <mark style="background-color:#90EE90">None (constant in code)</mark> | <mark style="background-color:#90EE90">Returns table structure only, no company data</mark> |
| `answer_business_question` | Neon (shared) | `forTenant(pool, identity.tenant, ...)` |
| `compare_designs` | Neon (shared) | <mark style="background-color:#90EE90">**Gap:** normalized query uses `forTenant()`, but the `staging.flat_sales` query is unscoped (no `org_id`, no RLS)</mark> |
| `list_orders` | Neon (shared) | `forTenant(pool, identity.tenant, ...)` |
| `get_sales_summary` | Neon (shared) | `forTenant(pool, identity.tenant, ...)` |
| `create_order` | Neon (shared) | <mark style="background-color:#90EE90">Own transaction that sets `app.tenant_id` (same pattern as `forTenant()`), RLS enforced</mark> |
| `list_company_members` | D1 (`AUTH_DB`) | **No RLS** — D1 doesn't support it. Scoped only by `WHERE member.organizationId = ?`, bound to `identity.tenant`. This query's `org_id` filter is the entire enforcement; it must never be dropped. |

**Where `identity` itself comes from (already built in step-06, in the `/mcp` route, not per-tool):** the verified token supplies `userId` and `tenant`; the Worker then re-reads the caller's **current** role from D1's `member` table on every request (`SELECT role FROM member WHERE organizationId = ? AND userId = ?`), before `buildServer()` ever runs. A removed member gets a 403 immediately; a demoted admin gets their new, lower role on their very next call. This is already the live recheck lesson 18.10 and 18.14 ask for — no token-trust gap exists for role or membership today.

## 4. Plan: formalizing tenant context (prompt 3 onward)

1. **Extract a `tenant` module** from the logic that already lives inline in the `/mcp` route: `resolveTenant(claims) => { orgId, userId, role, tier }`. Behavior doesn't change — this just gives every later step (KV, Durable Objects, queues, workflows, tasks, events) one place to import from, instead of reaching into `readIdentity()`.
   - <mark style="background-color:#90EE90">`resolveTenant` needs to be async, with D1 access, to get `role`.</mark>
   - <mark style="background-color:#90EE90">`tier` defaults to `"shared"` until prompt 4.</mark>
   - <mark style="background-color:#90EE90">Add the three negative tests: removed member, demoted admin, argument naming another company.</mark>
2. **<mark style="background-color:#90EE90">The Neon-backed tools keep the same RLS protection.</mark> <mark style="background-color:#90EE90">Most already call `forTenant()`; `create_order` sets the company in its own transaction.</mark> RLS is already the backstop. The module only changes where `orgId`/`role` come from, not how tools use them. <mark style="background-color:#90EE90">(`describe_schema` touches no store at all — it returns a hardcoded schema constant.)</mark>
   - <mark style="background-color:#90EE90">Prompt 3/4: move `create_order` onto `forTenant()` so tenant transactions live in one place.</mark>
   - <mark style="background-color:#90EE90">Prompt 3: remove `compare_designs`, because it reads `flat_sales`, which can't be scoped by company.</mark>
3. **`list_company_members` keeps its manual `org_id` filter**, since D1 has no RLS. Per the repo's own pattern (`scripts/check-query-org-filter.ts`, already copied from step 6), extend that static check so it also flags any new D1 query missing an `organizationId`/`org_id` parameter — the book's lesson 19.12 is explicit that RLS-style tests can't catch this class of bug; only a check of the query text can.
4. **Add `tier` to the resolved tenant context** (prompt 4), read from a new `tenants` table, so the router can send shared-tier companies to the existing Hyperdrive and an enterprise company to its own — with no tool code aware of which tier it's running under.
5. **Every future store gets the tenant from this one module, never from tool input:**
   - KV keys (company settings, prompt 5): `tenantKey(ctx, "settings")`.
   - Durable Object names (step 11+): `tenantObjectName(ctx)`.
   - Queue messages, Workflow params, tasks, events (step 12+): a `TenantEnvelope { orgId, userId, requestId }`, carried end to end and re-checked against current membership before any consequential action, per this repo's multi-tenancy rules in `AGENTS.md`.
6. **Testing:** extend the existing cross-tenant suite (`test/tenant-isolation.test.ts`, already passing against both `org-acme-matrix` and `org-beta-matrix`) into the fuller "data matrix" lesson 19.12 describes — every tool × every role × both tenants, with deliberately planted bugs removed afterward, so the test suite proves it *can* fail before trusting that it doesn't.

No code changes were made in this prompt — this is the plan prompt 3 onward will implement.

## 5. Invitations: no email is sent

`invite_member` writes a pending `invitation` row (prompt 5, task 5). This server **never sends that invitation by email** — the admin who called the tool has to share the link (`/invitations/<id>`) with the invitee themselves.

Because no email is sent, there is no secret link that only the real invitee could have received — the `invitation` id alone proves nothing. So `POST /invitations/:id/accept` (`src/index.ts`) enforces the real boundary itself: it only turns an invitation into membership for a user who is **signed in** and whose **verified** email **exactly matches** the invited address. Anyone else gets a 403, whether or not they know the invitation id.

## 6. Prompt 7: "resource and prompt" isolation doesn't apply yet

Prompt 7 asks for isolation tests across "every tool, resource and prompt." Checked against the actual code: `src/index.ts` has no `registerResource` or `registerPrompt` call anywhere — every piece of data this server exposes goes through a tool. The running example's early "notes" resources (steps 2–4) were dropped once the sales data moved to Neon in step 5, and no resource or prompt was ever reintroduced.

So this isn't a gap in the test suite — there is nothing of that kind to test. `test/tenancy/` only has tools to attack through, and that's a complete picture of this server's current surface, not a partial one.

## 7. Prompt 7: results

Six attack angles, each as its own file under `test/tenancy/`, plus the shared `fixtures.ts` they all import:

| # | File | Attack | Result |
| --- | --- | --- | --- |
| 1 | `fixtures.ts` | (setup) seeded `org-acme-enterprise` with real sample data so there was something for the dedicated tier to attack | — |
| 2 | `cross-tier.test.ts` | `list_orders`/`create_order` across the shared/dedicated boundary, both directions | blocked both ways |
| 3 | `forged-cursor.test.ts` | a `list_orders` pagination cursor built from another company's real order | accepted, never leaks that order |
| 4 | `kv-settings-cache.test.ts` | reading another company's cached `get_company_settings` value | can't be reached — the KV key comes only from verified identity, never tool input |
| 5 | `unscoped-query.test.ts` | a raw `SELECT` with no `org_id` filter at all | RLS alone still scopes it correctly |
| 6 | `dedicated-membership.test.ts` | never a member / removed, for the dedicated tier | both blocked, same as the shared tier already proven in Prompts 3 and 5 |

Every attempt failed, across both tiers, and the suite runs with `npm test` alongside the rest of the server's tests.

**One pre-existing, unrelated bug surfaced while verifying this prompt, and fixed alongside it:** `test/tenant-isolation.test.ts`'s "a new order created by one company is invisible to another" (Prompt 3) never cleaned up the order it created, so every test run had left one more permanent row in Neon — acme's first customer had accumulated 58 orders, past `list_orders`'s page cap of 50, so the test's `before + 1` assertion could never pass again through that capped count. Fixed by counting directly against the database (`COUNT(*) FROM orders WHERE customer_id = ...`) instead of through the capped tool, checking isolation by confirming the new order's id never appears in beta's own `list_orders` call, and deleting the order the test creates afterward so the count stops growing on every future run. Not a tenancy leak — just a test that could no longer see past its own page size.
