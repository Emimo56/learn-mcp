import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-07",
		compatibilityDate: "2026-12-23",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			AUTH_DB: bindings.d1({
				//UUID Cloudflare assigned to step-07 D1 auth database when you ran cf d1 create
				id: "dda61ab6-5bb1-462b-82bd-e8ee4fbf347c",
			}),
			BETTER_AUTH_SECRET: bindings.secret(),
			CONNECTOR_DATABASE_URL: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				//UUID Cloudflare assigned to the step-07 Hyperdrive config when you ran cf hyperdrive create
				id: "df097e811c824a438dbc1082ba23ecc3",
				// Local dev simulates Hyperdrive with a real connection, read from
				// CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in
				// .env.local (not .dev.vars — Cloudflare's own convention for this).
			}),
			HYPERDRIVE_ENTERPRISE_ACME: bindings.hyperdrive({
				// UUID Cloudflare assigned to the dedicated org-acme-enterprise
				// Hyperdrive config (prompt 4, task 5), pointed at the separate
				// step-07-enterprise-acme Neon branch.
				id: "d17132881dac4e029b123cccfb8325f1",
				// Local dev needs its own local-simulation env var, same convention
				// as HYPERDRIVE above: CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE_ACME
				// in .env.local.
			}),
			SETTINGS_KV: bindings.kv({
				// ID Cloudflare assigned to the learn-mcp-step-07-settings KV
				// namespace (prompt 5, task 3), caching get_company_settings
				// under tenantKey(ctx, "settings").
				id: "d637992a100642e0962aa96cecf5ce9c",
			}),
		},
	},
});
