# My personal notes — Step 04 (auth)

## Concepts, one line each

- **Auth vs. authz**: sign-in proves *who* you are; the live `member` check proves *what you're allowed to do*.
- **The 7-step flow**: knock → discover (CIMID) → sign in → consent → token issued → auto-renew → every call re-checked.
- **`requireMcpAuth`**: verifies the token itself (signature, issuer, expiry) and sends the right 401/403 — we never hand-roll that.
- **The Rashid scenario**: a token can still be *valid* while the role inside it is *stale* — so every `/mcp` call re-queries `member` fresh, never trusts the token's claim.
- **`noteKeyPrefix`**: `org:<tenant>:user:<userId>:note:` — the one string that *is* the tenant isolation.
- **owner vs. admin**: Better Auth names a company's creator `"owner"`; `"admin"` only appears once someone is promoted.

## Design choices made, and why

- **`buildServer` became `buildServer(ctx: McpRequestContext)`**, exported. Needed so tool handlers could read `ctx.authInfo.extra` (userId/tenant/role) — previously it took no arguments at all and had no way to know who was calling.
- **KV keys got a prefix, not a filter.** `noteKeyPrefix` scopes KV's own `list()` call, so another tenant's/user's notes are never even *enumerated* — not just hidden after the fact. This was a deliberate choice over "fetch everything, then filter by owner."
- **`list_company_members` checks `role !== "admin" && role !== "owner"`**, not just `"admin"`. Chosen after live testing revealed the bug below.
- **Live DB recheck instead of trusting the token.** `identity.role` is read fresh from `member` on every `/mcp` call (Prompt 5's route), not cached from the token — this is what makes a demotion or removal take effect immediately, without issuing a new token.
- **Tests connect an in-memory MCP client directly to `buildServer(ctx)`**, instead of replaying the full OAuth flow over HTTP. Chosen after the HTTP approach proved unreliable to debug (see below) — and because it's the more correct boundary: Prompt 5's OAuth wall is proven once, by curl; Prompt 6's tests should be about `buildServer`'s own authorization logic, not OAuth.
- **Migrations loaded via `import.meta.glob`, not one hardcoded filename.** Chosen so a future `0002_*.sql` is picked up automatically, sorted alphabetically (the zero-padded filenames already sort in run order).

## Errors we hit, and how we found/fixed them

- **`/mcp`'s 401 pointed at a URL that 404'd.** `requireMcpAuth(auth, handler)` was called with no third argument, so it defaulted `resource` to the auth server's own base URL (`/api/auth`) instead of `/mcp`. Found by curling `/mcp` with no token and following the `WWW-Authenticate` discovery URL by hand — it 404'd. Fixed by computing `const resource = new URL("/mcp", request.url).toString()` and passing `{ resource }` as the third argument, matching what `auth.ts`'s `mcp()` plugin already uses.
- **Owner/admin mix-up.** `list_company_members` only allowed `role === "admin"`. Signed up a real user ("Rashid") through the full OAuth flow, called the tool as himself — and his own company's **owner** got blocked from his own company's member list. Confirmed by querying the `member` table directly: his role was `"owner"`, never `"admin"`. Fixed by allowing both roles.
- **Testing through real OAuth over HTTP, in Vitest, was unreliable.** `SELF.fetch` bridges from Node (where the test runs) into workerd (where the Worker runs). When something failed inside that bridge, Node's stack trace kept pointing at the same line no matter what we changed nearby — a sign the trace wasn't trustworthy, not that the fix was wrong. After several rounds of adding try/catch and status checks with no new information, switched approach entirely: connect an in-memory `Client` straight to `buildServer(ctx)`, same process, no bridge — the real failure location became visible immediately.
- **The test's D1 starts empty — "no such table: oauthClient" / "no such table: user".** Vitest gives every run a fresh, in-memory D1 with no tables at all; only the persisted `npm run dev` database has them, because migrations were applied to it once by hand. Fixed by importing the migration SQL and running it in a `beforeAll`.
- **A foreign-key constraint failure while seeding a test OAuth client.** `oauthClientResource.resourceId` references `oauthResource.identifier`, not `oauthResource.id` — we'd bound the wrong value. Found by reading the actual schema file's `references (...)` clause rather than guessing.
- **Hardcoding one migration file by name doesn't scale.** The first fix only loaded `0001_....sql` by its exact filename; a later `0002_*.sql` would be silently skipped with no error, just a slowly-drifting test database. Switched to `import.meta.glob("../migrations/*.sql", { eager: true, query: "?raw", import: "default" })`, sorted by filename.

## Predict questions — where I didn't know, and the real answer

- **"What's the minimal fix to `list_company_members`'s role check?"** → I guessed "add a boolean field." Real answer: no new field — `role` was already a string; the fix was checking for both `"admin"` and `"owner"`.
- **"Why did switching to `InMemoryTransport` fix the flaky test errors?"** → I didn't know. Real answer: it runs entirely inside workerd, same process as the Worker code, so there's no Node↔workerd bridge for a stack trace to get lost crossing.
- **"If you added a second migration file later, would the test setup still work?"** → I didn't know. Real answer: no — the original fix only loaded one filename by name; a new file would be silently skipped.
- **"Does `import.meta.glob` return file contents directly, or loader functions?"** → I guessed "returns contents directly" (A). Real answer: by default it returns **functions** (B) you'd have to call to load each file; getting direct content requires `{ eager: true, query: "?raw", import: "default" }`.
