import { and, lt, notLike } from 'drizzle-orm';
import type { Db } from '$lib/server/db/client';
import { authOauthAccessToken, authVerification } from '$lib/server/db/auth-schema';

/**
 * deletes what the OpenID provider left that admits nothing: access tokens past their expiry,
 * which nothing this site serves reads anyway (./provider-plugins.ts), and every expired
 * `auth_verification` row whose identifier does not start `reset-password:`, which on this site is
 * an authorization code no exchange spent. a reset link keeps its own deletes (./reset-links.ts).
 * run with the hourly sweeps in `CRON_RUNS` (src/cron-runs.ts). one batch, and never rejects.
 */
export async function sweepProviderLeftovers(db: Db, now = new Date()): Promise<void> {
	try {
		await db.batch([
			db.delete(authOauthAccessToken).where(lt(authOauthAccessToken.accessTokenExpiresAt, now)),
			db
				.delete(authVerification)
				.where(
					and(
						lt(authVerification.expiresAt, now),
						notLike(authVerification.identifier, 'reset-password:%')
					)
				)
		]);
	} catch (e) {
		console.error('sweeping expired OpenID access tokens and authorization codes failed:', e);
	}
}
