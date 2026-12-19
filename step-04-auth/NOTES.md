# Step 04 notes

Live `/mcp` URL: https://learn-mcp-step-04.emimo56.workers.dev/mcp

## What this step added

OAuth sign-in with Better Auth and Cloudflare D1, so every tool call knows who is calling. Every user belongs to a company (tenant) with a role, and notes are scoped by `org:<orgId>:user:<userId>:note:<id>` in Workers KV, read from the verified token — never from a tool argument. `list_company_members` shows a role check at work (admin/owner only).

## Testing

- `npm run typecheck` and `npm test` pass (29/29 tests).
- Tested in Claude Desktop/claude.ai: signed up, created a note, listed notes, deleted a note. Screenshots in `screenshots/` and `claude.png`.
- Tested in ChatGPT: enabled the connector, signed up, created a note, listed notes, listed company members. Screenshots in `screenshots/` and `chatgpt.png`.
- Fixed a real bug along the way: claude.ai's Client ID Metadata Document is hosted at `claude.ai`, and the server's CIMD allowlist only trusted `chatgpt.com`, so claude.ai was refused as an "invalid client." Added `claude.ai` to the allowlist in `src/oauth-network.ts`.

## Practice questions

Practice: [FILL IN YOUR OWN ANSWERS HERE BEFORE CHECKING THE KEY, e.g. 

1 B. A 401 response whose WWW-Authenticate header points to the server's protected-resource metadata
2 C. Refuse it, because a token must have been issued for this server's own resource 
3 D. From the verified token, resolved by the server, never from anything the model sends
4 D. Checking the user's role once at sign-in and storing it in the token for the client to enforce
5 B. Manual, which asks before editing files or running commands and shows each diff
6 C. Prefix keys with the company and owner, such as org:<orgId>:user:<userId>:note:<id>, from the token
7 A. A client ID that is a URL to a document describing the client (a Client ID Metadata Document)
8 B. Add .dev.vars to .gitignore, so the agent's tools skip the file
9 B. Better Auth refuses to start if it finds any tables it didn't create itself in the same database
10 idk
11 B. A Worker secret when deployed, and a git-ignored .dev.vars locally, with placeholders committed
12 D. In the D1 auth database's users, sessions and OAuth tables, queried through cf
13 idk
14 B. Better Auth's organization plugin: companies, their members, roles and invitations
15 D. The variable expires after one minute, as Workers clear module memory on a fixed schedule between requests

## Auth trace notes (`/mcp` route, `src/index.ts`)

- `createAuth` at line 349: Not "again" in the same request — each incoming request only hits one branch (`/api/auth`, or `/mcp`), and `createAuth` builds a fresh Better Auth instance for that branch. This fires on every single tool call Claude makes (not tied to a "Stockroom website" — there is no such site; it's your Worker's `/mcp` endpoint being called directly).
- `resource` on line 356: `new URL("/mcp", request.url).toString()` — the full URL of your `/mcp` endpoint. It's compared against the token's `aud` (audience) claim, so a token issued for a different endpoint gets rejected.
- `claims` comes from: `requireMcpAuth` verifies the bearer token (signature, issuer, audience, expiry) using this auth instance's JWKS, then decodes it — `claims` is that decoded JWT payload (`sub`, `tenant`, `scope`, `aud`, `jti`...), the same fields `customAccessTokenClaims` wrote in auth.ts:115 at sign-in.
- `verifiedRequest`: the original request, handed back by `requireMcpAuth` once it's confirmed authentic — same call, now proven to carry a valid token, passed on to `handler.fetch`.

1. `requireMcpAuth(auth, handler, opts)` shape — yes, exactly that: `auth` (your Better Auth instance), then the async `(verifiedRequest, claims) => {...}` callback, then an options object `{ resource }`. In the code it's called and invoked in one line: `requireMcpAuth(auth, asyncFn, { resource })(request)`.

2. Why `{ resource }` as an object? — `opts` can carry several optional settings (`resource`, `issuer`, `requiredScopes`, `jwksUrl`...). `{ resource }` is shorthand for `{ resource: resource }` — we're only setting that one option; everything else falls back to a default (e.g. `issuer` defaults to the auth server's own base URL).

3. How does it hand back `verifiedRequest`/`claims`? — Inside `requireMcpAuth` (in the `@better-auth/mcp` package itself, not your code): it pulls the bearer token out of the request's `Authorization` header, fetches your auth server's public keys (JWKS), verifies the token's signature/issuer/audience/expiry — and only if all that passes, it calls your callback with `(verifiedRequest, claims)`: `verifiedRequest` is just the same request (now proven authentic), `claims` is the decoded JWT payload.

4. `resource` — yes: `new URL("/mcp", request.url).toString()` = request's origin + `/mcp`, e.g. `https://your-tunnel.../mcp`. This is passed as the audience the token's `aud` claim must match.

5. Line 343 vs 348 — every tool call: a tool call (`create_note`, `list_notes`, etc.) is a POST to `/mcp`, so it always hits line 348, never 343. Line 343 (`/api/auth`, `/.well-known`) only fires during sign-in/token-issuance/discovery — not tool calls.

6. Disable → re-enable the connector: disabling just stops Claude from calling your server at all (nothing hits either branch). Re-enabling, Claude's next tool call goes straight back to line 348 using its already-stored access token — if that token's still valid, `requireMcpAuth` verifies it fine (no new sign-in needed), and line 369's live DB check still re-confirms current role. Only if the token had expired/been revoked would Claude be sent back through sign-in (hitting line 343) to get a fresh one.

`requireMcpAuth(auth, asyncFn, { resource })` returns a function — look at its source: `return async (req) => {...}`. So calling `requireMcpAuth(...)` doesn't do the auth check itself, it just builds a ready-to-use "guarded handler" function and hands it back.

That returned function still needs the actual incoming `Request` to check — so `(request)` right after is calling that returned function, passing it this request to verify. It's the same pattern as `someFn(a, b)(c)`: `someFn(a, b)` builds something, then `(c)` immediately calls what it built.

So in `index.ts:357-385`: `requireMcpAuth(auth, asyncFn, { resource })` → builds the guard; `(request)` → runs it on this request right now.

### What we call vs. what we're given back

What we call, and what we hand in:

```
requireMcpAuth(auth, asyncFn, { resource })(request)
```

We provide exactly 4 things: `auth` (ours), `asyncFn` (our own callback function, written by us), `{ resource }` (ours), and `request` (the real raw incoming request from the network — unverified at this point).

We do **not** provide `verifiedRequest` or `claims` anywhere. Those don't exist yet when we call this.

<span style="color:green">

What happens inside (the library's own code, not ours):

1. The library takes our `request`, reads its `Authorization` header, checks the token against JWKS.
2. If that succeeds, the library itself constructs `accessTokenClaims` (the decoded token) and calls `asyncFn(request, accessTokenClaims)` — our function, with its values.

So `verifiedRequest`/`claims` are outputs the library produces and hands to us, not inputs we hand to it. We only named the parameters `verifiedRequest, claims` in our own function signature — those names are just labels for whatever the library passes in.

This is exactly Java's functional-interface pattern, just with less ceremony:

</span>

```java
// Java: you write a Consumer, pass it in, framework calls it later
someRequest.verify(auth, (verifiedRequest, claims) -> {
    // your code — JVM/Spring calls this for you, with values IT built
});
```

```ts
// TypeScript: same idea, the function itself is the thing you pass
requireMcpAuth(auth, (verifiedRequest, claims) => {
    // your code — the library calls this for you, with values IT built
}, { resource })(request);
```

The one TypeScript-specific wrinkle (not very Java-like) is that a function can return another function, and you can call the result immediately with `(request)` tacked on the end — that's what confused me earlier. In Java you'd never write `method(a, b)(c)`; you'd call `method(a, b)` to get back an object (say, a `Function<Request, Response>`), then separately call `.apply(c)` on it. TypeScript just lets you chain the second call directly without a named variable in between — `requireMcpAuth(auth, asyncFn, opts)` returns a function, and `(request)` calls that returned function in the same expression.

That's the one concept worth drilling: **functions as values, and functions returning functions** ("currying" / "higher-order functions"). Once that clicks, this file reads like ordinary callback-passing, same as `.then()`, `addEventListener`, or a Java lambda — just with that one extra "call what it just returned" step.

### The two different things both called "handler"

"`verifiedRequest`: the original request, handed back by `requireMcpAuth` once it's confirmed authentic — same call, now proven to carry a valid token, passed on to `handler.fetch`" — what is `handler`, is it `mcpHandler` from the top?

Yes — `handler.fetch(verifiedRequest, { authInfo })` at `index.ts:384` refers to the top-level `const handler = createMcpHandler(buildServer, { route: "/mcp" })` at `index.ts:330`.

Worth flagging the naming collision, since it's likely adding to the confusion: the word "handler" is used for two different things in this file:

1. The library's parameter name for the callback we pass into `requireMcpAuth(auth, handler, opts)` — in the library's own source (`mcp/index.mjs:236`), `handler` is just what they named that parameter. In our code, that's the `async (verifiedRequest, claims) => {...}` arrow function itself — an anonymous function, we never gave it the name `handler`.
2. Our own module-level `const handler` at line 330 — the actual MCP server handler, built from `createMcpHandler`. Totally separate thing, just happens to share the English word "handler" because both are, generically, "something that handles a request."

So the chain at the end is: `requireMcpAuth` verifies the token → calls our arrow function (library's "handler" argument) with `(verifiedRequest, claims)` → inside that arrow function's body, we call our `handler.fetch(...)` (the module-level one) to actually run the matching MCP tool.

<span style="color:green">

### `export function buildServer` vs. `export default` — which one does Cloudflare actually run?

In `index.ts` there's `export function buildServer(...)` and `export default {...}`. Only `export default` is special to Cloudflare's runtime — it's the Worker's one required entry point, and the runtime calls `.fetch(...)` on it automatically for every incoming request.

`export function buildServer` is a named export, exported only so the test file can import it directly (`test/index.test.ts`, per the comment at line 86) — Cloudflare's runtime never calls it on its own. It only runs when `handler.fetch` calls it internally, or when a test imports and calls it by name.

So: one default export = the real entry point; any other named exports are just things made available for other code (like tests) to call deliberately — not run automatically.

### Module load vs. per-request — and the full `create_note` trace again

Module load (top to bottom, happens ONCE per Worker instance, before any request):

- All the `import`s run.
- `noteSchema`, the `Identity` interface, `readIdentity`, `NOTE_DATA_WARNING`, `noteKeyPrefix`, `getNote`, `listNotesPage`, `previewOf` are all just defined — none of their bodies run yet.
- `function buildServer(ctx) {...}` is also just defined — not called yet, even though it's a big function with all the `registerTool` calls inside it.
- `const handler = createMcpHandler(buildServer, { route: "/mcp" })` at line 330 does run now, at load time — it builds the `handler` object and hands it a reference to `buildServer` to call later, per request.
- `export default { fetch(...) {...} }` — again, just creates the object; the `fetch` method body doesn't run yet.

So: nothing executes per-request until Cloudflare's runtime calls `fetch(request, workerEnv, ctx)` on that exported object. That's the true entry point.

Tracing one `create_note` call, from where we stopped (`if (url.pathname === "/mcp")`):

- Line 356-357: builds `resource`, calls `requireMcpAuth(auth, asyncFn, { resource })(request)`. We are not calling `handler` here at all — `auth` is the Better Auth instance, `asyncFn` is our own callback, `handler` hasn't entered the picture yet.
- The library verifies the token (inside its own package — skip unless going further in).
- Once verified, the library calls our callback: `async (verifiedRequest, claims) => {...}`.
- Inside it: reads `claims.sub`/`claims.tenant` (line 358-359), re-checks membership in D1 (line 369), builds `authInfo` (line 378).
- Only now, at line 384, do we touch the module-level `handler` — calling `.fetch(verifiedRequest, { authInfo })` on the object that was already built back at module-load time. We're not constructing it here, just invoking its method, now, with this request's `verifiedRequest` and `authInfo`.
- How context gets pulled out: `handler.fetch` (inside `createMcpHandler`'s own code — the `agents/mcp/server` package) takes the `authInfo` we just handed it and, for this one call, invokes `buildServer(ctx)` — and `ctx` is where it puts that same `authInfo`. That's why `readIdentity(ctx)` at line 88 can read `ctx.authInfo.extra` — it's the exact object we built two steps ago, just passed through.
- `buildServer` runs fresh, for this one request only — all the `registerTool` calls happen now, each one closing over this request's `identity`.
- How it matches the tool call: `verifiedRequest`'s body is the actual JSON-RPC payload Claude sent — `{"method":"tools/call","params":{"name":"create_note","arguments":{"text":"..."}}}`. `handler.fetch`'s own internal MCP routing (library code) looks up `"create_note"` in the tool registry `buildServer` just built, validates `{ text: "..." }` against that tool's `inputSchema` (Zod), and — only once that passes — calls the `async ({ text }) => {...}` callback at line 167.
- That callback runs (builds the note, `env.NOTES.put(...)`, returns `{ content, structuredContent }`) — that return value gets wrapped back into a JSON-RPC response by the same library code, and flows back out through every layer just stepped into, until Claude receives it.

</span>

### `create_note` tool, `index.ts:153-183`, line by line

```
server.registerTool(
```
Registers one tool on this request's fresh `McpServer` instance.

```
	"create_note",
```
The tool's name — this is the string Claude sends in `{"params":{"name":"create_note"}}` to call it.

```
	{
		title: "Create note",
		description:
			"Save a new account note for a sales rep, such as a call summary or a follow-up reminder. Returns the note's id.",
```
Metadata shown to the model — this is what Claude reads to decide when to call this tool and how to describe it to the user. Not security-relevant, purely for the model's judgment.

```
		inputSchema: z.object({
			text: z.string().min(1).max(2000).describe("The note's text, up to 2000 characters."),
		}),
```
A Zod schema. Before your callback ever runs, the MCP library validates the incoming `arguments` against this — rejects anything that isn't a string, is empty, or is over 2000 chars. `describe(...)` is just documentation text the model sees, not a runtime check.

```
		outputSchema: z.object({ id: z.string(), text: z.string(), createdAt: z.string() }),
```
Shape the tool promises to return in `structuredContent` — also validated, this time on the way out.

```
		annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
```
Hints for clients/UIs: this tool writes data (`readOnlyHint: false`) but isn't destructive (`destructiveHint: false`, explicitly set — the comment above explains it would otherwise default to `true` once `readOnlyHint` is `false`).

```
	},
	async ({ text }) => {
```
The actual handler. `{ text }` destructures the one field out of the already-validated input — by this point, `text` is guaranteed to be a non-empty string ≤2000 chars.

```
		const countdown = String(1e13 - Date.now()).padStart(13, "0");
```
`1e13` is a number far in the future (year ~2286 in epoch-ms terms); subtracting the current timestamp gives a number that gets smaller as time goes on. Padded to 13 digits so it sorts correctly as a string. This is purely so KV's alphabetical key ordering puts the newest note first.

```
		const note = { id: `${countdown}-${crypto.randomUUID()}`, text, createdAt: new Date().toISOString() };
```
Builds the note object. The id is `countdown` (for sort order) + a random UUID (so two notes created in the same millisecond never collide).

```
		await env.NOTES.put(`${noteKeyPrefix(identity)}${note.id}`, JSON.stringify(note));
```
The actual write. `noteKeyPrefix(identity)` (index.ts:57) builds `org:<tenant>:user:<userId>:note:` from the identity read out of `ctx.authInfo` back in `buildServer` — never from anything the model or tool input supplied. This prefix is the entire tenant-isolation mechanism for this tool.

```
		handler.notify.resourcesChanged();
```
Tells any connected client that the `note://` resource list changed (since a new note now exists), so it can refresh if it's showing one. `handler` here is the module-level MCP handler object from line 330 — this works because by the time this callback actually runs (on a real request), `handler` has already been assigned, even though it's declared later in the file (a closure capturing a `const` that's initialized before this code path can ever execute — the comment right above this line explains exactly that).

```
		return {
			content: [{ type: "text", text: `Saved note ${note.id}.` }],
			structuredContent: note,
		};
```
What the model sees back: a human-readable text line, plus the structured `note` object validated against `outputSchema` above. Both are sent to Claude in the tool result.

## Project defence

[PASTE YOUR DEFENCE VIDEO LINK HERE — an unlisted YouTube link, Loom, or shared Drive file, up to 5 minutes, covering: it works, one tool end to end, one tenant-isolation decision (how a user's company is chosen and how it scopes note keys), and one change you made to what Claude proposed.]

## Reflection

[WRITE THESE THREE LINES YOURSELF, IN YOUR OWN WORDS — this is the part the bootcamp asks you to do, not Claude:]

- What I learned: i learnt the auth flow in detail. 
- What was hard, and how I got past it: the auth flow was hard to learn,  i learnt using claude in small steps, went to
see the documentation and offical docs on better auth website as well. than ran things through debugger. 
all of  a sudden mcp inspector stopped working as there was no fall back for cimd.  so I deployed the test instance using claude desktop and that helped me use the chrome developer tools debugger to understand the flow. 
- What I will learn next, on my own:  I have to learn how to run these tests in debug mode. 

