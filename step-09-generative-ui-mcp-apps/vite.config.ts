// Vite is the build tool that bundles src/index.ts into something the
// Cloudflare Workers runtime can actually run. @cloudflare/vite-plugin
// teaches Vite the Workers-specific rules (what APIs exist, how bindings
// like AUTH_DB/HYPERDRIVE/SETTINGS_KV get wired in) — without this file,
// `cf dev` and `cf deploy` have no bundler configuration to build from.
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [cloudflare()],
});
