import { Pool } from "pg";

type DbEnv = {
	HYPERDRIVE?: { connectionString: string };
	DATABASE_URL?: string;
};

const pools = new Map<string, Pool>();

function getCachedPool(connectionString: string): Pool {
	let pool = pools.get(connectionString);
	if(!pool) {
		pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
		pool.on("error", (err) => {
			console.error("Unexpected error on idle Neon client", err);
		});
		pools.set(connectionString, pool);
	}
	return pool;
}

export function getPool(env: DbEnv): Pool {
		const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
		if (!connectionString) {
			throw new Error("No database connection available: neither HYPERDRIVE nor DATABASE_URL is bound.");
		}
	return getCachedPool(connectionString);
}