import { env } from "cloudflare:test";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

describe("step06_connector role", () => {
	it("cannot bypass row-level security", async () => {
		const pool = new Pool({ connectionString: env.CONNECTOR_DATABASE_URL });
		try {
			const { rows } = await pool.query<{ rolbypassrls: boolean }>(
				"SELECT rolbypassrls FROM pg_roles WHERE rolname = $1",
				["step06_connector"],
			);

			expect(rows).toHaveLength(1);
			expect(rows[0].rolbypassrls).toBe(false);
		} finally {
			// pg-cloudflare's socket close can race the pool shutdown and throw
			// a harmless "socket has been closed" rejection after the query
			// has already finished; swallow it so it doesn't look like a failure.
			await pool.end().catch(() => {});
		}
	});
});
