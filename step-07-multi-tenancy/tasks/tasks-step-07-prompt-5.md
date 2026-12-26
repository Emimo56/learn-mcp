# Step 07 — Prompt 5: company settings, members and switching

## Prompt 5 — company settings, members and switching

**The prompt, verbatim (from `README.md`, "Build it with Claude Code," instruction 5):**

> Add `list_my_companies` (which tells the user to reconnect to work in another company; no tool changes the company a token speaks for), `get_company_settings` and an admin-only `update_company_settings` (currency, fiscal year start, sales threshold), stored in Neon with RLS and cached in Workers KV under `tenantKey(ctx, "settings")`, with the cache cleared on update. Add admin-only `invite_member` and `remove_member` using Better Auth's organization plugin, and make a removed member lose access on their next call. The plugin's endpoints expect a signed-in browser session, not the connector's OAuth token, so the tools write through Better Auth's database adapter inside the tenant context, checking the caller's admin role themselves, and the invitee accepts on a signed-in page of the server. The server sends no email, so accept an invitation only for a signed-in user whose verified email matches it, and write that limit down in `TENANCY.md`. Set the right annotations and return clear 403-style errors for members.

**Broken into 8 tasks:**
1. `list_my_companies` — every company the user belongs to, with a reminder that switching means reconnecting, not calling a tool.
2. A `company_settings` table in Neon (currency, fiscal year start, sales threshold), with RLS — a new migration.
3. A Workers KV binding, plus `get_company_settings` — reads Neon, caches in KV under `tenantKey(ctx, "settings")`.
4. `update_company_settings` — admin-only, writes Neon, clears the KV cache, 403 for members.
5. `invite_member` — admin-only, writes an invitation through Better Auth's organization plugin.
6. An accept-invitation page — only for a signed-in user whose verified email matches the invite; document the "no email sent" limitation in `TENANCY.md`.
7. `remove_member` — admin-only; confirm removal actually takes effect on the removed member's very next call (rides on Prompt 3's live membership re-check).
8. A final sweep: correct annotations on all 4 new tools, a 403 test for each admin-only one, full typecheck/test run.

### Task 1 — `list_my_companies` ✅ done

**Purpose:** a user's Better Auth account can belong to more than one company (each sign-in creates a personal company, and `invite_member` — task 5 — will add more ways to join one). This tool lets them see every company they belong to. It's also a place to reinforce an architecture rule that's easy to forget: **no tool ever switches which company a token speaks for.** A token's company claim (`tenant`) is set once, at sign-in, by the consent screen's company picker (`src/auth.ts`'s `customAccessTokenClaims`) — switching means reconnecting through that flow again, never calling a tool. The tool's own description says so, so the model relays that to the user instead of trying (and failing) to find a "switch company" tool.

**Why no admin check is needed here, unlike `list_company_members`:** that tool lists *other people's* membership in the caller's own company (sensitive, admin-only). This tool only ever returns the caller's own memberships — nothing it shows could belong to someone else.

**Manual instructions:**
1. Open `src/index.ts`.
2. Add a new tool, `list_my_companies`, right near `list_company_members` (same file, same style) — `server.registerTool(...)`, modeled directly on `list_company_members`'s shape (lines ~138-178).
3. Query D1's `member` and `organization` tables, joined, filtered by `identity.userId` (not `identity.tenant` — this one isn't scoped to the current company, it's scoped to the user, across every company they're in).
4. Run `npm run typecheck`, then `npm test`.

**Code** (add to `src/index.ts`, alongside `list_company_members`):
```ts
server.registerTool(
	"list_my_companies",
	{
		title: "List my companies",
		description:
			"List every company your account belongs to. To work in a different company, reconnect to " +
			"this server and pick it on the consent screen — no tool here switches which company you're in.",
		inputSchema: z.object({}),
		outputSchema: z.object({
			companies: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })),
		}),
		annotations: { readOnlyHint: true, openWorldHint: false },
	},
	async () => {
		const { results } = await env.AUTH_DB.prepare(
			"SELECT organization.id as id, organization.name as name, member.role as role " +
				"FROM member JOIN organization ON organization.id = member.organizationId WHERE member.userId = ?",
		)
			.bind(identity.userId)
			.all<{ id: string; name: string; role: string }>();
		return {
			content: [{
				type: "text",
				text:
					`${results.length} compan${results.length === 1 ? "y" : "ies"}:\n` +
					results.map((c) => `- ${c.name} (${c.role})`).join("\n") +
					"\n\nTo switch, reconnect and pick a different one on the consent screen.",
			}],
			structuredContent: { companies: results },
		};
	},
);
```

**Verified:** typecheck clean; `npm test` — 7 test files, 30 tests, all still passing (no dedicated test yet for this tool — that's covered later, task 8's sweep — this just confirms nothing broke).

### Task 2 — A `company_settings` table in Neon, with RLS ✅ done

**Purpose:** `get_company_settings`/`update_company_settings` (tasks 3–4) need somewhere to store each company's currency, fiscal year start, and sales threshold — real business data scoped to one company, so it needs the same RLS treatment as `customers`, `orders`, etc.

**Key point:** this is tenant business data, so it has to exist on **every** tenant database (shared branch and the dedicated `step-07-enterprise-acme` branch), not just one — applied via `npm run db:migrate:all`, not the plain single-database `db:migrate`. Confirmed both `--- Migrating shared (step-07) ---` and `--- Migrating org-acme-enterprise (step-07-enterprise-acme) ---` printed `Applied 0010_create_company_settings_table.sql`.

**No sequence/grant statements needed:** migration `0003_create_connector_role.sql`'s `ALTER DEFAULT PRIVILEGES` already covers any future table the owner role creates, not just the tables it named at the time.

**Code** (`db/migrations/0010_create_company_settings_table.sql`):
```sql
CREATE TABLE company_settings (
	org_id TEXT PRIMARY KEY,
	currency TEXT NOT NULL DEFAULT 'USD',
	fiscal_year_start INTEGER NOT NULL DEFAULT 1 CHECK (fiscal_year_start BETWEEN 1 AND 12),
	sales_threshold NUMERIC NOT NULL DEFAULT 0,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON company_settings
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
```

**Verified:** `SELECT * FROM company_settings` on the shared branch returns `[]` (table exists, empty as expected); both tenant databases confirmed migrated; typecheck clean; `npm test` — 7 test files, 30 tests, all passing.

### Task 3 — A Workers KV binding, plus `get_company_settings` ✅ done

**Purpose:** every call to `get_company_settings` would otherwise mean a round trip to Neon just to read three values that rarely change. KV gives a fast, "good enough" cache in front of it — per AGENTS.md's own rule for this store, "small, read-mostly data that can be up to a minute stale." The real source of truth stays Neon; KV is just a short-lived copy.

**Why the cache key matters:** the prompt specifically says to cache under `tenantKey(ctx, "settings")` — the same helper from Prompt 3, which builds keys like `org:<orgId>:settings`. Using it here (instead of hand-writing a string) means every per-company cache key in this whole server, now and later, follows one convention.

**One real wrinkle, and the actual fix applied:** `tenantKey()` originally required a full `TenantContext` object (`{ orgId, userId, role, tier }`), but its body only ever reads `ctx.orgId` (`["org", ctx.orgId, ...parts].join(":")`). The first draft worked around this with a placeholder `tier: "shared"` object at the call site — but that placeholder put the literal word `tier` into `src/index.ts`, which **failed Prompt 4's own structural test** (`test/tenant-router.test.ts`'s "tool code never checks company tier" check) — a genuine, useful catch, not a false positive: it revealed the type was asking for more than the function needed. The real fix: narrowed `tenantKey()`'s parameter type in `src/tenant.ts` from `TenantContext` to `{ orgId: string }` — a safe, non-breaking narrowing, since every existing call site already has an `orgId`. `get_company_settings` now calls `tenantKey({ orgId: identity.tenant }, "settings")` directly, no placeholder, no `tier` anywhere in `src/index.ts`.

**Second pitfall, same test:** after narrowing the type, the test *still* failed — because the old placeholder code had been commented out rather than deleted, and the structural test's regex matches the word "tier" in comments too, not just executable code. Fixed by deleting the leftover comment lines entirely, not just commenting out the old code.

**Instructions:**
1. Create the KV namespace, in your own terminal: `npx cf kv namespace create learn-mcp-step-07-settings`, give the ID to Claude.
2. Claude adds the `SETTINGS_KV` binding to `cloudflare.config.ts`.
3. Add `get_company_settings` to `src/index.ts`, right after `list_my_companies`.
4. Run `npm run typecheck`, then `npm test`.

**Code** (`src/tenant.ts` — narrow `tenantKey`'s parameter type):
```diff
- export function tenantKey(ctx: TenantContext, ...parts: string[]): string {
+ export function tenantKey(ctx: { orgId: string }, ...parts: string[]): string {
	return ["org", ctx.orgId, ...parts].join(":");
  }
```

**Code** (`src/index.ts` — update the import from `./tenant`):
```ts
import { forTenant, resolveTenant, getPoolForOrg, tenantKey } from "./tenant";
```

**Code** (`src/index.ts` — new tool, after `list_my_companies`):
```ts
server.registerTool(
	"get_company_settings",
	{
		title: "Get company settings",
		description: "Get your company's currency, fiscal year start month, and sales threshold.",
		inputSchema: z.object({}),
		outputSchema: z.object({
			currency: z.string(),
			fiscalYearStart: z.number(),
			salesThreshold: z.number(),
		}),
		annotations: { readOnlyHint: true, openWorldHint: false },
	},
	async () => {
		const key = tenantKey({ orgId: identity.tenant }, "settings");

		const cached = await env.SETTINGS_KV.get<{ currency: string; fiscalYearStart: number; salesThreshold: number }>(key, "json");
		if (cached) {
			return {
				content: [{ type: "text", text: `Currency: ${cached.currency}, fiscal year starts month ${cached.fiscalYearStart}, sales threshold ${cached.salesThreshold}.` }],
				structuredContent: cached,
			};
		}

		const pool = await getPoolForOrg(env, identity.tenant);
		const settings = await forTenant(pool, identity.tenant, async (client) => {
			const { rows } = await client.query<{ currency: string; fiscal_year_start: number; sales_threshold: string }>(
				"SELECT currency, fiscal_year_start, sales_threshold FROM company_settings WHERE org_id = $1",
				[identity.tenant],
			);
			const row = rows[0];
			return {
				currency: row?.currency ?? "USD",
				fiscalYearStart: row?.fiscal_year_start ?? 1,
				salesThreshold: Number(row?.sales_threshold ?? 0),
			};
		});

		await env.SETTINGS_KV.put(key, JSON.stringify(settings), { expirationTtl: 60 });

		return {
			content: [{ type: "text", text: `Currency: ${settings.currency}, fiscal year starts month ${settings.fiscalYearStart}, sales threshold ${settings.salesThreshold}.` }],
			structuredContent: settings,
		};
	},
);
```

**Verified:** typecheck clean; `npm test` — 7 test files, 30 tests, all passing, including Prompt 4's structural "no tool code checks tier" test, which correctly failed once and caught a real design wart (see above) before passing.

### Task 4 — `update_company_settings` ✅ done

**Purpose:** the write side of what `get_company_settings` reads, and the reason the two tasks are paired tightly:

1. **Admin-only, with a real 403.** Settings are company-wide — a regular member shouldn't be able to change the currency everyone else's numbers are reported in. Same pattern as `list_company_members`: check `identity.role`, return `isError: true` with a clear message if it's not `admin`/`owner`.
2. **The KV cache has to be cleared on write, or it goes stale.** `get_company_settings` caches for up to 60 seconds. If this tool only wrote to Neon, the next `get_company_settings` call within that window would still return the old cached values — a real, user-visible bug. So this tool deletes the KV entry right after writing to Neon, forcing the next read back to the source of truth.

**Why the update is partial (an `INSERT ... ON CONFLICT ... DO UPDATE` with `COALESCE`), not "replace everything":** an admin should be able to change just the currency without being forced to re-supply the fiscal year start and sales threshold too. `COALESCE($n, company_settings.<column>)` means "use the new value if one was given, otherwise keep what's already there." A Zod `.refine()` on the input schema requires at least one field be provided, so a call with nothing to change is rejected up front.

**Instructions:**
1. Add `update_company_settings` to `src/index.ts`, right after `get_company_settings`.
2. Run `npm run typecheck`, then `npm test`.

**Code** (`src/index.ts` — new tool, after `get_company_settings`):
```ts
server.registerTool(
	"update_company_settings",
	{
		title: "Update company settings",
		description:
			"Update your company's currency, fiscal year start month, and/or sales threshold. Admins only — " +
			"a member calling this gets a clear error, not a partial or silent update.",
		inputSchema: z
			.object({
				currency: z.string().length(3).optional(),
				fiscalYearStart: z.number().int().min(1).max(12).optional(),
				salesThreshold: z.number().min(0).optional(),
			})
			.refine((v) => v.currency !== undefined || v.fiscalYearStart !== undefined || v.salesThreshold !== undefined, {
				message: "Provide at least one of currency, fiscalYearStart, or salesThreshold.",
			}),
		outputSchema: z.object({
			currency: z.string(),
			fiscalYearStart: z.number(),
			salesThreshold: z.number(),
		}),
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	async ({ currency, fiscalYearStart, salesThreshold }) => {
		if (identity.role !== "admin" && identity.role !== "owner") {
			return {
				isError: true,
				content: [{ type: "text", text: "Only an admin can update company settings." }],
			};
		}

		const pool = await getPoolForOrg(env, identity.tenant);
		const settings = await forTenant(pool, identity.tenant, async (client) => {
			const { rows } = await client.query<{ currency: string; fiscal_year_start: number; sales_threshold: string }>(
				`INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold)
				 VALUES ($1, COALESCE($2, 'USD'), COALESCE($3, 1), COALESCE($4, 0))
				 ON CONFLICT (org_id) DO UPDATE SET
					 currency = COALESCE($2, company_settings.currency),
					 fiscal_year_start = COALESCE($3, company_settings.fiscal_year_start),
					 sales_threshold = COALESCE($4, company_settings.sales_threshold),
					 updated_at = now()
				 RETURNING currency, fiscal_year_start, sales_threshold`,
				[identity.tenant, currency ?? null, fiscalYearStart ?? null, salesThreshold ?? null],
			);
			const row = rows[0];
			return {
				currency: row.currency,
				fiscalYearStart: row.fiscal_year_start,
				salesThreshold: Number(row.sales_threshold),
			};
		});

		await env.SETTINGS_KV.delete(tenantKey({ orgId: identity.tenant }, "settings"));

		return {
			content: [{ type: "text", text: `Updated: currency ${settings.currency}, fiscal year starts month ${settings.fiscalYearStart}, sales threshold ${settings.salesThreshold}.` }],
			structuredContent: settings,
		};
	},
);
```

**Verified:** typecheck clean; `npm test` — 7 test files, 30 tests, all passing (no leak this time — went in clean on the first try, no placeholder/comment pitfall like task 3). Note: the test run's console output included 4 "unhandled rejection / socket closed" errors from `pg-cloudflare` during pool teardown in `connector-role.test.ts` and `tenant-isolation.test.ts` — pre-existing connection-cleanup noise, not caused by this task, and the 30/30 passing count is unaffected.

### Task 5 — `invite_member` ✅ done

**Purpose — why this doesn't call Better Auth's own `createInvitation` API:** Better Auth's organization plugin has an endpoint for this (`auth.api.createInvitation`), but it expects to run inside a signed-in **browser session** — it reads the caller's session cookie to decide who the inviter is and whether they're allowed. This tool runs with a **connector OAuth token**, not a browser session, so per the prompt it writes directly into the same D1 tables the plugin itself uses, after doing the admin check itself (the thing the plugin's endpoint would otherwise do via the session).

**Schema confirmed from the migration file, not guessed:** `migrations/0001_better_auth_schema.sql`'s `invitation` table is `id, organizationId, email, role, status, expiresAt, createdAt, inviterId` — all D1 `date` columns are really just `TEXT`, and Better Auth itself writes ISO-8601 strings into them, so that's what this tool writes too.

**Two guard checks beyond the admin check, both real bugs they prevent:**
1. Already a member → reject with a clear message instead of creating a pointless invite.
2. Already has a pending invitation for that email in this company → reject and surface the existing invite's expiry, instead of inserting a duplicate row (the schema has no unique constraint on `organizationId` + `email`, so duplicates are possible unless checked in code).

**Code** (`src/index.ts`, after `update_company_settings`):
```ts
server.registerTool(
	"invite_member",
	{
		title: "Invite a member",
		description:
			"Invite someone to your company by email, as a member or an admin. Admins only. The invitee " +
			"accepts on a signed-in page of this server — no email is sent, so share the link yourself.",
		inputSchema: z.object({
			email: z.string().email(),
			role: z.enum(["member", "admin"]),
		}),
		outputSchema: z.object({
			invitationId: z.string(),
			email: z.string(),
			role: z.string(),
			expiresAt: z.string(),
		}),
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
	},
	async ({ email, role }) => {
		if (identity.role !== "admin" && identity.role !== "owner") {
			return {
				isError: true,
				content: [{ type: "text", text: "Only an admin can invite a member." }],
			};
		}

		const existingMember = await env.AUTH_DB.prepare(
			"SELECT member.id FROM member JOIN user ON user.id = member.userId " +
				"WHERE member.organizationId = ? AND user.email = ?",
		)
			.bind(identity.tenant, email)
			.first();
		if (existingMember) {
			return {
				isError: true,
				content: [{ type: "text", text: `${email} is already a member of this company.` }],
			};
		}

		const existingInvite = await env.AUTH_DB.prepare(
			"SELECT id, expiresAt FROM invitation WHERE organizationId = ? AND email = ? AND status = 'pending'",
		)
			.bind(identity.tenant, email)
			.first<{ id: string; expiresAt: string }>();
		if (existingInvite) {
			return {
				isError: true,
				content: [{ type: "text", text: `${email} already has a pending invitation (expires ${existingInvite.expiresAt}).` }],
			};
		}

		const id = crypto.randomUUID();
		const now = new Date();
		const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

		await env.AUTH_DB.prepare(
			"INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, createdAt, inviterId) " +
				"VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)",
		)
			.bind(id, identity.tenant, email, role, expiresAt, now.toISOString(), identity.userId)
			.run();

		return {
			content: [{
				type: "text",
				text: `Invited ${email} as ${role}. They accept by signing in to this server and visiting the invitation page — no email was sent, so share the link with them yourself. Expires ${expiresAt}.`,
			}],
			structuredContent: { invitationId: id, email, role, expiresAt },
		};
	},
);
```

**Verified:** typecheck clean; `npm test` — 7 test files, 30 tests, all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as before — unrelated to this task, 30/30 unaffected).

### Task 6 — The accept-invitation page ✅ done

**Purpose:** `invite_member` only creates a row in `invitation` — nobody is actually added to the company until this page runs. Unlike every other piece of this prompt, this is **not an MCP tool** — it's a plain HTTP page of the Worker itself, the same pattern as `/sign-in` and `/consent` in `src/pages.ts`: static HTML + vanilla JS that talks to Better Auth through the browser's own session cookie, never a token.

**Why this needs a manual email-match check, not a generic accept-invitation endpoint:** this server sends no email — there's no invitation link mailed to anyone, so nothing stops someone from guessing or finding an invitation `id`. The only thing that can stand between "I have the id" and "I'm now a member" is: the caller must be **signed in**, with a **verified** email, that **exactly matches** the invited address. That's the limitation the prompt asks to be written down in `TENANCY.md` — since no email is sent, matching addresses is the whole security model here.

**The shape of it:**
1. `GET /invitations/:id` serves a small page (new `acceptInvitationPage()` in `src/pages.ts`). Its JS asks `/api/auth/get-session` whether anyone's signed in — not signed in shows an inline sign-in/sign-up form (same pattern as `/sign-in`, but reloads itself instead of redirecting into the OAuth flow, since this page isn't part of a connector sign-in); signed in calls the accept endpoint immediately.
2. `POST /invitations/:id/accept` (a new `acceptInvitation()` helper in `src/index.ts`, routed in the `fetch` handler) does the real work server-side using the session cookie: reads the invitation from D1, checks it's still `pending` and not expired, checks `session.user.emailVerified && session.user.email === invitation.email`, and only then inserts a `member` row and marks the invitation `accepted`.

**One real gotcha hit while writing this in:** `src/pages.ts` and `src/index.ts` are CRLF-line-ending files, and a text edit built from LF-only text failed to match against the live file (`String to replace not found`) even though the visible content looked identical — the mismatch was in the invisible line-ending bytes, not the text itself. Fixed by writing the new `acceptInvitationPage` block to a scratch file, normalizing it to CRLF, and appending the bytes directly, then doing the smaller `src/index.ts` edits (which matched fine without this workaround — CRLF only broke the one large multi-line block, not shorter single-line edits).

**Code** (`src/pages.ts` — new export, appended after `consentPage`):
```ts
export function acceptInvitationPage(invitationId: string): Response {
	return page(
		"Accept invitation — Stockroom notes",
		`<h1>Accept invitation</h1>
<p id="status">Checking your sign-in...</p>
<div id="signin" hidden>
	<p>Sign in with the exact email this invitation was sent to — accepting only works for a matching, verified address.</p>
	<form id="form">
		<label for="email">Email</label>
		<input id="email" name="email" type="email" required autocomplete="email">
		<label for="password">Password</label>
		<input id="password" name="password" type="password" required minlength="8" autocomplete="current-password">
		<button type="submit" id="submit">Sign in</button>
	</form>
	<p><button type="button" id="toggle">Need an account? Create one instead</button></p>
</div>
<p id="error" class="error" hidden></p>
<script>
	const invitationId = ${JSON.stringify(invitationId)};
	const statusEl = document.getElementById("status");
	const signinEl = document.getElementById("signin");
	const errorEl = document.getElementById("error");
	function showError(message) {
		errorEl.textContent = message;
		errorEl.hidden = false;
	}

	async function acceptNow() {
		const response = await fetch("/invitations/" + invitationId + "/accept", {
			method: "POST",
			credentials: "include",
		});
		const result = await response.json().catch(() => null);
		if (response.ok) {
			signinEl.hidden = true;
			statusEl.hidden = false;
			statusEl.textContent = "You're in! You've joined " + (result && result.organizationName ? result.organizationName : "the company") + " as " + (result && result.role ? result.role : "a member") + ".";
		} else {
			statusEl.hidden = true;
			showError(result && result.message ? result.message : "Could not accept this invitation.");
		}
	}

	async function init() {
		const response = await fetch("/api/auth/get-session", { credentials: "include" });
		const session = await response.json().catch(() => null);
		if (!session || !session.user) {
			statusEl.textContent = "Sign in to accept this invitation.";
			signinEl.hidden = false;
			return;
		}
		statusEl.textContent = "Signed in as " + session.user.email + ". Accepting...";
		await acceptNow();
	}

	let mode = "sign-in";
	const toggle = document.getElementById("toggle");
	const submit = document.getElementById("submit");
	toggle.addEventListener("click", () => {
		mode = mode === "sign-in" ? "sign-up" : "sign-in";
		toggle.textContent = mode === "sign-in" ? "Need an account? Create one instead" : "Already have an account? Sign in instead";
		submit.textContent = mode === "sign-in" ? "Sign in" : "Create account";
	});
	document.getElementById("form").addEventListener("submit", async (event) => {
		event.preventDefault();
		errorEl.hidden = true;
		const email = document.getElementById("email").value;
		const password = document.getElementById("password").value;
		const endpoint = mode === "sign-in" ? "/api/auth/sign-in/email" : "/api/auth/sign-up/email";
		const body = mode === "sign-in" ? { email, password } : { email, password, name: email };
		const response = await fetch(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "include",
			body: JSON.stringify(body),
		});
		if (!response.ok) {
			const problem = await response.json().catch(() => null);
			showError(problem && problem.message ? problem.message : "Sign-in failed. Check your email and password.");
			return;
		}
		signinEl.hidden = true;
		statusEl.hidden = false;
		statusEl.textContent = "Signed in. Accepting...";
		await acceptNow();
	});

	init();
</script>`,
	);
}
```

**Code** (`src/index.ts` — import updated):
```ts
import { consentPage, signInPage, acceptInvitationPage } from "./pages";
```

**Code** (`src/index.ts`'s `fetch` handler — two new routes, right after `/consent`):
```ts
if (url.pathname === "/sign-in") return signInPage();
if (url.pathname === "/consent") return consentPage();

const invitationPageMatch = url.pathname.match(/^\/invitations\/([^/]+)$/);
if (invitationPageMatch && request.method === "GET") return acceptInvitationPage(invitationPageMatch[1]);

const invitationAcceptMatch = url.pathname.match(/^\/invitations\/([^/]+)\/accept$/);
if (invitationAcceptMatch && request.method === "POST") return acceptInvitation(workerEnv, request, invitationAcceptMatch[1]);
```

**Code** (`src/index.ts` — new helper, right before `const handler = createMcpHandler(...)`):
```ts
async function acceptInvitation(workerEnv: Env, request: Request, invitationId: string): Promise<Response> {
	const auth = createAuth(workerEnv, request);
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session?.user) {
		return Response.json({ message: "Sign in first." }, { status: 401 });
	}

	const invitation = await workerEnv.AUTH_DB.prepare(
		"SELECT organizationId, email, role, status, expiresAt FROM invitation WHERE id = ?",
	)
		.bind(invitationId)
		.first<{ organizationId: string; email: string; role: string | null; status: string; expiresAt: string }>();

	if (!invitation || invitation.status !== "pending" || new Date(invitation.expiresAt) < new Date()) {
		return Response.json({ message: "This invitation is no longer valid." }, { status: 404 });
	}

	if (!session.user.emailVerified || session.user.email.toLowerCase() !== invitation.email.toLowerCase()) {
		return Response.json(
			{ message: `Sign in with a verified ${invitation.email} account to accept this invitation.` },
			{ status: 403 },
		);
	}

	const organization = await workerEnv.AUTH_DB.prepare("SELECT name FROM organization WHERE id = ?")
		.bind(invitation.organizationId)
		.first<{ name: string }>();

	await workerEnv.AUTH_DB.batch([
		workerEnv.AUTH_DB.prepare(
			"INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
		).bind(crypto.randomUUID(), invitation.organizationId, session.user.id, invitation.role ?? "member", new Date().toISOString()),
		workerEnv.AUTH_DB.prepare("UPDATE invitation SET status = 'accepted' WHERE id = ?").bind(invitationId),
	]);

	return Response.json({ organizationName: organization?.name ?? "the company", role: invitation.role ?? "member" });
}
```

**Code** (`TENANCY.md` — new section appended at the end):
```markdown
## 5. Invitations: no email is sent

`invite_member` writes a pending `invitation` row (prompt 5, task 5). This server **never sends that invitation by email** — the admin who called the tool has to share the link (`/invitations/<id>`) with the invitee themselves.

Because no email is sent, there is no secret link that only the real invitee could have received — the `invitation` id alone proves nothing. So `POST /invitations/:id/accept` (`src/index.ts`) enforces the real boundary itself: it only turns an invitation into membership for a user who is **signed in** and whose **verified** email **exactly matches** the invited address. Anyone else gets a 403, whether or not they know the invitation id.
```

**Verified:** typecheck clean; `npm test` — 7 test files, 30 tests, all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as before — unrelated, 30/30 unaffected). No dedicated test yet for the accept flow itself (it's an HTTP route, not a tool) — that's covered conceptually by task 8's final sweep, though a true end-to-end test of this page would need an integration test that signs in and posts to `/invitations/:id/accept`, which isn't in this step's existing test style (all current tests exercise tools, not raw HTTP routes).

### Task 7 — `remove_member` ✅ done

**Purpose:** the write side of membership — pure removal. Beyond the usual admin gate, it adds three checks, each preventing a real mistake:
1. **Target must actually be a member** — a clear "not a member" error instead of a silent no-op.
2. **Can't remove yourself** — through this tool, that would be an easy way to accidentally lock yourself out; the error tells you to have another admin do it.
3. **Can't remove the last owner** — otherwise the company could end up with no one who has full authority over it.

**Why nothing extra was needed to make removal "take effect on the next call":** this is free, as a direct consequence of Prompt 3's architecture. Every `/mcp` request re-reads the caller's current membership from D1 live, before any tool runs (`resolveTenant()` in `src/tenant.ts`, called from the `fetch` handler). The moment `remove_member` deletes the `member` row, that person's very next request hits `resolveTenant()`, finds no row, and gets a 403 — the tool doesn't need to know or enforce that itself.

**Code** (`src/index.ts`, after `invite_member`):
```ts
server.registerTool(
	"remove_member",
	{
		title: "Remove a member",
		description:
			"Remove someone from your company by email. Admins only. They lose access on their very next " +
			"call — membership is re-checked live, never trusted from an old token.",
		inputSchema: z.object({
			email: z.string().email(),
		}),
		outputSchema: z.object({
			removedEmail: z.string(),
			removedRole: z.string(),
		}),
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	async ({ email }) => {
		if (identity.role !== "admin" && identity.role !== "owner") {
			return {
				isError: true,
				content: [{ type: "text", text: "Only an admin can remove a member." }],
			};
		}

		const target = await env.AUTH_DB.prepare(
			"SELECT member.id as memberId, member.userId as userId, member.role as role " +
				"FROM member JOIN user ON user.id = member.userId " +
				"WHERE member.organizationId = ? AND user.email = ?",
		)
			.bind(identity.tenant, email)
			.first<{ memberId: string; userId: string; role: string }>();

		if (!target) {
			return {
				isError: true,
				content: [{ type: "text", text: `${email} is not a member of this company.` }],
			};
		}

		if (target.userId === identity.userId) {
			return {
				isError: true,
				content: [{ type: "text", text: "You can't remove yourself. Have another admin do it." }],
			};
		}

		if (target.role === "owner") {
			const { results } = await env.AUTH_DB.prepare(
				"SELECT id FROM member WHERE organizationId = ? AND role = 'owner'",
			)
				.bind(identity.tenant)
				.all();
			if (results.length <= 1) {
				return {
					isError: true,
					content: [{ type: "text", text: "Can't remove the only owner. Promote someone else first." }],
				};
			}
		}

		await env.AUTH_DB.prepare("DELETE FROM member WHERE id = ?").bind(target.memberId).run();

		return {
			content: [{ type: "text", text: `Removed ${email} (was ${target.role}). They'll lose access on their next call.` }],
			structuredContent: { removedEmail: email, removedRole: target.role },
		};
	},
);
```

**Code** (`test/index.test.ts` — added `resolveTenant` to the existing import, plus a new `describe` block, calling the real tool through the in-memory MCP client — the same `connectAsIdentity()` pattern as `list_company_members` — then confirming removal with a direct `resolveTenant()` check, proving the tool's actual effect rather than just its SQL):
```ts
import { resolveTenant } from "../src/tenant";
```
```ts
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
```

**Verified:** typecheck clean; `npm test` — 7 test files, 32 tests (30 + the 2 new ones), all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as before — unrelated, unaffected). Appended via the same CRLF-safe scratch-file method as task 6's `pages.ts` block, since `test/index.test.ts` is also CRLF.

### Task 8 — The final sweep ✅ done

**Purpose:** not new functionality — a check of what was already built, so Prompt 5 doesn't end on an assumption.

1. **Annotations on all 5 new tools, checked against the file's existing conventions, not just eyeballed:** `list_my_companies` and `get_company_settings` use `{ readOnlyHint: true, openWorldHint: false }`, matching every other read-only tool already in the file. The three write tools each got a deliberately chosen, honest set of hints rather than a copy-pasted default: `update_company_settings` (`idempotentHint: true` — calling it twice with the same values leaves things the same), `invite_member` (`idempotentHint: false` — a second identical call hits the "already pending" guard and behaves differently), `remove_member` (the only one of the five marked `destructiveHint: true`, since it's the only one that actually deletes data). Nothing needed changing — this was done correctly as each tool was built.
2. **A real gap found by checking, not assuming:** of the three admin-only tools (`update_company_settings`, `invite_member`, `remove_member`), only `remove_member` had a 403 test (added in task 7). `update_company_settings` and `invite_member` had **no test coverage at all**. Closed with one 403 test each.
3. **A structural test that had gone stale:** `test/tenant.test.ts`'s "no tool accepts a company or tenant id as an argument" test hardcodes a list of every tool's known input fields — it predated all 5 of this prompt's new tools, so it was silently not checking any of them. Extended the list so it covers them too.

**Code** (`test/index.test.ts` — two new `describe` blocks, appended after `remove_member`'s):
```ts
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
```

**Code** (`test/tenant.test.ts` — extended `knownInputFields`):
```ts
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
```

**Verified:** typecheck clean; `npm test` — 7 test files, **34 tests** (32 + the 2 new 403 tests), all passing (same pre-existing `pg-cloudflare` socket-teardown noise in the console as before — unrelated, unaffected). `test/index.test.ts` is CRLF, so the two new blocks were appended with the same CRLF-safe scratch-file method as tasks 6 and 7; `test/tenant.test.ts` is plain LF and took a normal in-place edit.

## Prompt 5 — done

All 8 tasks complete. 5 new tools (`list_my_companies`, `get_company_settings`, `update_company_settings`, `invite_member`, `remove_member`), one new HTTP page/route pair (`/invitations/:id`, `/invitations/:id/accept`), one new Neon table (`company_settings`, with RLS, on both tenant branches), one new KV binding (`SETTINGS_KV`), and the "no email sent" limitation documented in `TENANCY.md`. Final state: typecheck clean, 7 test files, 34 tests, all passing.

## Todo / future enhancements

- **`identity`'s real tier is still never resolved anywhere.** `tenantKey()` no longer needs it (task 3 narrowed its parameter type to just `{ orgId: string }`), so this is no longer blocking anything — but `resolveTenant()` still always returns a fixed value conceptually, and nothing in this server yet looks up a given identity's real tier from the `tenants` table. Worth doing properly whenever something actually needs to know it (unlike `tenantKey()`, which turned out not to).
