import { eq, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { Db } from '$lib/server/db/client';
import { authPlatformClient } from '$lib/server/db/auth-schema';

// Better Giving's OpenID Connect client at a hosted site, as provisioning hands it over
// (`runProvision` in ../provision.ts): an id, a secret and Better Giving's origin. the secret is
// kept as its SHA-256 and never again as itself, so nothing this deployment stores, prints or
// answers carries it. one row, overwritten by each provisioning, so the client a new one replaces
// fails the token endpoint's check from that write on.

/** where Better Giving receives the code, under its own origin. the one redirect the client may use. */
export const PLATFORM_CALLBACK_PATH = '/auth/site/callback';

const ROW_ID = 'default';

/** the client as the provider checks it. */
export type PlatformClient = {
	readonly clientId: string;
	/** `hashClientSecret` of the secret Better Giving holds. */
	readonly secretHash: string;
	/** `<Better Giving's origin>/auth/site/callback`, compared byte for byte. */
	readonly redirectUri: string;
};

/** what provisioning is handed. */
export type PlatformClientInput = {
	readonly platformUrl: string;
	readonly clientId: string;
	readonly clientSecret: string;
};

/** the hex SHA-256 the row stores and the token endpoint compares a presented secret by. */
export async function hashClientSecret(secret: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Better Giving's origin from what provisioning was given, or `null` where it names no https one. */
export function platformOrigin(value: string): string | null {
	const url = URL.parse(value.trim());
	return url?.protocol === 'https:' ? url.origin : null;
}

/**
 * the statement that makes `input` the client, replacing any before it, for the caller's `batch()`.
 * the caller has checked `platformOrigin` and that the id and secret are not blank. wrapped,
 * because a drizzle statement is a thenable an `async` function would run on return.
 */
export async function platformClientStatement(
	db: Db,
	input: PlatformClientInput,
	now: Date
): Promise<{ readonly statement: BatchItem<'sqlite'> }> {
	const row = {
		clientId: input.clientId,
		secretHash: await hashClientSecret(input.clientSecret),
		platformUrl: platformOrigin(input.platformUrl) ?? input.platformUrl,
		createdAt: now
	};
	const statement = db
		.insert(authPlatformClient)
		.values({ id: ROW_ID, ...row })
		.onConflictDoUpdate({
			target: authPlatformClient.id,
			set: {
				clientId: sql`excluded.client_id`,
				secretHash: sql`excluded.secret_hash`,
				platformUrl: sql`excluded.platform_url`,
				createdAt: sql`excluded.created_at`
			}
		});
	return { statement };
}

/** the client provisioning stored, or `null` where none was. */
export async function readPlatformClient(db: Db): Promise<PlatformClient | null> {
	const [row] = await db
		.select()
		.from(authPlatformClient)
		.where(eq(authPlatformClient.id, ROW_ID))
		.limit(1);
	if (row === undefined) return null;
	return {
		clientId: row.clientId,
		secretHash: row.secretHash,
		redirectUri: `${row.platformUrl}${PLATFORM_CALLBACK_PATH}`
	};
}
