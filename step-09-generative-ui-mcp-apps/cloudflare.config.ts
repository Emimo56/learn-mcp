import { bindings, defineConfig } from "cf/config";

// Function form instead of a plain object — Vitest passes mode: "test",
// so this one config can give tests a different EMBEDDER value than cf dev/deploy.
export default defineConfig(({ mode }) => {
  const isTest = mode === "test";
   return  {	
	worker: {
		name: "learn-mcp-step-09",
		compatibilityDate: "2026-12-29",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			AUTH_DB: bindings.d1({
				// UUID Cloudflare assigned to the learn-mcp-step-09-auth D1 database.
				id: "51f00ab7-5f39-4834-8d29-c497fde6961a",
			}),
			// for cf dev to reach the real model.
			AI: bindings.ai({ dev: { remote: true } }),
			BETTER_AUTH_SECRET: bindings.secret(),
			CONNECTOR_DATABASE_URL: bindings.secret(),
					// "test" only under Vitest; embed() checks this to skip the real AI call.
			EMBEDDER: bindings.text(isTest ? "test" : "live"),
			HYPERDRIVE: bindings.hyperdrive({
				// ID Cloudflare assigned to the learn-mcp-step-09-hyperdrive config,
				// pointed at the step-09 Neon branch (branched from step-08's).
				//Local (cf dev/tests): env.HYPERDRIVE.connectionString
				// is a real connection string Cloudflare builds from the Hyperdrive local-dev simulation —
				// read from CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in .env.local, pointing straight
				//  at your real Neon branch over the network.

               //Remote (deployed): same property name, env.HYPERDRIVE.connectionString, but there it's a connection
			   //  string to Cloudflare's actual Hyperdrive proxy (pooled, cached), which then forwards to Neon —
			   //  your code never needs to know which case it's in.
				id: "d02f42d942554cea9be8fb86a74a2e56",
				// Local dev simulates Hyperdrive with a real connection, read from
				// CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in
				// .env.local (not .dev.vars — Cloudflare's own convention for this).
			}),
			HYPERDRIVE_ENTERPRISE_ACME: bindings.hyperdrive({
				// ID Cloudflare assigned to the learn-mcp-step-09-hyperdrive-enterprise-acme
				// config, pointed at the step-09-enterprise-acme Neon branch (branched from step-08's).
				id: "304d31b2f2e248719d65cd161e9aef52",
				// Local dev needs its own local-simulation env var, same convention
				// as HYPERDRIVE above: CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE_ACME
				// in .env.local.
			}),
			SETTINGS_KV: bindings.kv({
				// ID Cloudflare assigned to the learn-mcp-step-09-settings KV
				// namespace, caching get_company_settings under tenantKey(ctx, "settings").
				id: "86811e5b9cc64a4584f556af54aeeef1",
			}),
		},
	},
   };
});
