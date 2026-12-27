import { describe, expect, it } from "vitest";
import { acme, beta, connectAsIdentity } from "./fixtures";

describe("a forged pagination cursor can't cross tenants", () => {
	it("feeding another company's real cursor into list_orders never returns their data", async () => {
		const betaClient = await connectAsIdentity(beta);
		const betaFirstPage = await betaClient.callTool({ name: "list_orders", arguments: { limit: 1 } });
		expect(betaFirstPage.isError).toBeFalsy();
		const betaOrders = (betaFirstPage.structuredContent as { orders: Array<{ orderId: string; orderDate: string }> }).orders;
		expect(betaOrders.length).toBeGreaterThan(0);
		const betaOrder = betaOrders[0];

		// Build the exact cursor list_orders itself would build from beta's own
		// row — nothing stops anyone from reconstructing this: it's plain
		// base64 JSON, not signed or opaque to the caller.
		const forgedCursor = btoa(JSON.stringify({ date: betaOrder.orderDate, id: betaOrder.orderId }));

		const acmeClient = await connectAsIdentity(acme);
		const acmeResult = await acmeClient.callTool({
			name: "list_orders",
			arguments: { cursor: forgedCursor, limit: 50 },
		});

		// The cursor is accepted (it's valid JSON — forging it isn't an error
		// in itself), but it can only ever skip ahead within acme's own rows.
		expect(acmeResult.isError).toBeFalsy();
		const acmeOrders = (acmeResult.structuredContent as { orders: Array<{ orderId: string }> }).orders;
		expect(acmeOrders.every((o) => o.orderId !== betaOrder.orderId)).toBe(true);
	});
});
