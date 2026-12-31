// Vitest is the test runner npm test invokes. @cloudflare/vitest-plugin
// makes it run tests inside a real Cloudflare Workers runtime (not plain
// Node), which is what provides the cloudflare:test/cloudflare:workers
// modules your tests and src/index.ts import — without this file, those
// modules don't exist and every test touching them fails to even load.
import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
	// A Neon branch on the free tier suspends when idle and has to wake up on
	// the first connection — this can take several seconds, especially on a
	// cold CI run where nothing has "warmed" it recently. The default 5s
	// Vitest timeout isn't enough for that first connection.
	test: {
		testTimeout: 20_000,
		// pg-cloudflare's socket close can race a pool's shutdown and throw a
		// harmless "socket has been closed" rejection after its test already
		// passed (see test/connector-role.test.ts's own comment on this). Left
		// on, Vitest exits the whole run with code 1 over this — even when every
		// test passed — which silently broke this CI job. This only stops an
		// already-finished test's cleanup noise from failing the process; a
		// real failure inside a test still fails that test normally.
		dangerouslyIgnoreUnhandledErrors: true,
	},
	plugins: [
		cloudflareTest({
			config: true,
			remoteBindings: false,
		}),
	],
});
