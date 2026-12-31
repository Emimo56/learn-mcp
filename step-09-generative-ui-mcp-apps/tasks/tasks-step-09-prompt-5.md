# Prompt 5 — Add more widgets: SalesChart + OrderForm

Goal: two more widgets, and one of them is a new *kind* of widget. `SalesChart` is
read-only, exactly like `OrdersTable` in prompt 4 — a tool returns data, the widget
renders it. `OrderForm` is different: it **calls a tool itself**, from inside the
iframe, when the user submits a form — the first widget in this step that talks back
to the host instead of only listening.

## Task 1 — Understand what's new (no code)

Two patterns, not one:

- **SalesChart → `get_sales_summary`**: same two-part pattern as `OrdersTable`
  (`registerAppTool` + `registerAppResource`), same `toolresult` event listener. The
  only real design question is how to draw a chart without pulling in a charting
  library (keeps the payload small, per the skill's payload-budgeting guidance) —
  plain HTML/CSS bars sized by percentage, no `<canvas>`, no npm chart package.
- **OrderForm → `create_order`**: still registered as `registerAppTool` +
  `registerAppResource`, same as before. But the widget's own code calls
  `app.callTool({ name: "create_order", arguments: {...} })` when the user submits
  the form — the host (Claude/ChatGPT) runs the real tool, under the real signed-in
  user's identity, and the result comes back to the widget as a normal promise. The
  widget never gets its own database access or its own identity — it can only ask
  the host to run a tool the server already exposed, with input the form collected.

Read `src/index.ts` lines 657–696 (`get_sales_summary`) and 697 onward (`create_order`)
before Task 6, so you know the exact input/output shapes each widget has to match.

## Task 2 — Build the SalesChart widget's React source

New files: `widgets/sales-chart/index.html`, `widgets/sales-chart/main.tsx`.

The widget:
- Connects via `useApp`, listens for `toolresult` (same as `OrdersTable`).
- Reads `params.structuredContent.summary` — an array of `{ label, total }`.
- Renders each row as a horizontal bar: a label, and a `<div>` whose width is a
  percentage of the largest `total` in the list. No chart library, no SVG — plain
  HTML and inline/CSS widths.

## Task 3 — Build the OrderForm widget's React source

New files: `widgets/order-form/index.html`, `widgets/order-form/main.tsx`.

The widget:
- Connects via `useApp`, but this one needs the `app` object itself (not just
  `error`), because it has to call `app.callTool(...)`.
- Keeps its own local React state for the form fields: a customer ID, and one
  product ID + quantity (one line item is enough to learn the pattern — the real
  `create_order` tool already supports more, you aren't limited by this widget).
- On submit, calls `await app.callTool({ name: "create_order", arguments: { customerId, items: [{ productId, quantity }] } })`.
- Shows a loading state while the call is in flight, then either the returned
  `orderId`/`total` on success, or a plain error message on failure (the tool's own
  `isError` result, not a thrown exception — same error shape the server already
  returns to a model).

## Task 4 — Nothing to add to the build config

Your `build:widgets` script auto-discovers every folder under `widgets/` with an
`index.html` (see `scripts/build-widgets.ts`) — unlike prompt 4's original plan,
there's no `vite.widgets.config.ts` entry list to edit. Creating the two folders in
Task 2/3 is enough for `npm run build:widgets` to pick them up.

## Task 5 — Import both built widgets into the Worker

Two more lines in `src/widgets.ts`: `?raw` imports of
`dist/widgets/sales-chart/index.html` and `dist/widgets/order-form/index.html`,
exported as `salesChartWidgetHtml` and `orderFormWidgetHtml` (same pattern as
`ordersTableWidgetHtml`).

## Task 6 — Wire `get_sales_summary` to SalesChart

In `src/index.ts`:
- Change `get_sales_summary`'s registration from `server.registerTool` to
  `registerAppTool`, adding `_meta: { ui: { resourceUri: "ui://widgets/sales-chart.html" } }`.
  Handler and schemas unchanged.
- Add a `registerAppResource` call serving `salesChartWidgetHtml` at
  `ui://widgets/sales-chart.html`.

## Task 7 — Wire `create_order` to OrderForm

Same shape, for `create_order`:
- `server.registerTool` → `registerAppTool`, `_meta.ui.resourceUri` pointing at
  `ui://widgets/order-form.html`.
- A `registerAppResource` call serving `orderFormWidgetHtml` at that address.

## Task 8 — Build and verify

Same four commands as prompt 4's Task 6, run by you, in order: `build:widgets`,
`typecheck`, `typecheck:widgets`, `test`.

Add two small tests to `test/index.test.ts` first (same shape as prompt 4's
`describe("widgets (Prompt 4)", ...)` block, but for the two new `ui://` addresses) —
list resources and confirm `ui://widgets/sales-chart.html` and
`ui://widgets/order-form.html` are both present and serve real HTML.

## Task 9 — Manual test (deferred, same as prompt 4)

Not required to finish this prompt (per the step README, a host-rendered/Inspector
check comes with the deploy in prompt 7) — noting it for later: `get_sales_summary`
should render the bar chart, and submitting the OrderForm should create a real order
and show its `orderId`/`total` back in the widget.
