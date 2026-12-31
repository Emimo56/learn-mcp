# Prompt 4 — Build the first widget: OrdersTable linked to `list_orders`

Goal: `list_orders` returns the same data as before, but Claude/ChatGPT render it as a real
table widget instead of (or alongside) plain text. The tool handler never changes what it
computes — only how it's registered, plus one new HTML resource.

## Task 1 — Understand the two-part pattern (no code)

Every widget-enabled tool is **two separate registrations**:
1. The **tool** (`registerAppTool` instead of `registerTool`) — same handler, same data, but
   with `_meta.ui.resourceUri` pointing at a `ui://` address.
2. The **resource** (`registerAppResource`) — serves the widget's HTML at that `ui://` address.

The host (Claude/ChatGPT) sees `_meta.ui.resourceUri` on the tool, fetches that resource once,
renders it in a sandboxed iframe, and then pipes the tool's result into the iframe. The tool
handler itself is untouched — it still returns `structuredContent`, which is exactly what the
widget will receive.

Read `src/index.ts` lines 534–643 (the current `list_orders` registration) before Task 5, so
the diff there is small and obvious.

## Task 2 — Build the OrdersTable widget's React source

New files: `widgets/orders-table/index.html`, `widgets/orders-table/main.tsx`.

The widget:
- Connects via `useApp` (same hook the `hello` smoke test used).
- Listens for the tool's result via `app.addEventListener("toolresult", ...)` (not the
  deprecated `app.ontoolresult =` setter the skill's older examples show).
- Reads `params.structuredContent.orders` — the exact shape `list_orders` already returns.
- Renders a plain HTML `<table>`: order ID, date, customer, total. No images, no extra
  libraries — keeps the payload small, per the skill's payload-budgeting guidance.

## Task 3 — Add the widget to the build

One line in `vite.widgets.config.ts`'s `rollupOptions.input`, so `build:widgets` also produces
`dist/widgets/orders-table/index.html`.

## Task 4 — Import the built widget into the Worker

One line in `src/widgets.ts`: a `?raw` import of `dist/widgets/orders-table/index.html`,
exported as `ordersTableWidgetHtml` (same build-time pattern as `helloWidgetHtml`).

## Task 5 — Wire the real tool to the real widget

In `src/index.ts`:
- Import `registerAppTool`, `registerAppResource`, `RESOURCE_MIME_TYPE` from
  `@modelcontextprotocol/ext-apps/server`, and `ordersTableWidgetHtml` from `./widgets`.
- Change `list_orders`'s registration from `server.registerTool` to `registerAppTool`, adding
  `_meta: { ui: { resourceUri: "ui://widgets/orders-table.html" } }`. The handler body and
  schemas do not change at all.
- Add one `registerAppResource` call that serves `ordersTableWidgetHtml` at that same
  `ui://widgets/orders-table.html` address, with `mimeType: RESOURCE_MIME_TYPE`.

## Task 6 — Build and verify

Same four commands as prompt 3's Task 6 (`build:widgets`, `typecheck`, `typecheck:widgets`,
`test`), run by you, in that order.

## Task 7 — Manual test (local, no deploy yet)

Run `cf dev` and exercise `list_orders` through the MCP Inspector, to confirm:
- The tool still returns the same plain-text + `structuredContent` it always did (a host that
  ignores `_meta.ui` sees no difference at all).
- The new resource `ui://widgets/orders-table.html` is listed and reads back real HTML.

A host-rendered check (Claude Desktop with the Worker tunnelled, or claude.ai as a custom
connector) comes later, with the deploy in prompt 7 — not required to finish this prompt.
