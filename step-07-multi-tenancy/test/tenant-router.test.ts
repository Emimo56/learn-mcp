import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { getPool } from "../src/db";
import { getPoolForOrg } from "../src/tenant";
import indexSource from "../src/index.ts?raw";

describe("getPoolForOrg", () => {
	it("routes a shared-tier company to the same pool as getPool(env)", async () => {
		const sharedPool = getPool(env);
		const routedPool = await getPoolForOrg(env, "org-acme-matrix");
		expect(routedPool).toBe(sharedPool);
	});

	it("routes the dedicated-tier company to a different pool that actually connects", async () => {
		const sharedPool = getPool(env);
		const dedicatedPool = await getPoolForOrg(env, "org-acme-enterprise");
		expect(dedicatedPool).not.toBe(sharedPool);

		const { rows } = await dedicatedPool.query("SELECT 1 AS ok");
		expect(rows[0].ok).toBe(1);
	});
});

describe("tool code never checks company tier", () => {
	it("src/index.ts never references tier, 'shared', or 'dedicated'", () => {
		expect(indexSource).not.toMatch(/\btier\b/);
		expect(indexSource).not.toMatch(/['"]shared['"]/);
		expect(indexSource).not.toMatch(/['"]dedicated['"]/);
	});
});