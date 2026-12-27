import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-08",
		compatibilityDate: "2026-12-26",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			AUTH_DB: bindings.d1({
				// UUID Cloudflare assigned to the learn-mcp-step-08-auth D1 database.
				id: "21986579-aae3-4c1d-b49f-4c1b4fc75dd5",
			}),
			BETTER_AUTH_SECRET: bindings.secret(),
			CONNECTOR_DATABASE_URL: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				// ID Cloudflare assigned to the learn-mcp-step-08-hyperdrive config,
				// pointed at the step-08 Neon branch.
				id: "e9963aa5936d4bd2989a3cdcf4648f37",
				// Local dev simulates Hyperdrive with a real connection, read from
				// CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in
				// .env.local (not .dev.vars — Cloudflare's own convention for this).
			}),
			HYPERDRIVE_ENTERPRISE_ACME: bindings.hyperdrive({
				// ID Cloudflare assigned to the learn-mcp-step-08-hyperdrive-enterprise-acme
				// config, pointed at the step-08-enterprise-acme Neon branch.
				id: "76acd29a86c647a28e476bceedc9b732",
				// Local dev needs its own local-simulation env var, same convention
				// as HYPERDRIVE above: CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE_ACME
				// in .env.local.
			}),
			SETTINGS_KV: bindings.kv({
				// ID Cloudflare assigned to the learn-mcp-step-08-settings KV
				// namespace, caching get_company_settings under tenantKey(ctx, "settings").
				id: "f25f0ef5a1494633abbf3896e6244f8e",
			}),
		},
	},
});
