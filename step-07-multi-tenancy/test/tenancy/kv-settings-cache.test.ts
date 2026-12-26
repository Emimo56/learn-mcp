import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { acme, beta, connectAsIdentity } from "./fixtures";
import { tenantKey } from "../../src/tenant";

describe("the company-settings KV cache never crosses tenants", () => {
	it("each company's cached settings are keyed by its own verified identity, never crossable", async () => {
		const acmeSettings = { currency: "USD", fiscalYearStart: 1, salesThreshold: 1000 };
		const betaSettings = { currency: "EUR", fiscalYearStart: 4, salesThreshold: 5000 };

		await env.SETTINGS_KV.put(tenantKey({ orgId: acme.tenant }, "settings"), JSON.stringify(acmeSettings), { expirationTtl: 60 });
		await env.SETTINGS_KV.put(tenantKey({ orgId: beta.tenant }, "settings"), JSON.stringify(betaSettings), { expirationTtl: 60 });

		try {
			const acmeClient = await connectAsIdentity(acme);
			const acmeResult = await acmeClient.callTool({ name: "get_company_settings", arguments: {} });
			expect(acmeResult.isError).toBeFalsy();
			expect(acmeResult.structuredContent).toEqual(acmeSettings);

			const betaClient = await connectAsIdentity(beta);
			const betaResult = await betaClient.callTool({ name: "get_company_settings", arguments: {} });
			expect(betaResult.isError).toBeFalsy();
			expect(betaResult.structuredContent).toEqual(betaSettings);
		} finally {
			// Clean up so this doesn't leak a stale cached value into another test/run.
			await env.SETTINGS_KV.delete(tenantKey({ orgId: acme.tenant }, "settings"));
			await env.SETTINGS_KV.delete(tenantKey({ orgId: beta.tenant }, "settings"));
		}
	});
});
