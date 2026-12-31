import { createMcpHandler } from "agents/mcp/server";
import { McpServer} from "@modelcontextprotocol/server";
import type { AuthInfo, McpRequestContext } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createAuth } from "./auth";
import { consentPage, signInPage, acceptInvitationPage } from "./pages";
import { forTenant, resolveTenant, getPoolForOrg, tenantKey } from "./tenant";
import { embed, splitIntoPassages, ABSTAIN_THRESHOLD   } from "./embeddings";
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { ordersTableWidgetHtml, salesChartWidgetHtml, orderFormWidgetHtml } from "./widgets";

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
	const server = new McpServer({ name: "learn-mcp-step-09", version: "0.1.0" });
	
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
		"list_my_companies",
		{
			title: "List my companies",
			description:
				"List every company your account belongs to. To work in a different company, reconnect to " +
				"this server and pick it on the consent screen — no tool here switches which company you're in.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				companies: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async () => {
			const { results } = await env.AUTH_DB.prepare(
				"SELECT organization.id as id, organization.name as name, member.role as role " +
					"FROM member JOIN organization ON organization.id = member.organizationId WHERE member.userId = ?",
			)
				.bind(identity.userId)
				.all<{ id: string; name: string; role: string }>();
			return {
				content: [{
					type: "text",
					text:
						`${results.length} compan${results.length === 1 ? "y" : "ies"}:\n` +
						results.map((c) => `- ${c.name} (${c.role})`).join("\n") +
						"\n\nTo switch, reconnect and pick a different one on the consent screen.",
				}],
				structuredContent: { companies: results },
			};
		},
	);

	server.registerTool(
		"get_company_settings",
		{
			title: "Get company settings",
			description: "Get your company's currency, fiscal year start month, and sales threshold.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				currency: z.string(),
				fiscalYearStart: z.number(),
				salesThreshold: z.number(),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async () => {
			const key = tenantKey({ orgId: identity.tenant }, "settings");

			const cached = await env.SETTINGS_KV.get<{ currency: string; fiscalYearStart: number; salesThreshold: number }>(key, "json");
			if (cached) {
				return {
					content: [{ type: "text", text: `Currency: ${cached.currency}, fiscal year starts month ${cached.fiscalYearStart}, sales threshold ${cached.salesThreshold}.` }],
					structuredContent: cached,
				};
			}

			const pool = await getPoolForOrg(env, identity.tenant);
			const settings = await forTenant(pool, identity.tenant, async (client) => {
				const { rows } = await client.query<{ currency: string; fiscal_year_start: number; sales_threshold: string }>(
					"SELECT currency, fiscal_year_start, sales_threshold FROM company_settings WHERE org_id = $1",
					[identity.tenant],
				);
				const row = rows[0];
				return {
					currency: row?.currency ?? "USD",
					fiscalYearStart: row?.fiscal_year_start ?? 1,
					salesThreshold: Number(row?.sales_threshold ?? 0),
				};
			});

			await env.SETTINGS_KV.put(key, JSON.stringify(settings), { expirationTtl: 60 });

			return {
				content: [{ type: "text", text: `Currency: ${settings.currency}, fiscal year starts month ${settings.fiscalYearStart}, sales threshold ${settings.salesThreshold}.` }],
				structuredContent: settings,
			};
		},
	);

   server.registerTool(
	"update_company_settings",
	{
		title: "Update company settings",
		description:
			"Update your company's currency, fiscal year start month, and/or sales threshold. Admins only — " +
			"a member calling this gets a clear error, not a partial or silent update.",
		inputSchema: z
			.object({
				currency: z.string().length(3).optional(),
				fiscalYearStart: z.number().int().min(1).max(12).optional(),
				salesThreshold: z.number().min(0).optional(),
			})
			.refine((v) => v.currency !== undefined || v.fiscalYearStart !== undefined || v.salesThreshold !== undefined, {
				message: "Provide at least one of currency, fiscalYearStart, or salesThreshold.",
			}),
		outputSchema: z.object({
			currency: z.string(),
			fiscalYearStart: z.number(),
			salesThreshold: z.number(),
		}),
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	async ({ currency, fiscalYearStart, salesThreshold }) => {
		if (identity.role !== "admin" && identity.role !== "owner") {
			return {
				isError: true,
				content: [{ type: "text", text: "Only an admin can update company settings." }],
			};
		}

		const pool = await getPoolForOrg(env, identity.tenant);
		const settings = await forTenant(pool, identity.tenant, async (client) => {
			const { rows } = await client.query<{ currency: string; fiscal_year_start: number; sales_threshold: string }>(
				`INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold)
				 VALUES ($1, COALESCE($2, 'USD'), COALESCE($3, 1), COALESCE($4, 0))
				 ON CONFLICT (org_id) DO UPDATE SET
					 currency = COALESCE($2, company_settings.currency),
					 fiscal_year_start = COALESCE($3, company_settings.fiscal_year_start),
					 sales_threshold = COALESCE($4, company_settings.sales_threshold),
					 updated_at = now()
				 RETURNING currency, fiscal_year_start, sales_threshold`,
				[identity.tenant, currency ?? null, fiscalYearStart ?? null, salesThreshold ?? null],
			);
			const row = rows[0];
			return {
				currency: row.currency,
				fiscalYearStart: row.fiscal_year_start,
				salesThreshold: Number(row.sales_threshold),
			};
		});

		await env.SETTINGS_KV.delete(tenantKey({ orgId: identity.tenant }, "settings"));

		return {
			content: [{ type: "text", text: `Updated: currency ${settings.currency}, fiscal year starts month ${settings.fiscalYearStart}, sales threshold ${settings.salesThreshold}.` }],
			structuredContent: settings,
		};
	},
);

	server.registerTool(
		"invite_member",
		{
			title: "Invite a member",
			description:
				"Invite someone to your company by email, as a member or an admin. Admins only. The invitee " +
				"accepts on a signed-in page of this server — no email is sent, so share the link yourself.",
			inputSchema: z.object({
				email: z.string().email(),
				role: z.enum(["member", "admin"]),
			}),
			outputSchema: z.object({
				invitationId: z.string(),
				email: z.string(),
				role: z.string(),
				expiresAt: z.string(),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async ({ email, role }) => {
			if (identity.role !== "admin" && identity.role !== "owner") {
				return {
					isError: true,
					content: [{ type: "text", text: "Only an admin can invite a member." }],
				};
			}

			const existingMember = await env.AUTH_DB.prepare(
				"SELECT member.id FROM member JOIN user ON user.id = member.userId " +
					"WHERE member.organizationId = ? AND user.email = ?",
			)
				.bind(identity.tenant, email)
				.first();
			if (existingMember) {
				return {
					isError: true,
					content: [{ type: "text", text: `${email} is already a member of this company.` }],
				};
			}

			const existingInvite = await env.AUTH_DB.prepare(
				"SELECT id, expiresAt FROM invitation WHERE organizationId = ? AND email = ? AND status = 'pending'",
			)
				.bind(identity.tenant, email)
				.first<{ id: string; expiresAt: string }>();
			if (existingInvite) {
				return {
					isError: true,
					content: [{ type: "text", text: `${email} already has a pending invitation (expires ${existingInvite.expiresAt}).` }],
				};
			}

			const id = crypto.randomUUID();
			const now = new Date();
			const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

			await env.AUTH_DB.prepare(
				"INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, createdAt, inviterId) " +
					"VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)",
			)
				.bind(id, identity.tenant, email, role, expiresAt, now.toISOString(), identity.userId)
				.run();

			return {
				content: [{
					type: "text",
					text: `Invited ${email} as ${role}. Invitation ID: ${id}. They accept by signing in to this server and visiting the invitation page — no email was sent, so share the link with them yourself. Expires ${expiresAt}.`,
				}],
				structuredContent: { invitationId: id, email, role, expiresAt },
			};
		},
	);
	server.registerTool(
		"remove_member",
		{
			title: "Remove a member",
			description:
				"Remove someone from your company by email. Admins only. They lose access on their very next " +
				"call — membership is re-checked live, never trusted from an old token.",
			inputSchema: z.object({
				email: z.string().email(),
			}),
			outputSchema: z.object({
				removedEmail: z.string(),
				removedRole: z.string(),
			}),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
		},
		async ({ email }) => {
			if (identity.role !== "admin" && identity.role !== "owner") {
				return {
					isError: true,
					content: [{ type: "text", text: "Only an admin can remove a member." }],
				};
			}

			const target = await env.AUTH_DB.prepare(
				"SELECT member.id as memberId, member.userId as userId, member.role as role " +
					"FROM member JOIN user ON user.id = member.userId " +
					"WHERE member.organizationId = ? AND user.email = ?",
			)
				.bind(identity.tenant, email)
				.first<{ memberId: string; userId: string; role: string }>();

			if (!target) {
				return {
					isError: true,
					content: [{ type: "text", text: `${email} is not a member of this company.` }],
				};
			}

			if (target.userId === identity.userId) {
				return {
					isError: true,
					content: [{ type: "text", text: "You can't remove yourself. Have another admin do it." }],
				};
			}

			if (target.role === "owner") {
				const { results } = await env.AUTH_DB.prepare(
					"SELECT id FROM member WHERE organizationId = ? AND role = 'owner'",
				)
					.bind(identity.tenant)
					.all();
				if (results.length <= 1) {
					return {
						isError: true,
						content: [{ type: "text", text: "Can't remove the only owner. Promote someone else first." }],
					};
				}
			}

			await env.AUTH_DB.prepare("DELETE FROM member WHERE id = ?").bind(target.memberId).run();

			return {
				content: [{ type: "text", text: `Removed ${email} (was ${target.role}). They'll lose access on their next call.` }],
				structuredContent: { removedEmail: email, removedRole: target.role },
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
            const pool = await getPoolForOrg(env, identity.tenant);
			const { sql } = BUSINESS_QUESTIONS[question as keyof typeof BUSINESS_QUESTIONS];
			const rows = await forTenant(pool, identity.tenant, async (client) => {
				const { rows } = await client.query(sql, [identity.tenant]);
				return rows;
			});
			const summary = rows
				.map((row) => Object.entries(row).map(([key, value]) => `${key}: ${value}`).join(", "))
				.join("\n");
			return {
				content: [{ type: "text", text: `${question} (${rows.length} row(s)):\n${summary}` }],
				structuredContent: { question, rows },
			};
		},
	);

	registerAppTool(server,
		"list_orders",
		{
			title: "List orders",
			description:
				"List your company's individual orders, newest first, with optional filters (date range, customer, product). " +
				"Use this to see specific orders, not totals or rankings — use get_sales_summary for that. " +
				"Returns one page at a time — pass the returned cursor back as `cursor` to get the next page. " +
				"Renders as an interactive table.",
			inputSchema: z.object({
				dateFrom: z.string().optional(),
				dateTo: z.string().optional(),
				customerId: z.string().optional(),
				productId: z.string().optional(),
				limit: z.number().int().min(1).max(50).default(20),
				cursor: z.string().optional(),
			}),
			outputSchema: z.object({
				orders: z.array(z.object({
					orderId: z.string(),
					orderDate: z.string(),
					customerName: z.string(),
					total: z.number(),
				})),
				nextCursor: z.string().nullable(),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { resourceUri: "ui://widgets/orders-table.html" } },
		},
		async ({ dateFrom, dateTo, customerId, productId, limit, cursor }) => {
			const pool = await getPoolForOrg(env, identity.tenant);

			// Decode the opaque cursor back into the (order_date, order_id) pair
			// it encodes. No cursor on the first call.
			let after: { date: string; id: string } | undefined;
			if (cursor) {
				try {
					after = JSON.parse(atob(cursor));
				} catch {
					return {
						isError: true,
						content: [{ type: "text", text: "That cursor isn't valid. Start again with no cursor." }],
					};
				}
			}

			// Build the WHERE clause and its parameters together, so every
			// value stays a bound parameter — never string-concatenated into SQL.
			const conditions: string[] = ["o.org_id = $1"];
			const params: unknown[] = [identity.tenant];
			if (dateFrom) {
				params.push(dateFrom);
				conditions.push(`o.order_date >= $${params.length}`);
			}
			if (dateTo) {
				params.push(dateTo);
				conditions.push(`o.order_date <= $${params.length}`);
			}
			if (customerId) {
				params.push(customerId);
				conditions.push(`o.customer_id = $${params.length}`);
			}
			if (productId) {
				params.push(productId);
				conditions.push(
					`EXISTS (SELECT 1 FROM order_items oi2 WHERE oi2.org_id = o.org_id AND oi2.order_id = o.order_id AND oi2.product_id = $${params.length})`,
				);
			}
			if (after) {
				params.push(after.date, after.id);
				conditions.push(`(o.order_date, o.order_id) > ($${params.length - 1}, $${params.length})`);
			}
			params.push(limit);

			const { rows } = await forTenant(pool, identity.tenant, (client) =>
				client.query(
					`SELECT o.order_id, to_char(o.order_date, 'YYYY-MM-DD') AS order_date, c.name AS customer_name,
							SUM(oi.quantity * oi.unit_price) AS total
						FROM orders o
						JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
						JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
						WHERE ${conditions.join(" AND ")}
						GROUP BY o.order_id, o.order_date, c.name
						ORDER BY o.order_date, o.order_id
						LIMIT $${params.length}`,
					params,
				));

			const orders = rows.map((r) => ({
				orderId: String(r.order_id),
				orderDate: r.order_date,
				customerName: r.customer_name,
				total: Number(r.total),
			}));

			// A full page means there might be more; encode the last row's sort
			// key as the next cursor. A short page means we hit the end.
			const last = orders.at(-1);
			const nextCursor = orders.length === limit && last
				? btoa(JSON.stringify({ date: last.orderDate, id: last.orderId }))
				: null;

			return {
				content: [{
					type: "text",
					text: `${orders.length} order(s):\n${orders
						.map((o) => `- ${o.orderId} (${o.orderDate}) ${o.customerName}: ${o.total}`)
						.join("\n")}` + (nextCursor ? "\n(more available — pass nextCursor to continue)" : ""),
				}],
				structuredContent: { orders, nextCursor },
			};
		},
	);

	registerAppResource(server, "Orders Table", "ui://widgets/orders-table.html", {}, async () => ({
		contents: [{
			uri: "ui://widgets/orders-table.html",
			mimeType: RESOURCE_MIME_TYPE,
			text: ordersTableWidgetHtml,
		}],
	}));

	registerAppTool(server,
		"get_sales_summary",
		{
			title: "Get a sales summary",
			description:
				"Totals and rankings grouped by month, product or customer — e.g. 'top customers' or 'how's this month going'. " +
				"Use list_orders instead when you need to see individual orders, not totals.",
			inputSchema: z.object({
				groupBy: z.enum(["month", "product", "customer"]),
			}),
			outputSchema: z.object({
				groupBy: z.string(),
				summary: z.array(z.object({ label: z.string(), total: z.number() })),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
			_meta: { ui: { resourceUri: "ui://widgets/sales-chart.html" } },
		},
		async ({ groupBy }) => {
			const pool = await getPoolForOrg(env, identity.tenant);

			// Each business question names its columns differently, so map each
			// one onto the same { label, total } shape the output schema promises.
			const { sql, labelCol, totalCol } = groupBy === "month"
				? { sql: BUSINESS_QUESTIONS.monthly_revenue.sql, labelCol: "month", totalCol: "revenue" }
				: groupBy === "product"
				? { sql: BUSINESS_QUESTIONS.top_products.sql, labelCol: "name", totalCol: "revenue" }
				: { sql: BUSINESS_QUESTIONS.best_customers.sql, labelCol: "name", totalCol: "total_spent" };

			const { rows } = await forTenant(pool, identity.tenant, (client) => client.query(sql, [identity.tenant]));
			const summary = rows.map((r) => ({ label: String(r[labelCol]), total: Number(r[totalCol]) }));

			return {
				content: [{
					type: "text",
					text: `By ${groupBy}:\n${summary.map((s) => `- ${s.label}: ${s.total}`).join("\n")}`,
				}],
				structuredContent: { groupBy, summary },
			};
		},
	);
	registerAppResource(server, "Sales Chart", "ui://widgets/sales-chart.html", {}, async () => ({
		contents: [{
			uri: "ui://widgets/sales-chart.html",
			mimeType: RESOURCE_MIME_TYPE,
			text: salesChartWidgetHtml,
		}],
	}));

	registerAppTool(server,
		"create_order",
		{
			title: "Create an order",
			description:
				"Create a new order for one of your company's customers. Each item's price is copied from the " +
				"product's current price at the moment the order is placed, so later price changes never alter it.",
			inputSchema: z.object({
				customerId: z.string().regex(/^\d+$/, "customerId must be a numeric id"),
				items: z.array(z.object({
					productId: z.string().regex(/^\d+$/, "productId must be a numeric id"),
					quantity: z.number().int().min(1),
				})).min(1),
			}),
			outputSchema: z.object({
				orderId: z.string(),
				orderDate: z.string(),
				total: z.number(),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
			_meta: { ui: { resourceUri: "ui://widgets/order-form.html" } },
		},
		async ({ customerId, items }) => {
			const pool = await getPoolForOrg(env, identity.tenant);
			const outcome = await forTenant(pool, identity.tenant, async (client) => {
				// Same "not found" wording whether the row is missing or belongs
				// to another company (lesson 19.10) — neither case tells the
				// caller which it was.
				const customerCheck = await client.query(
					"SELECT 1 FROM customers WHERE org_id = $1 AND customer_id = $2",
					[identity.tenant, customerId],
				);
				if (customerCheck.rowCount === 0) {
					return { kind: "customer_not_found" as const };
				}

				// Look up every product's CURRENT price in one query, scoped to
				// this company, then copy each into the order line below — the
				// price is never looked up again after this point.
				const productIds = items.map((item) => item.productId);
				const productRows = await client.query<{ product_id: string; price: string }>(
					"SELECT product_id, price FROM products WHERE org_id = $1 AND product_id = ANY($2::bigint[])",
					[identity.tenant, productIds],
				);
				const priceByProductId = new Map(productRows.rows.map((r) => [r.product_id, r.price]));
				const missing = productIds.filter((id) => !priceByProductId.has(id));
				if (missing.length > 0) {
					return { kind: "products_not_found" as const, missing };
				}

				const orderResult = await client.query<{ order_id: string; order_date: string }>(
					"INSERT INTO orders (org_id, customer_id, order_date) VALUES ($1, $2, CURRENT_DATE) " +
						"RETURNING order_id, to_char(order_date, 'YYYY-MM-DD') AS order_date",
					[identity.tenant, customerId],
				);
				const { order_id: orderId, order_date: orderDate } = orderResult.rows[0];

				let total = 0;
				for (const item of items) {
					const price = Number(priceByProductId.get(item.productId));
					await client.query(
						"INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4, $5)",
						[identity.tenant, orderId, item.productId, item.quantity, price],
					);
					total += price * item.quantity;
				}

				return { kind: "created" as const, orderId, orderDate, total };
			});

			if (outcome.kind === "customer_not_found") {
				return { isError: true, content: [{ type: "text", text: `Customer ${customerId} was not found.` }] };
			}
			if (outcome.kind === "products_not_found") {
				return {
					isError: true,
					content: [{ type: "text", text: `Product(s) ${outcome.missing.join(", ")} were not found.` }],
				};
			}
			return {
				content: [{ type: "text", text: `Created order ${outcome.orderId} (${outcome.orderDate}) for ${outcome.total.toFixed(2)}.` }],
				structuredContent: { orderId: outcome.orderId, orderDate: outcome.orderDate, total: outcome.total },
			};
		},
	);
	registerAppResource(server, "Order Form", "ui://widgets/order-form.html", {}, async () => ({
		contents: [{
			uri: "ui://widgets/order-form.html",
			mimeType: RESOURCE_MIME_TYPE,
			text: orderFormWidgetHtml,
		}],
	}));
    server.registerTool(
	"search_sales_policy",
	{
		title: "Search the sales policy",
		description:
			"Search your company's sales policy by meaning, for a question like " +
			'"can I give a 15% discount to a new customer?" Returns up to three passages, ' +
			"each with its document, line number and similarity — always cite the document and line you used. " +
			"If nothing is close enough, returns abstained: true: say the policies don't cover this instead of guessing.",
        inputSchema: z.object({
			question: z.string().min(1).max(500),
		}),
		outputSchema: z.object({
			abstained: z.boolean(),
			message: z.string().optional(),
			passages: z.array(z.object({
				document: z.string(),
				line: z.number(),
				content: z.string(),
				similarity: z.number(),
			})),
		}),
		annotations: { readOnlyHint: true, openWorldHint: false 
		},
	},
	async ({ question }) => {
		const vector = await embed(env, question);
		const pool = await getPoolForOrg(env, identity.tenant);
		
			const { rows } = await forTenant(pool, identity.tenant, (client) =>
			client.query(
				`SELECT document_id, line, content, embedding <=> $2::vector AS distance
					FROM policy_passages
					WHERE org_id = $1
					ORDER BY distance ASC
					LIMIT 3`,
				[identity.tenant, JSON.stringify(vector)],
			));
		const best = rows[0];
		if (!best || Number(best.distance) > ABSTAIN_THRESHOLD) {
			return {
				content: [{ type: "text", text: "The policies don't cover this — say so rather than guessing." }],
				structuredContent: {
					abstained: true,
					message: "The policies don't cover this question.",
					passages: [],
				},
			};
		}

	const passages = rows.map((r) => ({
			document: String(r.document_id),
			line: Number(r.line),
			content: String(r.content),
			similarity: 1 - Number(r.distance),
		}));

		return {
			content: [{
				type: "text",
				text: `${passages.length} passage(s) found — cite the document and line you use:\n${passages
					.map((p) => `- ${p.document}:${p.line} (similarity ${p.similarity.toFixed(2)}): ${p.content}`)
					.join("\n")}`,
			}],
			structuredContent: { abstained: false, passages },
		};
	},
    );
    server.registerTool(
	"find_products",
	{
		title: "Find products by description",
		description:
			"Search your company's products by meaning, using their description, for a request like " +
			'"something for cold storage." Returns up to five products with their name, price and ' +
			"how closely each matches — mention the product name you used.",
		inputSchema: z.object({
			query: z.string().min(1).max(500),
		}),
		outputSchema: z.object({
			products: z.array(z.object({
				productId: z.string(),
				name: z.string(),
				description: z.string(),
				price: z.number(),
				similarity: z.number(),
			})),
		}),
		annotations: { readOnlyHint: true, openWorldHint: false },
	},
	async ({ query }) => {
		// Extract a product code and look it up exactly first — the question
		// set showed semantic search never finds these (SKU-4471-B isn't
		// "close in meaning" to anything), and full-text search on the whole
		// sentence fails too (plainto_tsquery ANDs every word, and words like
		// "do"/"have"/"in" never appear in a product's name or sku).
		const codeMatch = query.match(/SKU-\d{3,5}-[A-Z]/i);
		if (codeMatch) {
			const code = codeMatch[0].toUpperCase();
			const exactPool = await getPoolForOrg(env, identity.tenant);
			const { rows: exactRows } = await forTenant(exactPool, identity.tenant, (client) =>
				client.query(
					`SELECT product_id, name, description, price FROM products WHERE org_id = $1 AND sku = $2`,
					[identity.tenant, code],
				));
			if (exactRows.length > 0) {
				const r = exactRows[0];
				const product = {
					productId: String(r.product_id), name: String(r.name), description: String(r.description),
					price: Number(r.price), similarity: 1,
				};
				return {
					content: [{ type: "text", text: `Found by product code ${code} — mention the name you used:\n- ${product.name} ($${product.price}): ${product.description}` }],
					structuredContent: { products: [product] },
				};
			}
		}

		const vector = await embed(env, query);
		const pool = await getPoolForOrg(env, identity.tenant);

		const { rows } = await forTenant(pool, identity.tenant, (client) =>
			client.query(
				`SELECT product_id, name, description, price, description_embedding <=> $2::vector AS distance
					FROM products
					WHERE org_id = $1 AND description_embedding IS NOT NULL
					ORDER BY distance ASC
					LIMIT 5`,
				[identity.tenant, JSON.stringify(vector)],
			));

		const products = rows.map((r) => ({
			productId: String(r.product_id),
			name: String(r.name),
			description: String(r.description),
			price: Number(r.price),
			similarity: 1 - Number(r.distance),
		}));
      return {
			content: [{
				type: "text",
				text: products.length
					? `${products.length} product(s) found — mention the name you used:\n${products
						.map((p) => `- ${p.name} ($${p.price}): ${p.description} (similarity ${p.similarity.toFixed(2)})`)
						.join("\n")}`
					: "No matching products found.",
			}],
			structuredContent: { products },
		};
	},
    );
	const MAX_DOCUMENT_LENGTH = 20_000; // characters — generous for a short policy, cheap to embed, hard to abuse

server.registerTool(
	"add_policy_document",
	{
		title: "Add or replace a policy document",
		description:
			"Replace your company's policy document with a new version. Splits the text into one passage " +
			"per numbered rule (lines starting \"1.\", \"2.\", …), embeds each passage, and swaps in the new " +
			"version in one transaction — the old version disappears only once the new one is fully loaded. " +
			"Admins only.",
		inputSchema: z.object({
			documentId: z.string().min(1).max(100),
			title: z.string().min(1).max(200),
			content: z.string().min(1).max(MAX_DOCUMENT_LENGTH),
		}),
		outputSchema: z.object({
			documentId: z.string(),
			version: z.number(),
			passageCount: z.number(),
		}),
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	async ({ documentId, title, content }) => {
		if (identity.role !== "admin" && identity.role !== "owner") {
			return {
				isError: true,
				content: [{ type: "text", text: "Only an admin can add or replace a policy document." }],
			};
		}

		const passages = splitIntoPassages(content).map((p) => ({ line: p.line, text: p.content }));

		if (passages.length === 0) {
			return {
				isError: true,
				content: [{ type: "text", text: "No numbered rules found. Write one rule per line, each starting \"1.\", \"2.\", and so on." }],
			};
		}

		const pool = await getPoolForOrg(env, identity.tenant);
		const version = await forTenant(pool, identity.tenant, async (client) => {
			const upserted = await client.query<{ version: number }>(
				`INSERT INTO policy_documents (org_id, document_id, version, title)
					VALUES ($1, $2, 1, $3)
					ON CONFLICT (org_id, document_id)
					DO UPDATE SET version = policy_documents.version + 1, title = excluded.title
					RETURNING version`,
				[identity.tenant, documentId, title],
			);

			await client.query(
				"DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2",
				[identity.tenant, documentId],
			);

			for (const passage of passages) {
				const vector = await embed(env, passage.text);
				await client.query(
					`INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
						VALUES ($1, $2, $3, $4, $5)`,
					[identity.tenant, documentId, passage.line, passage.text, JSON.stringify(vector)],
				);
			}

			return upserted.rows[0].version;
		});

		return {
			content: [{ type: "text", text: `Replaced "${documentId}" with version ${version}: ${passages.length} passage(s) loaded.` }],
			structuredContent: { documentId, version, passageCount: passages.length },
		};
	},
);
	return server;
}

/**
 * Prompt 5, task 6: the only proof this really is the invited person — the
 * server sends no email, so there is no link that only they could have
 * received. A verified sign-in with the exact invited address is the whole
 * security model here (documented as a limitation in TENANCY.md).
 */
async function acceptInvitation(workerEnv: Env, request: Request, invitationId: string): Promise<Response> {
	const auth = createAuth(workerEnv, request);
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session?.user) {
		return Response.json({ message: "Sign in first." }, { status: 401 });
	}

	const invitation = await workerEnv.AUTH_DB.prepare(
		"SELECT organizationId, email, role, status, expiresAt FROM invitation WHERE id = ?",
	)
		.bind(invitationId)
		.first<{ organizationId: string; email: string; role: string | null; status: string; expiresAt: string }>();

	if (!invitation || invitation.status !== "pending" || new Date(invitation.expiresAt) < new Date()) {
		return Response.json({ message: "This invitation is no longer valid." }, { status: 404 });
	}

	if (!session.user.emailVerified || session.user.email.toLowerCase() !== invitation.email.toLowerCase()) {
		return Response.json(
			{ message: `Sign in with a verified ${invitation.email} account to accept this invitation.` },
			{ status: 403 },
		);
	}

	const organization = await workerEnv.AUTH_DB.prepare("SELECT name FROM organization WHERE id = ?")
		.bind(invitation.organizationId)
		.first<{ name: string }>();

	await workerEnv.AUTH_DB.batch([
		workerEnv.AUTH_DB.prepare(
			"INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
		).bind(crypto.randomUUID(), invitation.organizationId, session.user.id, invitation.role ?? "member", new Date().toISOString()),
		workerEnv.AUTH_DB.prepare("UPDATE invitation SET status = 'accepted' WHERE id = ?").bind(invitationId),
	]);

	return Response.json({ organizationName: organization?.name ?? "the company", role: invitation.role ?? "member" });
}

const handler = createMcpHandler(buildServer, { route: "/mcp" });

export default {
	async fetch(request, workerEnv, ctx) {
		const url = new URL(request.url);

		// Our own loginPage/consentPage (src/auth.ts), served as plain pages.
		if (url.pathname === "/sign-in") return signInPage();
		if (url.pathname === "/consent") return consentPage();

		const invitationPageMatch = url.pathname.match(/^\/invitations\/([^/]+)$/);
		if (invitationPageMatch && request.method === "GET") return acceptInvitationPage(invitationPageMatch[1]);

		const invitationAcceptMatch = url.pathname.match(/^\/invitations\/([^/]+)\/accept$/);
		if (invitationAcceptMatch && request.method === "POST") return acceptInvitation(workerEnv, request, invitationAcceptMatch[1]);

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
				
				const tenantContext = await resolveTenant(workerEnv.AUTH_DB, { userId, orgId: tenant });

				if (tenantContext === null) {
					return new Response("You are no longer a member of this company.", { status: 403 });
				}

				const authInfo: AuthInfo = {
					token: typeof claims.jti === "string" ? claims.jti : "",
					clientId: typeof claims.aud === "string" ? claims.aud : "",
					scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
					extra: { userId, tenant, role: tenantContext.role },
				};
				return handler.fetch(verifiedRequest, { authInfo });
			}, { resource })(request);
		}

		return new Response("Not found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
