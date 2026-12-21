import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-06",
		compatibilityDate: "2026-12-21",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			AUTH_DB: bindings.d1({
				//UUID Cloudflare assigned to step-06 D1 auth database when you ran cf d1 create
				id: "fa3278d2-28cc-4134-93d7-334e82352c5b",
			}),
			BETTER_AUTH_SECRET: bindings.secret(),
			CONNECTOR_DATABASE_URL: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				id: "aaccfb6be1964fff91c95a397d2e8fcf",
				// Local dev simulates Hyperdrive with a real connection, read from
				// CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in
				// .env.local (not .dev.vars — Cloudflare's own convention for this).
			}),
		},
	},
});
