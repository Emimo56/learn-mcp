import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpRequestContext } from "@modelcontextprotocol/server";
import { buildServer } from "../../src/index";
import { forTenant } from "../../src/tenant";
import type { Pool } from "pg";

export const acme = { userId: "user-acme", tenant: "org-acme-matrix", role: "owner" };
export const beta = { userId: "user-beta", tenant: "org-beta-matrix", role: "owner" };
export const acmeEnterprise = { userId: "user-acme-enterprise", tenant: "org-acme-enterprise", role: "owner" };

export async function connectAsIdentity(identity: { userId: string; tenant: string; role: string }) {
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

export async function firstCustomerAndProduct(pool: Pool, tenant: string) {
	return await forTenant(pool, tenant, async (client) => {
		const customer = await client.query("SELECT customer_id FROM customers LIMIT 1");
		const product = await client.query("SELECT product_id FROM products LIMIT 1");
		return {
			customerId: String(customer.rows[0].customer_id),
			productId: String(product.rows[0].product_id),
		};
	});
}