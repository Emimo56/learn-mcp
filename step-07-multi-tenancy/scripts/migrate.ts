import { Pool } from "pg";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";


async function main() {
  //process.env.DATABASE_URL — this is where the --env-file=.dev.vars flag we added lands the value. The if (!databaseUrl) throw is a guard: fail loudly and immediately if someone runs this without the env file wired up, instead of pg giving a confusing connection error later.
  const databaseUrl = process.env.DATABASE_URL;
  if(!databaseUrl){
    throw new Error("DATABASE_URL is not set. Check your .dev.vars file");
  }
  //new Pool({ connectionString: databaseUrl }) — a plain, short-lived pool, just for this script's run
  const pool = new Pool({ connectionString: databaseUrl});

  //CREATE TABLE IF NOT EXISTS schema_migrations (...) — this is the "memory" table from before. IF NOT EXISTS means running this script again later (after the table already exists) is a no-op here, not an error.
//filename text PRIMARY KEY — the filename itself (e.g. 0001_create_customers.sql) is the key; it's naturally unique, since you'd never have two files with the same name, and it directly answers "has this one run?"
//applied_at timestamptz NOT NULL DEFAULT now() — records when it ran, useful for debugging later, defaults automatically so we don't have to pass it ourselves.
  await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations(
      filename text PRIMARY KEY, 
      applied_at timestamptz NOT NULL DEFAULT now()
      )
  `);


  const files = (await readdir("db/migrations")).filter((f) => f.endsWith(".sql")).sort();

  const {rows: applied} = await pool.query<{filename: string}> (
    "SELECT filename FROM schema_migrations",
  );
  const appliedNames = new Set(applied.map((r) => r.filename));

  for(const file of files){
    if(appliedNames.has(file)){
      console.log(`Skipping ${file} (already applied)` );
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
    } catch(err){
      await client.query("ROLLBACK");
      throw err;
    } finally {
        client.release();
    }
    
  }
  
  
  
  //An open pg.Pool holds live TCP connections, and those active handles keep Node's event loop alive. If we never close the pool, tsx scripts/migrate.ts will run main(), finish the CREATE TABLE just fine... and then just hang — your terminal never gets its prompt back, because Node thinks there's still work pending (the open connections). You'd have to Ctrl+C it manually every single time.

//The fix is pool.end()
  await pool.end();
}
//main(); at the bottom — actually calls the function. Without this, nothing in the file would ever run.
main();