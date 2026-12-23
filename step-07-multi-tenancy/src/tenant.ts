import type { Pool, PoolClient } from "pg";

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