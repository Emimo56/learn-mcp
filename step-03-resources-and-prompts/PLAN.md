# Step 03 Plan: Expose notes as resources + list-changed notification

Written in plan mode for the README's "Build it with Claude Code" prompt 3 ("Publish notes as
resources"). Scope: resources + notification only — the `summarize_notes` prompt is README
prompt 4 and is not covered here.

## Context

`src/index.ts` started as a straight copy of step-02: four tools (`list_notes`, `get_note`,
`create_note`, `delete_note`) over a KV-backed notes store, with no resources. The goal is to add
the other half of MCP's data-exposure story — resources — so a `note://{id}` resource template
covers `resources/list` and `resources/read`, and `create_note`/`delete_note` fire a list-changed
notification when the data changes.

## Implementation (all in `src/index.ts`)

### 1. Shared KV helpers (pure refactor, no behavior change)

Extracted the KV read/list logic that `list_notes` and `get_note` already had inline into two
module-level functions, so the resource template can reuse them instead of duplicating pagination
and parsing:

```ts
async function getNote(id: string) {
	const raw = await env.NOTES.get(`note:${id}`);
	return raw ? noteSchema.parse(JSON.parse(raw)) : null;
}

async function listNotesPage(cursor?: string) {
	const page = await env.NOTES.list({ prefix: "note:", cursor, limit: 20 });
	const notes = await Promise.all(
		page.keys.map(async (key) => noteSchema.parse(JSON.parse((await env.NOTES.get(key.name))!))),
	);
	notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const nextCursor = page.list_complete ? undefined : page.cursor;
	return { notes, nextCursor };
}

function previewOf(text: string) {
	return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}
```

`list_notes`'s handler now calls `listNotesPage(cursor)`; `get_note`'s handler now calls
`getNote(id)`. The `structuredContent`/`content` shapes returned to the client are unchanged, so
no existing test is affected.

### 2. Register the `note://{id}` resource template

Added `ResourceTemplate` and `ResourceNotFoundError` to the existing `@modelcontextprotocol/server`
import. Inside `buildServer()`, after the four `registerTool` calls:

```ts
const noteResourceTemplate = new ResourceTemplate("note://{id}", {
	list: async () => {
		const { notes } = await listNotesPage();
		return {
			resources: notes.map((note) => ({
				uri: `note://${note.id}`,
				name: note.id,
				title: previewOf(note.text),
				mimeType: "text/plain",
			})),
		};
	},
});

server.registerResource(
	"note",
	noteResourceTemplate,
	{
		title: "Account note",
		description: "One saved account note's full text, addressed as note://<id>.",
		mimeType: "text/plain",
	},
	async (uri, variables) => {
		const id = variables.id as string; // "{id}" has no "*" explode, so always one string
		const note = await getNote(id);
		if (!note) {
			// resources/read has no isError content channel like tools do; this typed
			// JSON-RPC error (-32002, data: { uri }) is the protocol's own path for it.
			throw new ResourceNotFoundError(uri.href);
		}
		return {
			contents: [{ uri: uri.href, mimeType: "text/plain", text: `${note.text}\n\n(${NOTE_DATA_WARNING})` }],
		};
	},
);
```

Notes:
- `ListResourcesCallback` takes no cursor, so `resources/list` returns a single page (same
  `limit: 20` as `list_notes`); no pagination wiring for resources in this step.
- `crypto.randomUUID()` output (lowercase hex + hyphens) is in RFC 6570's unreserved set, so no
  percent-encoding/decoding of the id is needed anywhere.
- Confirmed against the installed `@modelcontextprotocol/server` types: `registerResource`'s
  `ResourceTemplate` overload, `ReadResourceTemplateCallback = (uri: URL, variables, ctx) => ...`,
  and the real exported `ResourceNotFoundError` class.

### 3. Fire the list-changed notification — and why `handler.notify`, not `server.sendResourceListChanged()`

Added `handler.notify.resourcesChanged()` on the success path of `create_note` (after the KV
`put`) and `delete_note` (after the KV `delete`, not on the "note not found" `isError` path):

```ts
await env.NOTES.put(`note:${note.id}`, JSON.stringify(note));
// Safe even though `handler` is declared later in this file: this callback only
// runs on a real request, by which time all module-level code — including
// `const handler = createMcpHandler(...)` — has already run.
handler.notify.resourcesChanged();
```

**Why not `server.sendResourceListChanged()`:** `buildServer()` constructs a brand-new `McpServer`
on *every single HTTP request* (that's what "stateless" means for `createMcpHandler`), with its
own `PerRequestHTTPServerTransport` whose entire lifetime is one HTTP exchange. A method on that
per-request `server` can only notify the one request it's already answering — it has no way to
reach a different, already-open `subscriptions/listen` stream in another connection. `handler`,
by contrast, is created once at module load and lives for the life of the Worker instance; its
`notify` facade is backed by a module-scoped event bus that every currently-open
`subscriptions/listen` stream is actually registered against. This is the mechanism the two-curl
demo below depends on — `sendResourceListChanged()` would not make that demo work.

No restructuring was needed to get `handler` into scope: `buildServer` is a function declaration,
so its body isn't evaluated until `createMcpHandler` invokes it per-request — long after
`const handler = createMcpHandler(buildServer, { route: "/mcp" })` has already run at module load.

### 4. Nothing else changed

The four tools keep their existing behavior and signatures; only `list_notes`/`get_note` were
refactored internally to share logic with the new resource template. No test needed changes — no
existing test depends on internals, tool count, or resource count.

## Explanation given to the user (not a code comment)

Why the notification only reaches clients with an open `subscriptions/listen` stream on the same
handler, and why that's fine for this step:
- `handler.notify` is backed by an in-memory, module-scoped event bus. It can only reach listeners
  registered in the same running Worker isolate at the moment the event fires — a client that never
  opened `subscriptions/listen` (most still just poll `resources/list`) was never registered.
- `wrangler dev` runs a single local isolate, so "same handler" is trivially true for local
  testing. This step teaches the mechanism; multi-isolate production fan-out would need a durable,
  shared bus (e.g. a Durable Object) — out of scope until a later step.

## Curl demo (against `npm run dev`, port 8787)

The modern (2026-07-28) `subscriptions/listen` method requires a per-request "envelope claim" to
be routed to the modern path rather than the legacy 2025-era fallback (which doesn't implement
`subscriptions/listen` at all) — a `_meta` object in `params` with both
`io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities`, plus
matching `MCP-Protocol-Version` and `Mcp-Method` HTTP headers (the server cross-checks header vs.
body and rejects a mismatch).

Terminal 1 — open and hold a listen stream:
```powershell
curl.exe --% -N -s http://localhost:8787/mcp -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: subscriptions/listen" -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"subscriptions/listen\",\"params\":{\"notifications\":{\"resourcesListChanged\":true},\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"2026-07-28\",\"io.modelcontextprotocol/clientCapabilities\":{}}}}"
```

Terminal 2 — while terminal 1 is open, create a note (this one stays on the legacy path, same as
the existing tests, and that's fine — `handler.notify` doesn't care which era served the request
that triggered it):
```powershell
curl.exe --% -s http://localhost:8787/mcp -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"create_note\",\"arguments\":{\"text\":\"Follow up with Ali on Monday.\"}}}"
```

Terminal 1 should print a `notifications/resources/list_changed` event right after terminal 2
returns.

## Verification

- `npm run typecheck` — clean.
- `npm test` — existing 9 tests pass unchanged.
- Manual: the two-terminal curl demo above; also `resources/list` and
  `resources/read` (`params: { uri: "note://<id>" }`) once a note exists.

No README.md edit, no commit/push — those stay with the learner per CLAUDE.md/AGENTS.md.
