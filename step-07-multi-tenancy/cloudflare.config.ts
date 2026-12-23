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
		},
	},
});
