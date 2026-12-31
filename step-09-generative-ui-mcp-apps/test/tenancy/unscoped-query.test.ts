import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { env } from "cloudflare:test";
import { acme, beta } from "./fixtures";
import { forTenant } from "../../src/tenant";

describe("RLS alone blocks a query with no WHERE clause at all", () => {
	it("a totally unscoped SELECT still returns only the current company's rows", async () => {
		const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString });
		try {
			// No "WHERE org_id = ..." anywhere in this query — RLS is the only thing
			// that could possibly be filtering these rows by company.
			const acmeRows = await forTenant(pool, acme.tenant, (client) =>
				client.query<{ org_id: string }>("SELECT org_id FROM customers"));
			expect(acmeRows.rows.length).toBeGreaterThan(0);
			expect(acmeRows.rows.every((r) => r.org_id === acme.tenant)).toBe(true);

			// Same pooled connection, right after — proving forTenant() resets the
			// company per transaction instead of leaking acme's setting into this one.
			const betaRows = await forTenant(pool, beta.tenant, (client) =>
				client.query<{ org_id: string }>("SELECT org_id FROM customers"));
			expect(betaRows.rows.length).toBeGreaterThan(0);
			expect(betaRows.rows.every((r) => r.org_id === beta.tenant)).toBe(true);
		} finally {
			await pool.end().catch(() => {});
		}
	});
});
