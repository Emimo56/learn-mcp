import { describe, expect, it } from "vitest";
import { SELF } from "cloudflare:test";

/**
 * tools/call responses come back as an SSE event ("event: message\ndata: {...}"),
 * so pull the JSON-RPC payload out of the first `data:` line.
 */
async function callTool(name: string, args: Record<string, unknown>) {
	const response = await SELF.fetch("http://example.com/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name, arguments: args },
		}),
	});
	const text = await response.text();
	const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
	if (!dataLine) throw new Error(`No JSON-RPC data in response: ${text}`);
	return JSON.parse(dataLine.slice("data: ".length)).result;
}

describe("statelessness", () => {
	it("keeps each of 20 concurrent greet calls' own name", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `Learner-${i}`);

		const results = await Promise.all(names.map((name) => callTool("greet", { name })));

		results.forEach((result, i) => {
			expect(result.structuredContent.greeting).toContain(names[i]);
		});
	});
});
