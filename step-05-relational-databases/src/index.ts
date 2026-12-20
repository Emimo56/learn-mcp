import { createMcpHandler } from "agents/mcp/server";
import { McpServer} from "@modelcontextprotocol/server";
import type { AuthInfo, McpRequestContext } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createAuth } from "./auth";
import { consentPage, signInPage } from "./pages";

/** The signed-in caller's identity, as Prompt 5's /mcp route verified it. */
interface Identity {
	userId: string;
	tenant: string;
	role: string;
}

function readIdentity(ctx: McpRequestContext): Identity {
	const extra = ctx.authInfo?.extra;
	const userId = typeof extra?.userId === "string" ? extra.userId : undefined;
	const tenant = typeof extra?.tenant === "string" ? extra.tenant : undefined;
	const role = typeof extra?.role === "string" ? extra.role : undefined;
	if (!userId || !tenant || !role) {
		// Can't happen through our own /mcp route (it only calls handler.fetch
		// after setting all three) — this only fires if buildServer is ever
		// reached another way, so failing loudly here is the honest response.
		throw new Error("buildServer was called without a verified identity.");
	}
	return { userId, tenant, role };
}


/** Exported only so tests can connect an in-memory client straight to a server built for a chosen identity, with no HTTP or OAuth involved (test/index.test.ts). */
export function buildServer(ctx: McpRequestContext): McpServer {
	const identity = readIdentity(ctx);
	const server = new McpServer({ name: "learn-mcp-step-05", version: "0.1.0" });
	
	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List every member of your company and their role (admin or member). Admins only — " +
				"a member calling this gets a clear error, not a partial or empty list.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				members: z.array(z.object({ id: z.string(), name: z.string(), email: z.string(), role: z.string() })),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async () => {
			// Not a token-claim check: identity.role came from the live `member`
			// recheck in Prompt 5's /mcp route, so a demotion since sign-in is
			// already reflected here, exactly like the Rashid scenario.
			// Better Auth's organization plugin names the company's creator
			// "owner", not "admin" — "admin" only appears once an owner
			// promotes someone else — so both roles count as management here.
			if (identity.role !== "admin" && identity.role !== "owner") {
				return {
					isError: true,
					content: [{ type: "text", text: "Only an admin can list company members." }],
				};
			}
			const { results } = await env.AUTH_DB.prepare(
				"SELECT user.id as id, user.name as name, user.email as email, member.role as role " +
					"FROM member JOIN user ON user.id = member.userId WHERE member.organizationId = ?",
			)
				.bind(identity.tenant)
				.all<{ id: string; name: string; email: string; role: string }>();
			return {
				content: [{
					type: "text",
					text: `${results.length} member(s):\n${results.map((m) => `- ${m.name} (${m.email}): ${m.role}`).join("\n")}`,
				}],
				structuredContent: { members: results },
			};
		},
	);


	return server;
}

const handler = createMcpHandler(buildServer, { route: "/mcp" });

export default {
	async fetch(request, workerEnv, ctx) {
		const url = new URL(request.url);

		// Our own loginPage/consentPage (src/auth.ts), served as plain pages.
		if (url.pathname === "/sign-in") return signInPage();
		if (url.pathname === "/consent") return consentPage();

		// Better Auth serves its own sign-in/sign-up/session endpoints under
		// /api/auth, and its OAuth discovery documents under /.well-known —
		// both need to reach the real auth.handler, not the MCP handler below.


		//. Re-enabling, Claude's next tool call goes straight back to line 348 using its already-stored access token — if that token's still valid, requireMcpAuth verifies it fine (no new sign-in needed), and line 369's live DB check still re-confirms current role. Only if the token had expired/been revoked would Claude be sent back through sign-in (hitting line 343) to get a fresh one
		if (url.pathname.startsWith("/api/auth") || url.pathname.startsWith("/.well-known")) {
			const auth = createAuth(workerEnv, request);
			return auth.handler(request);
		}



		//every tool call: a tool call is a POST to /mcp, so it always hits line 348, 
		// never 343. Line 343 (/api/auth, /.well-known) only fires during sign-in/token-issuance/discovery — not tool calls.
		if (url.pathname === "/mcp") {
			
			const auth = createAuth(workerEnv, request);
			// requireMcpAuth checks the token's signature, issuer, audience and
			// expiry itself, and sends back the correct 401 (with the discovery
			// info a client needs to go sign in) or a 403 on a bad scope — we
			// never hand-roll that part (lesson 18.6). `resource` must match the
			// mcp() plugin's own resource in auth.ts, or the 401's discovery URL
			// points at the wrong document.
			const resource = new URL("/mcp", request.url).toString();
			return requireMcpAuth(auth, async (verifiedRequest, claims) => {
				const userId = typeof claims.sub === "string" ? claims.sub : undefined;
				const tenant = typeof claims.tenant === "string" ? claims.tenant : undefined;
				if (!userId || !tenant) {
					return new Response("Token is missing a user or a company.", { status: 403 });
				}

				// The live recheck (lesson 18.10): the token says which company and
				// user it was issued for, but never the user's CURRENT role — a
				// still-valid token can't be trusted for that (the Rashid scenario).
				// Querying `member` fresh, on every call, is what actually catches
				// a demotion or removal that happened after the token was issued.
				const membership = await workerEnv.AUTH_DB.prepare(
					"SELECT role FROM member WHERE organizationId = ? AND userId = ?",
				)
					.bind(tenant, userId)
					.first<{ role: string }>();
				if (!membership) {
					return new Response("You are no longer a member of this company.", { status: 403 });
				}

				const authInfo: AuthInfo = {
					token: typeof claims.jti === "string" ? claims.jti : "",
					clientId: typeof claims.aud === "string" ? claims.aud : "",
					scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
					extra: { userId, tenant, role: membership.role },
				};
				return handler.fetch(verifiedRequest, { authInfo });
			}, { resource })(request);
		}

		return new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
