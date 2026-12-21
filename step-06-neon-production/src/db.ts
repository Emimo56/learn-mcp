import { Pool } from "pg";

type DbEnv = {
	HYPERDRIVE?: { connectionString: string };
	DATABASE_URL?: string;
};

let pool: Pool | undefined;

export function getPool(env: DbEnv): Pool {
	if (!pool) {
		// Prefer Hyperdrive's pooled connection; DATABASE_URL is only a
		// fallback for local dev without the binding simulated. The Worker
		// never holds its own raw connection string once Hyperdrive is wired.
		const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
		if (!connectionString) {
			throw new Error("No database connection available: neither HYPERDRIVE nor DATABASE_URL is bound.");
		}

		// No `max` set: pg.Pool defaults to 10 connections, and Neon's free
		// tier caps concurrent connections too. Leaving the default for now;
		// revisit only if real traffic actually hits that ceiling.
		pool = new Pool({ connectionString });
		pool.on("error", (err) => {
			console.error("Unexpected error on idle Neon client", err);
		});
	}
	return pool;
}