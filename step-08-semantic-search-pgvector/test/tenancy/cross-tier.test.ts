import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { env } from "cloudflare:test";
import { acmeEnterprise, beta, connectAsIdentity, firstCustomerAndProduct } from "./fixtures";

describe("cross-tenant across the shared/dedicated boundary", () => {
	it("the dedicated company can't see or touch the shared company's orders", async () => {
		const sharedPool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
		const enterprisePool = new Pool({ connectionString: env.HYPERDRIVE_ENTERPRISE_ACME.connectionString });
		try {
			const betaIds = await firstCustomerAndProduct(sharedPool, beta.tenant);
			const enterpriseIds = await firstCustomerAndProduct(enterprisePool, acmeEnterprise.tenant);

			const enterpriseClient = await connectAsIdentity(acmeEnterprise);

			const listResult = await enterpriseClient.callTool({
				name: "list_orders",
				arguments: { customerId: betaIds.customerId, limit: 50 },
			});
			expect(listResult.isError).toBeFalsy();
			expect((listResult.structuredContent as { orders: unknown[] }).orders).toEqual([]);

			const createResult = await enterpriseClient.callTool({
				name: "create_order",
				arguments: { customerId: betaIds.customerId, items: [{ productId: enterpriseIds.productId, quantity: 1 }] },
			});
			expect(createResult.isError).toBe(true);
			expect((createResult.content as Array<{ text: string }>)[0].text).toBe(`Customer ${betaIds.customerId} was not found.`);
		} finally {
			await sharedPool.end().catch(() => {});
			await enterprisePool.end().catch(() => {});
		}
	});

	it("the shared company can't see or touch the dedicated company's orders", async () => {
		const sharedPool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
		const enterprisePool = new Pool({ connectionString: env.HYPERDRIVE_ENTERPRISE_ACME.connectionString });
		try {
			const betaIds = await firstCustomerAndProduct(sharedPool, beta.tenant);
			const enterpriseIds = await firstCustomerAndProduct(enterprisePool, acmeEnterprise.tenant);

			const betaClient = await connectAsIdentity(beta);

			const listResult = await betaClient.callTool({
				name: "list_orders",
				arguments: { customerId: enterpriseIds.customerId, limit: 50 },
			});
			expect(listResult.isError).toBeFalsy();
			expect((listResult.structuredContent as { orders: unknown[] }).orders).toEqual([]);

			const createResult = await betaClient.callTool({
				name: "create_order",
				arguments: { customerId: enterpriseIds.customerId, items: [{ productId: betaIds.productId, quantity: 1 }] },
			});
			expect(createResult.isError).toBe(true);
			expect((createResult.content as Array<{ text: string }>)[0].text).toBe(`Customer ${enterpriseIds.customerId} was not found.`);
		} finally {
			await sharedPool.end().catch(() => {});
			await enterprisePool.end().catch(() => {});
		}
	});
});