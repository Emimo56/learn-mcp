import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
	// A Neon branch on the free tier suspends when idle and has to wake up on
	// the first connection — this can take several seconds, especially on a
	// cold CI run where nothing has "warmed" it recently. The default 5s
	// Vitest timeout isn't enough for that first connection.
	test: {
		testTimeout: 20_000,
	},
	plugins: [
		cloudflareTest({
			config: true,
			remoteBindings: false,
		}),
	],
});
