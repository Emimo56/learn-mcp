import { readFileSync } from "node:fs";

// Catches what the data-matrix test structurally cannot: a query against a
// business table that never mentions org_id, and would leak data the moment
// RLS is ever misconfigured, bypassed, or removed — even though today, with
// RLS correctly in place, its output looks perfectly correct.
const source = readFileSync("src/index.ts", "utf8");
const sqlStrings = [...source.matchAll(/sql:\s*`([^`]*)`/g)].map((m) => m[1]);

const missing = sqlStrings.filter((sql) => !/org_id\s*=\s*\$1/.test(sql));

if (missing.length > 0) {
	throw new Error(`${missing.length} quer(y/ies) have no org_id filter:\n${missing.join("\n---\n")}`);
}
console.log(`All ${sqlStrings.length} business-table queries filter by org_id.`);