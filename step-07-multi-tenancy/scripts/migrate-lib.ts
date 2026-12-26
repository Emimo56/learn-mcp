import { Pool } from "pg";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export async function applyMigrations(databaseUrl: string): Promise<void> {
	const pool = new Pool({ connectionString: databaseUrl });

	await pool.query(`
		CREATE TABLE IF NOT EXISTS schema_migrations(
		filename text PRIMARY KEY,
		applied_at timestamptz NOT NULL DEFAULT now()
		)
	`);

	const files = (await readdir("db/migrations")).filter((f) => f.endsWith(".sql")).sort();

	const { rows: applied } = await pool.query<{ filename: string }>(
		"SELECT filename FROM schema_migrations",
	);
	const appliedNames = new Set(applied.map((r) => r.filename));

	for (const file of files) {
		if (appliedNames.has(file)) {
			console.log(`Skipping ${file} (already applied)`);
			continue;
		}

		const sql = await readFile(join("db/migrations", file), "utf8");
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(sql);
			await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
			await client.query("COMMIT");
			console.log(`Applied ${file}`);
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		} finally {
			client.release();
		}
	}

	await pool.end();
}