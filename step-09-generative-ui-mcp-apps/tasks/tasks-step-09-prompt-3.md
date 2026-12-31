# Prompt 3 — Set up the React widget build

Source prompt (from the step 9 README):

> Set up a React widget build that outputs self-contained bundles the server can serve as ui:// resources. Add a script that builds the widgets before deploying.

**Workflow note:** every task below is something *you* type and run yourself. Claude explains the purpose and gives you the exact command/file content; you do the typing and running, then report back what happened.

This prompt builds the *pipeline* only — one smoke-test widget to prove it works end to end. The real OrdersTable/SalesChart/OrderForm widgets are prompts 4–5.

## Task 1 — Install the right dependencies

**Purpose:** `@modelcontextprotocol/ext-apps` (the standard MCP Apps SDK) declares a peer dependency on `@modelcontextprotocol/server ^2.0.0` — we already have `2.4.0`, so it's compatible with our v2 server, no adapter needed (this answers the question flagged in prompt 2's plan). We also need React (widgets are React components) and two dev-only build tools: `@vitejs/plugin-react` (JSX support) and `vite-plugin-singlefile` (inlines a build's JS/CSS into one HTML file — required, since the widget sandbox blocks loading a separate script file at runtime).

**Command to run yourself**, inside `step-09-generative-ui-mcp-apps/`:

```powershell
npm install @modelcontextprotocol/ext-apps@2.2.0 react@^19 react-dom@^19
npm install -D @types/react@^19 @types/react-dom@^19 @vitejs/plugin-react@^5 vite-plugin-singlefile@^2.3.4
```

## Task 2 — A minimal smoke-test widget

**Purpose:** prove the whole pipeline (React → Vite → one inlined HTML file → imported as a string into the Worker) on something trivial before building the three real widgets.

**Create** `widgets/hello/index.html`:

```html
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
```

**Create** `widgets/hello/main.tsx`:

```tsx
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";

// Smoke test only — proves the build pipeline before prompt 4 builds the
// real OrdersTable/SalesChart/OrderForm widgets.
function HelloWidget() {
	const { isConnected, error } = useApp({
		appInfo: { name: "HelloWidget", version: "0.1.0" },
		capabilities: {},
	});

	if (error) return <div>Error: {error.message}</div>;
	return <div>Hello from a widget — connected to host: {String(isConnected)}</div>;
}

createRoot(document.getElementById("root")!).render(<HelloWidget />);
```

We use `@modelcontextprotocol/ext-apps/react` (the plain import, not the pre-bundled `-with-deps` variant the skill shows for script-tag setups) because Vite is a real bundler and resolves it normally — no manual bundle-inlining trick needed.

## Task 3 — A separate Vite config and tsconfig for widgets

**Purpose:** the Worker already has its own `vite.config.ts` (Cloudflare-specific) and `tsconfig.json` (no DOM lib, since Workers aren't a browser). Widgets need a plain-browser React build with a DOM lib — keeping these separate avoids the two builds' settings conflicting.

**Create** `tsconfig.widgets.json`:

```json
{
  "compilerOptions": {
    "target": "es2022",
    "lib": ["es2022", "dom", "dom.iterable"],
    "module": "es2022",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "isolatedModules": true,
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["vite/client"]
  },
  "include": ["widgets/**/*.tsx"]
}
```

**Create** `vite.widgets.config.ts`:

```typescript
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
	// Vite outputs each HTML entry at a path mirroring its location relative
	// to `root`. Rooting at widgets/ (instead of the project root) keeps each
	// widget's output at a predictable dist/widgets/<name>/index.html.
	root: resolve(__dirname, "widgets"),
	plugins: [
		react(),
		// Inlines every built widget's JS and CSS straight into its HTML file.
		// Required: the MCP Apps iframe sandbox blocks fetching a separate
		// script file at runtime, so each widget ships as one HTML document.
		viteSingleFile(),
	],
	build: {
		outDir: resolve(__dirname, "dist/widgets"),
		emptyOutDir: true,
		// Each widget gets its own HTML entry point; add a line here for every
		// new widget folder under widgets/.
		rollupOptions: {
			input: {
				hello: resolve(__dirname, "widgets/hello/index.html"),
			},
		},
	},
});
```

## Task 4 — Add the build scripts to `package.json`

**Purpose:** AGENTS.md requires a `build:widgets` script from step 9 on, and the prompt asks for widgets to build *before every deploy*, so a stale/missing widget never ships silently.

**Add these lines** inside the `"scripts"` object of `package.json` (right after `"test"`, before `"deploy"`):

```json
    "build:widgets": "vite build --config vite.widgets.config.ts",
    "predeploy": "npm run build:widgets",
    "typecheck:widgets": "tsc -p tsconfig.widgets.json",
```

(`predeploy` is an npm convention — it runs automatically right before `npm run deploy`, no extra wiring needed.)

## Task 5 — Import the built HTML into the server as a string

**Purpose:** this makes the build-time-vs-request-time idea from prompt 2 concrete. Once Vite builds `dist/widgets/hello/index.html`, the Worker's own code needs that file's contents as a plain string — Cloudflare Workers can't read a file off disk at request time.

**Create** `src/widgets.ts`:

```typescript
// Each import here pulls an already-built widget's HTML in as a plain string
// *while the Worker itself is being bundled* (build time) — the Worker never
// opens a file at request time, which Cloudflare Workers can't do anyway.
// Run `npm run build:widgets` before `cf dev`/`cf deploy` so these files
// exist (the "predeploy" script does this automatically before a deploy;
// for local dev, run it by hand first).
import helloWidgetHtml from "../dist/widgets/hello/index.html?raw";

export { helloWidgetHtml };
```

## Task 6 — Build and verify, yourself

**Purpose:** confirm the pipeline actually works before building three real widgets on top of it.

**Run these yourself**, and tell me what you see:

```powershell
npm run build:widgets
npm run typecheck
npm run typecheck:widgets
npm test
```

Check: did `dist/widgets/hello/index.html` get created? Open it in a text editor — does it have a `<script type="module">...</script>` with real inlined JS in it (not a `<script src="...">` pointing at a separate file)? Do all four commands above succeed?
