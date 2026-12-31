# Prompt 3 — questions asked, logged verbatim

## Q: explain their purpose in one line @vitejs/plugin-react (JSX support) and vite-plugin-singlefile

A:
- `@vitejs/plugin-react`: lets Vite understand JSX/`.tsx` files and compile React components.
- `vite-plugin-singlefile`: inlines a build's JS and CSS straight into its HTML file, so the widget ships as one self-contained document instead of HTML plus separate script files.

## Q: explain each line (pasted `widgets/hello/main.tsx`)

A:
- `import { createRoot } from "react-dom/client";` — React's modern API for mounting a component tree onto a real DOM node.
- `import { useApp } from "@modelcontextprotocol/ext-apps/react";` — the hook that connects the widget to its host (Claude/ChatGPT) over the iframe's messaging channel.
- `function HelloWidget() {` — defines a React component: a function that returns what should appear on screen.
- `const { isConnected, error } = useApp({...})` — calls the hook; creates an `App` instance and starts connecting. Returns live state (connection success, any error); React re-renders automatically when these change.
- `appInfo: { name: "HelloWidget", version: "0.1.0" }` — identifies this widget to the host, same idea as the MCP server's own name/version.
- `capabilities: {}` — declares which optional MCP Apps features this widget uses; empty means just the basics.
- `if (error) return <div>Error: {error.message}</div>;` — show the error instead of a broken blank screen if connecting failed.
- `return <div>Hello... {String(isConnected)}</div>;` — the actual UI; `String(isConnected)` turns the boolean into visible text.
- `createRoot(document.getElementById("root")!).render(<HelloWidget />);` — finds `<div id="root">` from `index.html` and renders `<HelloWidget />` into it. The `!` is TypeScript's non-null assertion ("trust me, this exists"), since `getElementById`'s type is `Element | null`.

## Q: `const { isConnected, error }` destructuring ?

A: JavaScript object destructuring. `useApp({...})` returns one object (`{ app, isConnected, error }`). Instead of `const result = useApp(...); const isConnected = result.isConnected;` etc., destructuring pulls named properties straight out in one line — the names in `{ }` must match the object's actual property names. `app` is skipped here since this smoke test doesn't need it.

## Q: what is vite

A: Vite is a build tool/bundler for web projects. Two main jobs:
1. Dev server — serves source files instantly while developing, no slow rebuild step (used here for `cf dev` via the Cloudflare plugin).
2. Build — bundles source (TypeScript, JSX, CSS, etc.) into optimized plain JS/HTML/CSS, resolving imports, minifying, applying plugins (`@vitejs/plugin-react`, `vite-plugin-singlefile`).

Used twice in this step: once for the Worker itself (`@cloudflare/vite-plugin`), once separately for the widgets (`vite.widgets.config.ts`) — two different kinds of builds.
