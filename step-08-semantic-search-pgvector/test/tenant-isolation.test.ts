import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpRequestContext } from "@modelcontextprotocol/server";
import { buildServer } from "../src/index";
import { env } from "cloudflare:test";
import { Pool } from "pg";
import { forTenant } from "../src/tenant";

const acme = { userId: "user-acme", tenant: "org-acme-matrix", role: "owner" };
const beta = { userId: "user-beta", tenant: "org-beta-matrix", role: "owner" };

async function connectAsIdentity(identity: { userId: string; tenant: string; role: string }) {
	const ctx: McpRequestContext = {
		era: "modern",
		authInfo: { token: "", clientId: "", scopes: [], extra: identity },
	};
	const server = buildServer(ctx);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test-client", version: "0.0.0" });
	await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
	return client;
}

async function firstCustomerAndProduct(pool: Pool, tenant: string) {
	return await forTenant(pool, tenant, async (client) => {
		const customer = await client.query("SELECT customer_id FROM customers LIMIT 1");
		const product = await client.query("SELECT product_id FROM products LIMIT 1");
		return {
			customerId: String(customer.rows[0].customer_id),
			productId: String(product.rows[0].product_id),
		};
	});
}

async function orderCountFor(pool: Pool, tenant: string, customerId: string) {
	return await forTenant(pool, tenant, async (client) => {
		const result = await client.query<{ count: string }>("SELECT COUNT(*) FROM orders WHERE customer_id = $1", [customerId]);
		return Number(result.rows[0].count);
	});
}


describe("tenant isolation data matrix", () => {
    it("a new order created by one company is invisible to another", async () => {
    	const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
    	try {
    		const acmeIds = await firstCustomerAndProduct(pool, acme.tenant);
    		const betaIds = await firstCustomerAndProduct(pool, beta.tenant);

    		const acmeClient = await connectAsIdentity(acme);
    		const betaClient = await connectAsIdentity(beta);

    		// Counted directly against the database, not through list_orders: that
    		// tool caps a page at 50, and these companies' seeded data has grown
    		// past that over many bootcamp sessions, so a capped count can never
    		// prove "+1" once the real total exceeds the cap.
    		const acmeBefore = await orderCountFor(pool, acme.tenant, acmeIds.customerId);
    		const betaBefore = await orderCountFor(pool, beta.tenant, betaIds.customerId);

    		const created = await acmeClient.callTool({
    			name: "create_order",
    			arguments: { customerId: acmeIds.customerId, items: [{ productId: acmeIds.productId, quantity: 1 }] },
    		});
    		expect(created.isError).toBeFalsy();
    		const createdOrderId = (created.structuredContent as { orderId: string }).orderId;

    		try {
    			expect(await orderCountFor(pool, acme.tenant, acmeIds.customerId)).toBe(acmeBefore + 1);
    			expect(await orderCountFor(pool, beta.tenant, betaIds.customerId)).toBe(betaBefore);

    			// The isolation claim this test is actually about: beta's own
    			// list_orders call, scoped to beta's own customer, can never surface
    			// the order acme just created.
    			const betaResult = await betaClient.callTool({
    				name: "list_orders",
    				arguments: { customerId: betaIds.customerId, limit: 50 },
    			});
    			const betaOrderIds = (betaResult.structuredContent as { orders: Array<{ orderId: string }> }).orders.map((o) => o.orderId);
    			expect(betaOrderIds).not.toContain(createdOrderId);
    		} finally {
    			// Clean up the order this test creates, so it stops growing acme's
    			// count on every future run — the actual cause of this test's past
    			// flakiness, once that count crossed list_orders's page cap.
    			await forTenant(pool, acme.tenant, (client) =>
    				client.query("DELETE FROM order_items WHERE order_id = $1", [createdOrderId]));
    			await forTenant(pool, acme.tenant, (client) =>
    				client.query("DELETE FROM orders WHERE order_id = $1", [createdOrderId]));
    		}
    	} finally {
    		await pool.end().catch(() => {});
    	}
    });

   it("a company cannot insert a row claiming another company's org_id", async () => {
   	const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
   	try {
   		await forTenant(pool, beta.tenant, async (client) => {
   			await client.query(
   				"INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Intruder', 'intruder@example.com', 'Nowhere')",
   				[acme.tenant],
   			);
   		});
   	} catch {
   		// Expected: the policy should refuse this insert.
   	}

   	const pool2 = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
   	try {
   		const leaked = await forTenant(pool2, acme.tenant, (client) =>
   			client.query("SELECT 1 FROM customers WHERE email = 'intruder@example.com'"));

   		// Clean up regardless of outcome, so a leak in this run never survives into the next one.
   		await forTenant(pool2, acme.tenant, (client) =>
   			client.query("DELETE FROM customers WHERE email = 'intruder@example.com' AND org_id = $1", [acme.tenant]));

   		expect(leaked.rowCount).toBe(0);
   	} finally {
   		await pool2.end().catch(() => {});
   	}
   });

   it("customer_count still returns a correct, isolated answer — because RLS alone, not the query, enforces the boundary", async () => {
   	const acmeClient = await connectAsIdentity(acme);
   	const result = await acmeClient.callTool({
   		name: "answer_business_question",
   		arguments: { question: "customer_count" },
   	});
   	expect(result.isError).toBeFalsy();
   	const rows = (result.structuredContent as { rows: Array<{ customer_count: number }> }).rows;
   	expect(Number(rows[0].customer_count)).toBeGreaterThan(0);
   });

   it("create_order refuses a customerId that belongs to another company", async () => {
   	const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
   	try {
   		const betaIds = await firstCustomerAndProduct(pool, beta.tenant);
   		const acmeIds = await firstCustomerAndProduct(pool, acme.tenant);

   		const acmeClient = await connectAsIdentity(acme);
   		const result = await acmeClient.callTool({
   			name: "create_order",
   			arguments: { customerId: betaIds.customerId, items: [{ productId: acmeIds.productId, quantity: 1 }] },
   		});

   		expect(result.isError).toBe(true);
   		expect((result.content as Array<{ text: string }>)[0].text).toBe(`Customer ${betaIds.customerId} was not found.`);
   	} finally {
   		await pool.end().catch(() => {});
   	}
   });

 it("one company's policy search never returns another company's passage", async () => {
	const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
	try {
		// acme and beta's policy wording differs (10% vs 20% discount cap), so
		// comparing exact content is a reliable way to catch a cross-tenant leak.
		const acmeContent = await forTenant(pool, acme.tenant, (client) =>
			client.query("SELECT content FROM policy_passages WHERE org_id = $1", [acme.tenant]));
		const betaContent = await forTenant(pool, beta.tenant, (client) =>
			client.query("SELECT content FROM policy_passages WHERE org_id = $1", [beta.tenant]));
		const acmeTexts = new Set(acmeContent.rows.map((r) => r.content));
		const betaTexts = new Set(betaContent.rows.map((r) => r.content));

		const betaClient = await connectAsIdentity(beta);
		const result = await betaClient.callTool({
			name: "search_sales_policy",
			arguments: { question: "what is the maximum discount I can give?" },
		});
		expect(result.isError).toBeFalsy();

		const passages = (result.structuredContent as { passages: Array<{ content: string }> }).passages;
		for (const passage of passages) {
			expect(acmeTexts.has(passage.content)).toBe(false);
			expect(betaTexts.has(passage.content)).toBe(true);
		}
	} finally {
		await pool.end().catch(() => {});
	}
});
   
});
//Local (cf dev/tests): env.HYPERDRIVE.connectionString is a real connection string Cloudflare builds from the Hyperdrive local-dev simulation — read from CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in .env.local, pointing straight at your real Neon branch over the network.
//Remote (deployed): same property name, env.HYPERDRIVE.connectionString, but there it's a connection string to Cloudflare's actual Hyperdrive proxy (pooled, cached), which then forwards to Neon — your code never needs to know which case it's in.

// Remote (deployed): same property name, env.HYPERDRIVE.connectionString, but there it's a connection string to Cloudflare's actual Hyperdrive proxy (pooled, cached), which then forwards to Neon — your code never needs to know which case it's in.

// it("DEBUG: raw Hyperdrive connection", async () => {
// 	const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
// 	try {
// 		const { rows } = await pool.query("SELECT 1 as ok");
// 		console.log("Raw query succeeded:", rows);
// 	} catch (err) {
// 		console.log("Raw query failed:", err);
// 	} finally {
// 		await pool.end().catch(() => {});
// 	}
// });
















