import type { Pool, PoolClient } from "pg";
import { getPool } from './db'

export async function forTenant<T>(
	pool: Pool,
	orgId: string,
	fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
		const result = await fn(client);
		await client.query("COMMIT");
		return result;
	} catch (err) {
		await client.query("ROLLBACK").catch(() => {});
		throw err;
	} finally {
		client.release();
	}
}

	export type TenantContext = {
		orgId: string;
		userId: string;
		role: string;
		tier: "shared" | "dedicated";
	};

/**
 * Resolves who this request is for and what it may do, from a verified
 * token's claims. The company (orgId) and user come from the token; the
 * role is re-read from the membership table on every call, so a removed
 * member or a demoted admin never runs on a stale, token-issued role.
 */

export function tenantKey(ctx: { orgId: string }, ...parts: string[]): string {
  return ["org", ctx.orgId, ...parts].join(":");
}
//a function that takes a TenantContext and any number of string parts, and joins them into one KV-style key prefixed by the org
export async function resolveTenant(
	authDb: D1Database,
	claims: { userId: string; orgId: string}): Promise<TenantContext | null>{

		const membership = await authDb
			.prepare("SELECT role FROM member WHERE organizationId = ? AND userId = ?")
			.bind(claims.orgId, claims.userId)
			.first<{ role: string}>();

		if(!membership){
			return null;
		}

		return { orgId: claims.orgId, userId: claims.userId, role: membership.role, tier: "shared" };
	}

//tenantObjectName, which names a Durable Object scoped to one user within one company
export function tenantObjectName(ctx: TenantContext): string {
	return `org:${ctx.orgId}:user:${ctx.userId}`;
}

//TenantEnvelope type — the shape every future queue message, Workflow param, task and event will carry:
export type TenantEnvelope = {
	orgId: string;
	userId: string;
	requestId: string;
};

type TenantRouterEnv = {
	HYPERDRIVE?: {connectionString: string};
	[bindingName: string]: unknown;
}

export async function getPoolForOrg(env: TenantRouterEnv, orgId: string): Promise<Pool> {
	const metadataPool = getPool(env);
	const { rows } = await metadataPool.query<{database_binding_name: string}>
		( "SELECT database_binding_name FROM tenants WHERE org_id = $1", [orgId],);

	const row = rows[0];
	if(!row){
		throw new Error(`No tenants row for org "${orgId}" - it must be seeded before it can be routed`);
	} 
	const binding = env[row.database_binding_name] as {
		connectionString?: string} | undefined;
	
	if(!binding?.connectionString){
		throw new Error(`Binding "${row.database_binding_name}" for org "${orgId}" is not configured.`);
	 }
	return getPool({ HYPERDRIVE: binding as {connectionString: string}})
}


























	