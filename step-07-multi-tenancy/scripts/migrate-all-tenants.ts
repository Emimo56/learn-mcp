import { applyMigrations } from "./migrate-lib";

// One entry per Neon branch that holds a tenant's data — add a new entry
// here whenever task 5's manual steps create another dedicated company's
// branch. envVar must name that branch's owner connection string in
// .dev.vars (migrations need DDL privileges the connector role doesn't have).
const TENANT_DATABASES: { label: string; envVar: string }[] = [
	{ label: "shared (step-07)", envVar: "DATABASE_URL" },
	{ label: "org-acme-enterprise (step-07-enterprise-acme)", envVar: "DATABASE_URL_ORG_ACME_ENTERPRISE" },
];

async function main() {
	for (const { label, envVar } of TENANT_DATABASES) {
		const databaseUrl = process.env[envVar];
		if (!databaseUrl) {
			throw new Error(`${envVar} is not set for "${label}". Check your .dev.vars file.`);
		}
		console.log(`\n--- Migrating ${label} ---`);
		await applyMigrations(databaseUrl);
	}
}

main();