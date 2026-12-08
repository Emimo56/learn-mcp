import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

/**
 * BAD EXAMPLE — for comparison only. Never registered on the real server
 * (see index.ts, which uses list_notes/get_note/create_note/delete_note
 * instead). See COMPARISON.md for a line-by-line explanation of what's
 * wrong here and why the good version gets called correctly more often.
 */
export function registerBadNotesTool(server: McpServer) {
	server.registerTool(
		"manage_notes",
		{
			inputSchema: z.object({
				action: z.string(),
				data: z.any(),
			}),
		},
		async ({ action, data }) => {
			if (action === "list") {
				const page = await env.NOTES.list({ prefix: "note:" });
				const notes = await Promise.all(
					page.keys.map(async (key) => JSON.parse((await env.NOTES.get(key.name))!)),
				);
				return { content: [{ type: "text", text: JSON.stringify(notes) }] };
			}
			if (action === "get") {
				const raw = await env.NOTES.get(`note:${data.id}`);
				return { content: [{ type: "text", text: raw! }] };
			}
			if (action === "create") {
				const note = { id: crypto.randomUUID(), text: data.text, createdAt: new Date().toISOString() };
				await env.NOTES.put(`note:${note.id}`, JSON.stringify(note));
				return { content: [{ type: "text", text: JSON.stringify(note) }] };
			}
			if (action === "delete") {
				await env.NOTES.delete(`note:${data.id}`);
				return { content: [{ type: "text", text: "done" }] };
			}
			return { content: [{ type: "text", text: "unknown action" }] };
		},
	);
}
