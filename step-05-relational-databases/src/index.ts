import { createMcpHandler } from "agents/mcp/server";
import { McpServer} from "@modelcontextprotocol/server";
import type { AuthInfo, McpRequestContext } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createAuth } from "./auth";
import { consentPage, signInPage } from "./pages";
import { getPool } from "./db";

/** The signed-in caller's identity, as Prompt 5's /mcp route verified it. */
interface Identity {
	userId: string;
	tenant: string;
	role: string;
}
const SCHEMA_DESCRIPTION = {
	customers: {
		columns: ["org_id", "customer_id", "name", "email", "city"],
		primaryKey: ["org_id", "customer_id"],
		foreignKeys: [] as { columns: string[]; references: string }[],
	},
	categories: {
		columns: ["org_id", "category_id", "name"],
		primaryKey: ["org_id", "category_id"],
		foreignKeys: [] as { columns: string[]; references: string }[],
	},
	products: {
		columns: ["org_id", "product_id", "category_id", "name", "price"],
		primaryKey: ["org_id", "product_id"],
		foreignKeys: [{ columns: ["org_id", "category_id"], references: "categories" }],
	},
	orders: {
		columns: ["org_id", "order_id", "customer_id", "order_date"],
		primaryKey: ["org_id", "order_id"],
		foreignKeys: [{ columns: ["org_id", "customer_id"], references: "customers" }],
	},
	order_items: {
		columns: ["org_id", "order_id", "product_id", "quantity", "unit_price"],
		primaryKey: ["org_id", "order_id", "product_id"],
		foreignKeys: [
			{ columns: ["org_id", "order_id"], references: "orders" },
			{ columns: ["org_id", "product_id"], references: "products" },
		],
	},
} as const;

const BUSINESS_QUESTIONS = {
	monthly_revenue: {
		description: "Total revenue per calendar month.",
		sql: `SELECT to_char(o.order_date, 'YYYY-MM') AS month, SUM(oi.quantity * oi.unit_price) AS revenue
			FROM order_items oi JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
			WHERE oi.org_id = $1 GROUP BY month ORDER BY month`,
	},
	top_products: {
		description: "The 5 products with the highest total revenue.",
		sql: `SELECT p.name, SUM(oi.quantity * oi.unit_price) AS revenue
			FROM order_items oi JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
			WHERE oi.org_id = $1 GROUP BY p.name ORDER BY revenue DESC LIMIT 5`,
	},
	best_customers: {
		description: "The 5 customers who have spent the most in total.",
		sql: `SELECT c.name, SUM(oi.quantity * oi.unit_price) AS total_spent
			FROM order_items oi
			JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
			JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
			WHERE oi.org_id = $1 GROUP BY c.name ORDER BY total_spent DESC LIMIT 5`,
	},
	category_revenue: {
		description: "Total revenue per product category.",
		sql: `SELECT cat.name AS category, SUM(oi.quantity * oi.unit_price) AS revenue
			FROM order_items oi
			JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
			JOIN categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
			WHERE oi.org_id = $1 GROUP BY cat.name ORDER BY revenue DESC`,
	},
	orders_by_city: {
		description: "How many orders came from customers in each city.",
		sql: `SELECT c.city, count(*) AS order_count
			FROM orders o JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
			WHERE o.org_id = $1 GROUP BY c.city ORDER BY order_count DESC`,
	},
	average_order_value: {
		description: "The average total value of an order.",
		sql: `SELECT avg(order_total) AS average_order_value FROM (
			SELECT order_id, SUM(quantity * unit_price) AS order_total
			FROM order_items WHERE org_id = $1 GROUP BY order_id
		) t`,
	},
	recent_orders: {
		description: "The 10 most recent orders, with customer name and total.",
		sql: `SELECT o.order_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date, c.name AS customer_name, SUM(oi.quantity * oi.unit_price) AS total
			FROM orders o
			JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
			JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
			WHERE o.org_id = $1 GROUP BY o.order_id, o.order_date, c.name
			ORDER BY o.order_date DESC LIMIT 10`,
	},
	product_count_by_category: {
		description: "How many products exist in each category.",
		sql: `SELECT cat.name AS category, count(*) AS product_count
			FROM products p JOIN categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
			WHERE p.org_id = $1 GROUP BY cat.name ORDER BY product_count DESC`,
	},
	customer_count: {
		description: "The total number of customers.",
		sql: `SELECT count(*) AS customer_count FROM customers WHERE org_id = $1`,
	},
	revenue_by_quarter: {
		description: "Total revenue per calendar quarter.",
		sql: `SELECT to_char(o.order_date, '"Q"Q YYYY') AS quarter, SUM(oi.quantity * oi.unit_price) AS revenue
			FROM order_items oi JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
			WHERE oi.org_id = $1 GROUP BY quarter ORDER BY quarter`,
	},
} as const;

const COMPARISONS = {
	customer_count: {
		flatSql: "SELECT count(DISTINCT customer_email) AS value FROM staging.flat_sales",
		normalizedSql: "SELECT count(*) AS value FROM customers WHERE org_id = $1",
	},
	product_count: {
		flatSql: "SELECT count(DISTINCT product_name) AS value FROM staging.flat_sales",
		normalizedSql: "SELECT count(*) AS value FROM products WHERE org_id = $1",
	},
	total_revenue: {
		flatSql: "SELECT SUM(quantity * unit_price) AS value FROM staging.flat_sales",
		normalizedSql: "SELECT SUM(quantity * unit_price) AS value FROM order_items WHERE org_id = $1",
	},
} as const;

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

	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales database schema",
			description:
				"Describe the sales database's tables, columns, primary keys and foreign keys. " +
				"Use this before answering questions about how the data is structured, or before calling " +
				"answer_business_question, so you know what tables and relationships exist.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				tables: z.array(
					z.object({
						name: z.string(),
						columns: z.array(z.string()),
						primaryKey: z.array(z.string()),
						foreignKeys: z.array(z.object({ columns: z.array(z.string()), references: z.string() })),
					}),
				),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async () => {
			const tables = Object.entries(SCHEMA_DESCRIPTION).map(([name, table]) => ({
				name,
				columns: [...table.columns],
				primaryKey: [...table.primaryKey],
				foreignKeys: table.foreignKeys.map((fk) => ({ columns: [...fk.columns], references: fk.references })),
			}));
			return {
				content: [{
					type: "text",
					text: `${tables.length} tables:\n${tables.map((t) => `- ${t.name} (${t.columns.join(", ")})`).join("\n")}`,
				}],
				structuredContent: { tables },
			};
		},
	);
	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a business question",
			description:
				"Answer one of a fixed set of business questions about your company's sales data. " +
				"Each question runs a reviewed, parameterized SQL query scoped to your company — never arbitrary SQL.",
			inputSchema: z.object({
				// Object.keys loses the literal string-union type Zod's enum wants,
				// so it's cast back; the cast is safe because BUSINESS_QUESTIONS is
				// a fixed, non-empty object defined right above.
				question: z.enum(Object.keys(BUSINESS_QUESTIONS) as [string, ...string[]]),
			}),
			outputSchema: z.object({
				question: z.string(),
				rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ question }) => {
			const pool = getPool(env.DATABASE_URL);
			const { sql } = BUSINESS_QUESTIONS[question as keyof typeof BUSINESS_QUESTIONS];
			const { rows } = await pool.query(sql, [identity.tenant]);
			const summary = rows
				.map((row) => Object.entries(row).map(([key, value]) => `${key}: ${value}`).join(", "))
				.join("\n");
			return {
				content: [{ type: "text", text: `${question} (${rows.length} row(s)):\n${summary}` }],
				structuredContent: { question, rows },
			};
		},
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare the flat spreadsheet to the normalized design",
			description:
				"Run the same question against the original flat spreadsheet and the normalized tables, " +
				"and report whether they differ. Use this to explain why normalization matters — " +
				"use answer_business_question instead to actually answer a business question.",
			inputSchema: z.object({
				question: z.enum(Object.keys(COMPARISONS) as [string, ...string[]]),
			}),
			outputSchema: z.object({
				question: z.string(),
				flatResult: z.number().nullable(),
				normalizedResult: z.number().nullable(),
				differs: z.boolean(),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ question }) => {
			const pool = getPool(env.DATABASE_URL);
			const { flatSql, normalizedSql } = COMPARISONS[question as keyof typeof COMPARISONS];
			const flatRes = await pool.query(flatSql);
			const normalizedRes = await pool.query(normalizedSql, [identity.tenant]);
			const flatResult = flatRes.rows[0]?.value == null ? null : Number(flatRes.rows[0].value);
			const normalizedResult = normalizedRes.rows[0]?.value == null ? null : Number(normalizedRes.rows[0].value);
			const differs = flatResult !== normalizedResult;
			return {
				content: [{
					type: "text",
					text: `${question}: flat table says ${flatResult}, normalized tables say ${normalizedResult}.` +
						(differs
							? " They differ — the flat table's 1NF-violation rows (1028/1029) are counted there but excluded from the normalized design."
							: " They match."),
				}],
				structuredContent: { question, flatResult, normalizedResult, differs },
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
