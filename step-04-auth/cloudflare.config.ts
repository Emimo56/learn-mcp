import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-12",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			NOTES: bindings.kv({
				id: "13336df0b04f402a83cd67777ae6b53c",
			}),
			AUTH_DB: bindings.d1({
				id: "96ee67d2-de2e-406d-979d-c8594d67c57e",
			}),
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
});
