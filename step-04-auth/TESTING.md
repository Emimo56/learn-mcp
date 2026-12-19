# Testing step-04-auth locally with Claude Desktop + Chrome DevTools debugger

Working notes for the "Defend your project" trace (SUBMITTING.md #10). Not part of
the submission — scratch notes only.

## 1. Start the local dev server

```powershell
npm run dev
```

Runs `cf dev` → delegates to Vite. Leaves you a terminal with:
- Local: `http://localhost:5173/`
- Debug: `http://localhost:5173/__debug`

## 2. Open a public tunnel (Claude Desktop needs a reachable HTTPS URL)

In that same terminal, press `t` then Enter. Vite's Cloudflare plugin opens a
Quick Tunnel and prints a URL like:

```
https://<random-words>.trycloudflare.com/
```

Your MCP endpoint is that URL + `/mcp`.

**Known limitation:** Quick Tunnels (`trycloudflare.com`) do not support
Server-Sent Events. The terminal will print:

```
Quick tunnels do not support Server-Sent Events (SSE). Use a named Cloudflare
Tunnel if you need SSE over a public URL.
```

This step's auth (`src/auth.ts`) builds its `resource`/base URL from the
incoming request, so it adapts automatically to whatever tunnel URL is live —
no code change needed when the URL changes on restart.

## 3. Add the connector in Claude Desktop

Settings → Connectors → Add custom connector → paste `https://<tunnel>/mcp`.

Claude will:
1. Fetch its own Client ID Metadata Document from
   `https://claude.ai/oauth/mcp-oauth-client-metadata` (CIMD, not Dynamic
   Client Registration — this server only supports CIMD, see
   `src/oauth-network.ts`'s `ALLOWED_CIMD_HOSTS`).
2. Redirect you through `/sign-in` and `/consent` on the tunnel domain.
3. Sign up/sign in with email+password, pick a company, approve access.

If you see "Couldn't register with ...'s sign-in service": re-add the
connector. `src/oauth-network.ts`'s `fetchClientMetadataResource` has
temporary debug logging (`[cimd-fetch] ...`) that prints the exact URL,
status and body fetched — check the terminal.

## 4. Open the DevTools debugger

In Chrome, open `http://localhost:5173/__debug`. This attaches a real
Chrome DevTools frontend to the local Worker (`workerd`) process.

**Re-open this tab and re-set breakpoints after every Vite hot reload** —
an HMR update (`hot updated: virtual:cloudflare/worker-entry`) creates a
fresh module instance, and breakpoints set before the reload go stale.

## 5. Breakpoints for the "one tool, end to end" trace (create_note)

In order of what actually fires, all in `src/index.ts` unless noted:

| # | Location | What it shows |
|---|----------|----------------|
| 1 | `index.ts:348` `if (url.pathname === "/mcp")` | request matched to MCP route |
| 2 | `index.ts:349` `createAuth(workerEnv, request)` | auth instance built; step into it to see `resource` derived from `request.url` (`auth.ts:22`) |
| 3 | `index.ts:357` inside `requireMcpAuth(...)` callback | token verified (signature, issuer, audience, expiry) — **auth** |
| 4 | `index.ts:369` the `membership` query | live tenant/role recheck against D1, never trusting the token's claims |
| 5 | `index.ts:378` `authInfo` built | verified identity (`userId`, `tenant`, `role`) attached to the request |
| 6 | `index.ts:384` `handler.fetch(...)` | hands off into the MCP server with that identity |
| 7 | `index.ts:88` `readIdentity(ctx)` in `buildServer` | **tenant context** read back out of `ctx.authInfo.extra` |
| 8 | `index.ts:167` top of the `create_note` handler | **input schema** already validated (`{ text }`) |
| 9 | `index.ts:173` `env.NOTES.put(...)` | the actual **data write**, keyed by `noteKeyPrefix(identity)` (tenant isolation) |
| 10 | `index.ts:178-181` the `return { content, structuredContent }` | **what the model sees** back |

## 6. Known issue — revisit tomorrow

**The request times out if the debugger is paused on a breakpoint for too
long.** Claude Desktop (or the tunnel) gives up waiting for the response
before you finish stepping through. Need to find a way to pause without
the client-side request timing out — options to look into:
- A longer client-side timeout isn't something we control from the server.
- Test with a raw `curl`/script against the tunnel URL instead of through
  Claude Desktop's own timeout, while still stepping in DevTools.
- Record the walkthrough in two passes: one normal run to confirm the path
  works, and a second where breakpoints are hit one at a time quickly
  rather than held for long explanations (narrate after, not while paused).
