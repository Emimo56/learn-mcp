# Step 09 notes: Generative UI with MCP Apps

Live server: https://learn-mcp-step-09.emimo56.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home 8 · total 12


## What I built and how to run it

OrdersTable: shows the customer's orders as a table in chat.

SalesChart: shows sales totals as a bar chart by month, product, or customer, whichever the model asks for.

OrderForm: lets the signed-in user (someone at the tenant company) place an order on behalf of a customer/business, like Fatima Baqir. It calls app.callServerTool("create_order", ...) when submitted. I tested this in both Claude and ChatGPT and got back real order confirmations (orders #107 and #110) with the correct customer, total, and date — proof it actually wrote to the database, not a mock.
eg so I am user for some abc company that places order for customer / business like Fatima Baqir

npm run build:widgets -> It runs a separate Vite build for each folder in widgets/ that has an index.html, producing one self-contained HTML file per widget (JS and CSS inlined) in dist/widgets/, so they render inside the MCP Apps sandbox.


npm run typecheck — this one actually needs build:widgets to have run first, even though nothing automates it. src/widgets.ts imports the built HTML files directly from dist/widgets/...?raw — if that folder doesn't exist yet, typecheck would fail trying to resolve those imports.

npm run typecheck:widgets — this one's independent; it only checks the widget .tsx source files themselves, not the built output, so it can run anytime regardless of order.
It type-checks the widgets' .tsx files against browser types (document, window) using tsconfig.widgets.json, reporting errors without producing any output files.

npm test — same reasoning: your tests read the real built widget HTML, so it needs build:widgets to have run first too.

the practical order, when starting fresh: build:widgets → then typecheck / typecheck:widgets / test in any order → deploy (which re-runs build:widgets itself anyway).


## My decisions

Claude's first OrderForm code used app.callTool, which doesn't exist on the widget side. I ran typecheck:widgets and it caught the error; Claude found the correct method (app.callServerTool) in the SDK's type definitions, and I made the fix.


cf deploy --secrets-file .dev.vars uploaded every key in the file, not just the ones declared in cloudflare.config.ts — DATABASE_URL and DATABASE_URL_ORG_ACME_ENTERPRISE ended up live on the Worker, bypassing row-level security if anything had read them. I deleted both with cf workers secrets delete

The deployed Worker should only ever go through Hyperdrive, which connects using a scoped connector role (step06_connector) that has row-level security enforced on it — it can only see rows for whatever org_id gets set via set_config in that transaction. The raw DATABASE_URL is the owner's connection string — full admin rights, bypasses RLS entirely, no tenant scoping at all. That's exactly why it shouldn't be sitting on a live, internet-facing Worker: if anything ever read it, it could see or touch every company's data at once, not just one tenant's. Migration scripts use the owner string locally because they genuinely need unrestricted access to set up schema for every tenant; the deployed server never should

The list_orders tool hung in production — Cloudflare's runtime killed it after reporting "the Worker's code had hung." The cause: db.ts caches a Postgres connection pool across requests (the right pattern for Hyperdrive), but with no timeout set, so when a cached connection had silently died, trying to use it again just waited forever for a reply that would never come. I added connectionTimeoutMillis: 5000 to the Pool config — this limits how long getting a usable connection can take, not the whole query; once a connection actually succeeds, the query itself isn't bounded by this. It doesn't rescue the failed request itself, but it makes that failure fast and visible instead of an invisible hang, and the next separate request gets its own fresh attempt at a healthy connection. Confirmed fixed by watching live logs with cf observability tail and retrying.



## Reflection

- What I learned: how I can widget to a tool using skill

registerAppTool — same as server.registerTool, but it also attaches _meta.ui so the client knows this tool's result should open a widget.
_meta.ui.resourceUri — the address (ui://widgets/...) pointing to which widget resource to render for that tool's result.
app.callServerTool — lets the widget itself call back to your server (e.g. submitting the OrderForm), going through the exact same handler and auth checks as any normal tool call.

registerAppResource — the second half of the pair: registers the actual widget resource at that ui:// address, serving its built HTML (the bundled React code) so the client has something to load when it opens the widget.

So the full pattern is: registerAppTool (tool + where its widget lives) + registerAppResource (the widget itself, served at that same address).

What I learned: The two-part pattern for wiring a widget to a tool — registerAppTool + _meta.ui.resourceUri to say widget, and registerAppResource to serve html, and app.callServerTool to let a widget call back the server when submitting the order form.

- What was hard, and how I got past it: Some React syntax, understanding what the prompt is asking. 
- What I will learn next on my own: step 10


Practice:

