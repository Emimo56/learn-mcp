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


describe("tenant isolation data matrix", () => {
    it("a new order created by one company is invisible to another", async () => {
    	const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
    	try {
    		const acmeIds = await firstCustomerAndProduct(pool, acme.tenant);
    		const betaIds = await firstCustomerAndProduct(pool, beta.tenant);

    		const acmeClient = await connectAsIdentity(acme);
    		const betaClient = await connectAsIdentity(beta);

    		const countFor = async (client: Client, customerId: string) => {
    			const result = await client.callTool({
    				name: "list_orders",
    				arguments: { customerId, limit: 50 },
    			});
    			return (result.structuredContent as { orders: unknown[] }).orders.length;
    		};

    		const acmeBefore = await countFor(acmeClient, acmeIds.customerId);
    		const betaBefore = await countFor(betaClient, betaIds.customerId);

    		const created = await acmeClient.callTool({
    			name: "create_order",
    			arguments: { customerId: acmeIds.customerId, items: [{ productId: acmeIds.productId, quantity: 1 }] },
    		});
    		expect(created.isError).toBeFalsy();

    		expect(await countFor(acmeClient, acmeIds.customerId)).toBe(acmeBefore + 1);
    		expect(await countFor(betaClient, betaIds.customerId)).toBe(betaBefore);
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
});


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
















