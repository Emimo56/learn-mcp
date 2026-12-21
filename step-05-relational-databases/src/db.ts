import { Pool } from "pg";

let pool: Pool | undefined;

export function getPool(databaseUrl: string): Pool {
	if (!pool) {
		// No `max` set: pg.Pool defaults to 10 connections, and Neon's free
		// tier caps concurrent connections too. Leaving the default for now;
		// revisit only if real traffic actually hits that ceiling.
		pool = new Pool({ connectionString: databaseUrl }); 
		pool.on("error", (err) =>{
			console.error("Unexpected errro on idle Neon Client");
		})
	}
	return pool;
}