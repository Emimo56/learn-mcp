import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * Called once per request: no state from one call can leak into another,
 * because every request gets its own McpServer with its own tool registry.
 */
function buildServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

	server.registerTool(
		"greet",
		{
			title: "Greet",
			description: "Greet a person by name with a friendly message.",
			inputSchema: z.object({
				name: z.string().min(1).max(100).describe("The person's name to greet"),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome to Stockroom's MCP server.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get current time",
			description:
				"Return the current date and time, optionally in a given IANA timezone (e.g. 'Asia/Karachi'). Defaults to UTC.",
			inputSchema: z.object({
				timezone: z
					.string()
					.optional()
					.describe("An IANA timezone name, e.g. 'Asia/Karachi' or 'America/New_York'. Defaults to UTC."),
			}),
			outputSchema: z.object({ timezone: z.string(), time: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ timezone }) => {
			const tz = timezone ?? "UTC";
			let time: string;
			try {
				time = new Intl.DateTimeFormat("en-US", {
					timeZone: tz,
					dateStyle: "full",
					timeStyle: "long",
				}).format(new Date());
			} catch {
				return {
					isError: true,
					content: [{ type: "text", text: `"${tz}" is not a recognized IANA timezone name.` }],
				};
			}
			return {
				content: [{ type: "text", text: `It is currently ${time} (${tz}).` }],
				structuredContent: { timezone: tz, time },
			};
		},
	);

	return server;
}

const handler = createMcpHandler(buildServer, { route: "/mcp" });

export default {
	fetch: handler,
} satisfies ExportedHandler;
