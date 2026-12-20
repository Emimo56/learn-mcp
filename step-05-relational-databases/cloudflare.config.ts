import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-19",
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			AUTH_DB: bindings.d1({
				id: "bd852737-ff32-43d8-836b-68df0be4b1a7",
			}),
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
});
