# Prompt 2 — Plan the MCP Apps widgets (plan mode, no code)

Source prompt (from the step 9 README):

> Use the build-mcp-app skill. Plan how to add MCP Apps widgets to this server using React and the standard @modelcontextprotocol/ext-apps APIs only, with nothing Claude-specific or ChatGPT-specific, so it works in both. Propose the build setup for bundling widgets.

This prompt is planning only — no files change yet. It sets up prompts 3–5 (build setup, first widget, remaining widgets).

## Task 1 — Decide which tools get a widget, and why

**Purpose:** per the `build-mcp-app` skill, a widget is only worth it when text can't do the job (structured data to scan/compare, a form Claude can't reliably fill, a visual chart). Pick deliberately, don't add UI for its own sake.

**What to do:** confirm against the step's "What you will build": three widgets —
- **OrdersTable** → `list_orders` (many rows to scan/compare — a widget win per the skill's table)
- **SalesChart** → `get_sales_summary` (visual/spatial data — a widget win)
- **OrderForm** → `create_order` (structured input Claude can't reliably infer alone — a widget win)

All three pass the skill's "when a widget beats plain text" test. No tool gets a widget it doesn't need.

**Manual instructions:** none — just confirm this matches what you want to build.

## Task 2 — Plan how a tool attaches to its widget

**Purpose:** the skill's core pattern needs two *separate* registrations per widget: the tool (returns plain data) and the resource (serves the HTML). Understanding this now avoids confusion when we write the code in prompt 4.

**The pattern (from the skill):**
- The tool's `_meta.ui.resourceUri` points at a `ui://` resource. The tool handler itself still returns plain JSON/text — never the HTML.
- A separate resource registration serves the actual HTML for that `ui://` URI, with MIME type `text/html;profile=mcp-app` (the constant `RESOURCE_MIME_TYPE`).
- The host (Claude or ChatGPT) sees the `_meta.ui` pointer, fetches the resource, renders it in a sandboxed iframe, and feeds the tool's JSON result into the widget via `ontoolresult`.

**One real wrinkle to flag to the learner before prompt 4:** the skill's own code examples import from `@modelcontextprotocol/sdk/server/mcp.js` (SDK v1), but this bootcamp's `src/index.ts` uses `@modelcontextprotocol/server` (v2, via `agents/mcp/server`'s `createMcpHandler`) — AGENTS.md says follow the step, not the skill, when they disagree. We'll confirm in prompt 3 whether `registerAppTool`/`registerAppResource` from `@modelcontextprotocol/ext-apps/server` accept our v2 `McpServer` instance as-is, or need a small adapter.

**Manual instructions:** none yet.

## Task 3 — Plan the React + bundling setup

**Purpose:** widgets are React components, but they must ship to the browser as **one self-contained HTML file per widget**, with the `ext-apps` runtime bundle inlined (the iframe's CSP blocks fetching it from a CDN at runtime — see the skill's `iframe-sandbox` reference).

**The plan:**
- Each widget (`OrdersTable`, `SalesChart`, `OrderForm`) is a small React component, built independently into its own JS bundle with Vite (already our bundler for `cf dev`/`cf deploy`).
- A `widgets/` folder holds each widget's React source; a `npm run build:widgets` script (per AGENTS.md's required step-9 script) runs Vite in **library mode** per widget, producing one `dist/widgets/<name>.html` with React + the widget code + the `ext-apps` bundle all inlined — no external `<script src>`.
- The server reads these built HTML files **at build/deploy time**, not at request time — Cloudflare Workers can't do Node's `fs.readFileSync` against arbitrary paths at runtime like the skill's Express example does. We'll import each built HTML file as a raw string (Vite's `?raw` import, or a small generated TS module) so it's bundled straight into the Worker.
- `registerAppResource` then just returns that imported string as the resource's `text`.

**Manual instructions:** none yet — this is the plan prompt 3 will actually execute.

## Task 4 — Plan payload size, theming, tenant safety

**Purpose:** three things the skill and AGENTS.md both call out, worth deciding now so prompt 4/5 don't have to backtrack.

- **Payload budgeting:** `list_orders`/`get_sales_summary` already paginate (from earlier steps) — the widget gets the same already-small JSON, not a bigger dump. No new size risk.
- **Theming:** widgets call `app.getHostContext()?.theme` after `connect()` and `app.onhostcontextchanged` for live updates, with CSS custom properties and a `:root.dark {}` override — matches AGENTS.md's "respect host theming."
- **Tenant safety:** every widget-driven tool (`list_orders`, `get_sales_summary`, `create_order`) already re-checks the caller's company via the existing tenant module — a widget never gets special access. `create_order` called from `OrderForm` goes through `app.callServerTool`, hitting the exact same tool and the exact same tenant check as a typed request would.

**Manual instructions:** none.

## Task 5 — Present the plan, get the learner's go-ahead

**Purpose:** AGENTS.md's teaching rule — ask what the learner would choose before building, then compare.

**What to do:** ask the learner how they'd expect the server to serve widget HTML inside a Workers runtime with no filesystem access at request time, before showing the planned answer (build-time import, not runtime file read). Then confirm the overall plan (tasks 1–4 above) before moving to prompt 3.
