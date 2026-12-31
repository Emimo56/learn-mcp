// Builds every widget under widgets/ as its own, fully independent Vite
// build — one `build()` call per widget, not one multi-entry build.
//
// Why: vite-plugin-singlefile inlines a bundle's JS/CSS straight into its
// HTML file (required, since the MCP Apps iframe sandbox can't fetch a
// separate script file at runtime). With a SINGLE multi-entry build,
// Vite/Rolldown shares common code (React, @modelcontextprotocol/ext-apps)
// between widgets into one chunk — and the plugin can only inline that
// shared chunk into one HTML file, not duplicate it into every file that
// needs it. The other widgets are left importing a file that doesn't exist
// inside the sandbox, so they render blank. Building each widget alone
// gives it nothing to share, so everything it needs ends up inlined.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(__dirname, "..");
const widgetsDir = resolve(root, "widgets");
const outRoot = resolve(root, "dist/widgets");

const widgetNames = readdirSync(widgetsDir, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)
	.filter((name) => existsSync(resolve(widgetsDir, name, "index.html")));

for (const name of widgetNames) {
	console.log(`Building widget: ${name}`);
	await build({
		root: resolve(widgetsDir, name),
		plugins: [react(), viteSingleFile()],
		build: {
			outDir: resolve(outRoot, name),
			emptyOutDir: true,
			rollupOptions: {
				input: resolve(widgetsDir, name, "index.html"),
			},
		},
		logLevel: "warn",
	});
}
