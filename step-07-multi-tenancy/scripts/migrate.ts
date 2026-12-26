import { applyMigrations } from "./migrate-lib";

async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) {
		throw new Error("DATABASE_URL is not set. Check your .dev.vars file");
	}
	await applyMigrations(databaseUrl);
}

main();