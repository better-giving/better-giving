import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Db } from '../db/client';
import { type ConnectorKey, connectorCode, connectorKey, photoLink } from '../db/schema';

// the connector's key, the code that becomes it, and the end of both. a key is minted only here,
// by `redeemCode` for a code the Allow screen issued (`issueCode`) within the last `CODE_TTL_MS`,
// or by `setupKeyInsert` for the one key a self-hosted deployment's own setup hands its hosting
// layer once. a hosted site's setup key is Better Giving's, minted there and sent with
// provisioning, and `setupKeyInsert` stores its hash and mints none. the code is single-use, so a
// code intercepted after the connector redeemed it is worth nothing.
// every value is stored as its SHA-256 and compared by that hash, so nothing read out of the
// database admits a request. a key ends by Disconnect, by the connector letting it go,
// or by the hourly sweep once it has gone `IDLE_KEY_REVOKE_MS` unused: the connector drops a chat's
// connection when its refresh token lapses after the same ninety days, and a key it no longer holds
// would otherwise stay live, and listed as connected, forever. the setup key is the exception to the
// sweep, since no chat holds it and nothing lapses it.

/** how long an Allow's code waits to be redeemed. */
export const CODE_TTL_MS = 10 * 60_000;

/** every connector key: `bgc_` and 43 base64url characters, 256 bits. */
export const CONNECTOR_KEY_SHAPE = /^bgc_[A-Za-z0-9_-]{43}$/;

/** every code the Allow screen issues: 43 base64url characters. */
const CODE_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** the lowercase hex SHA-256 of `value`. */
export function hashOf(value: string): string {
	return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 32 random bytes as unpadded base64url. */
export function randomToken(): string {
	return randomBytes(32).toString('base64url');
}

/** a code for the connector to redeem, issued by the Allow press of the staff member `allowedBy`. */
export async function issueCode(db: Db, allowedBy: string, now = new Date()): Promise<string> {
	const code = randomToken();
	await db.insert(connectorCode).values({
		codeHash: hashOf(code),
		allowedBy,
		createdAt: now,
		expiresAt: new Date(now.getTime() + CODE_TTL_MS)
	});
	return code;
}

/** a key minted for a redeemed code: the plaintext, which nothing gives again, and its row id. */
export type MintedConnectorKey = { readonly id: string; readonly key: string };

/**
 * `code` redeemed for a new key, or `null` for a code that is not one the Allow screen issued, was
 * redeemed already, or has expired. the take and the mint are one batch: the key is inserted from
 * the code row while it is still unspent, then the code is spent, so two redemptions racing on one
 * code mint one key between them, and a mint that fails leaves the code unspent.
 */
export async function redeemCode(
	db: Db,
	code: string,
	now = new Date()
): Promise<MintedConnectorKey | null> {
	if (!CODE_SHAPE.test(code)) return null;
	const key = `bgc_${randomToken()}`;
	const unspent = and(
		eq(connectorCode.codeHash, hashOf(code)),
		isNull(connectorCode.usedAt),
		gt(connectorCode.expiresAt, now)
	);
	// every column of `connectorKey`, in its order: an insert from a select takes no defaults.
	const minted = db
		.select({
			id: sql<string>`${uuidv7()}`.as('id'),
			keyHash: sql<string>`${hashOf(key)}`.as('key_hash'),
			prefix: sql<string>`${key.slice(0, 8)}`.as('prefix'),
			lastFour: sql<string>`${key.slice(-4)}`.as('last_four'),
			allowedBy: connectorCode.allowedBy,
			createdAt: sql<number>`${now.getTime()}`.as('created_at'),
			lastUsedAt: sql`null`.as('last_used_at'),
			revokedAt: sql`null`.as('revoked_at'),
			revokedBy: sql`null`.as('revoked_by')
		})
		.from(connectorCode)
		.where(unspent);
	const [inserted] = await db.batch([
		db.insert(connectorKey).select(minted).returning({ id: connectorKey.id }),
		db.update(connectorCode).set({ usedAt: now }).where(unspent)
	]);
	const [row] = inserted;
	return row ? { id: row.id, key } : null;
}

/**
 * the `allowedBy` of the one key a deployment's setup mints (`pnpm db:provision`,
 * `scripts/provision.ts`) instead of an Allow press. it is no staff id, and it is what keeps the
 * idle sweep from revoking it: nobody pressed Allow, and a hosting layer's connection to a quiet
 * organisation is not one that has been forgotten.
 */
export const SETUP_KEY_ALLOWED_BY = 'setup';

/**
 * the insert of a setup key, unexecuted for the caller's `batch()`, and the plaintext it stores the
 * hash of. the same columns `redeemCode` writes, from no code: the caller is the deployment's own
 * command, which holds no Allow code and no staff session. nothing reads the plaintext back.
 * `sent` is the key Better Giving minted for a hosted site, stored in place of a new one; the
 * caller has held it to `CONNECTOR_KEY_SHAPE`.
 */
export function setupKeyInsert(db: Db, now: Date, sent?: string) {
	const key = sent ?? `bgc_${randomToken()}`;
	const id = uuidv7();
	return {
		id,
		key,
		statement: db.insert(connectorKey).values({
			id,
			keyHash: hashOf(key),
			prefix: key.slice(0, 8),
			lastFour: key.slice(-4),
			allowedBy: SETUP_KEY_ALLOWED_BY,
			createdAt: now
		})
	};
}

/** a connection a setup minted that still admits, as Integrations lists it; `null` for none. */
export async function readSetupKey(db: Db): Promise<ListedConnection | null> {
	const [row] = await db
		.select(LISTED_COLUMNS)
		.from(connectorKey)
		.where(and(eq(connectorKey.allowedBy, SETUP_KEY_ALLOWED_BY), isNull(connectorKey.revokedAt)))
		.orderBy(desc(connectorKey.createdAt), desc(connectorKey.id))
		.limit(1);
	return row ?? null;
}

/**
 * where `sent` already stands: `live` when it is the live setup key, `taken` when its hash is on any
 * other row, revoked ones included, since `connector_key_key_hash_idx` in ../db/schema.ts is unique
 * across them and refuses its insert; `new` otherwise.
 */
export async function sentKeyStanding(db: Db, sent: string): Promise<'live' | 'taken' | 'new'> {
	const [row] = await db
		.select({ allowedBy: connectorKey.allowedBy, revokedAt: connectorKey.revokedAt })
		.from(connectorKey)
		.where(eq(connectorKey.keyHash, hashOf(sent)))
		.limit(1);
	if (row === undefined) return 'new';
	return row.allowedBy === SETUP_KEY_ALLOWED_BY && row.revokedAt === null ? 'live' : 'taken';
}

/**
 * revokes every live setup key, ends the photo links they handed out, and mints one, in one batch
 * that names the live keys by predicate rather than by a read ahead of it: a failure leaves the old
 * key admitting, and of two rotates that overlap, the later batch revokes the earlier one's key, so
 * exactly one stays live. `revokedBy` is `dashboard` here as a fixed label: the column holds only
 * `dashboard` or `connector`, and a rotate is run from a terminal, not the dashboard. `sent` is
 * Better Giving's key for a hosted site, put in place as `setupKeyInsert` stores it.
 */
export async function rotateSetupKey(
	db: Db,
	now = new Date(),
	sent?: string
): Promise<MintedConnectorKey> {
	const liveSetupKey = and(
		eq(connectorKey.allowedBy, SETUP_KEY_ALLOWED_BY),
		isNull(connectorKey.revokedAt)
	);
	const minted = setupKeyInsert(db, now, sent);
	await db.batch([
		// the links first: once the key is revoked, `liveSetupKey` no longer names it.
		db
			.update(photoLink)
			.set({ usedAt: now })
			.where(
				and(
					isNull(photoLink.usedAt),
					inArray(
						photoLink.connectorKeyId,
						db.select({ id: connectorKey.id }).from(connectorKey).where(liveSetupKey)
					)
				)
			),
		db.update(connectorKey).set({ revokedAt: now, revokedBy: 'dashboard' }).where(liveSetupKey),
		minted.statement
	]);
	return { id: minted.id, key: minted.key };
}

/** the live connector key `presented` is, or `null` for any value that is not one. */
export async function findLiveKey(db: Db, presented: string): Promise<ConnectorKey | null> {
	if (!CONNECTOR_KEY_SHAPE.test(presented)) return null;
	const [row] = await db
		.select()
		.from(connectorKey)
		.where(and(eq(connectorKey.keyHash, hashOf(presented)), isNull(connectorKey.revokedAt)));
	return row ?? null;
}

/**
 * revokes the key `id` — Disconnect on the dashboard, or the connector letting its own key go — and
 * ends every photo link it handed out. `false` when there is no such live key.
 */
export async function revokeConnectorKey(
	db: Db,
	id: string,
	by: 'dashboard' | 'connector',
	now = new Date()
): Promise<boolean> {
	const [revoked] = await db.batch(revokeStatements(db, id, by, now));
	return revoked.length > 0;
}

/** the two statements that end the key `id`: the key itself, then the photo links it handed out. */
function revokeStatements(db: Db, id: string, by: 'dashboard' | 'connector', now: Date) {
	return [
		db
			.update(connectorKey)
			.set({ revokedAt: now, revokedBy: by })
			.where(and(eq(connectorKey.id, id), isNull(connectorKey.revokedAt)))
			.returning({ id: connectorKey.id }),
		db
			.update(photoLink)
			.set({ usedAt: now })
			.where(and(eq(photoLink.connectorKeyId, id), isNull(photoLink.usedAt)))
	] as const;
}

/** a connection as Integrations lists it. */
export type ListedConnection = Pick<
	ConnectorKey,
	'id' | 'prefix' | 'lastFour' | 'allowedBy' | 'createdAt' | 'lastUsedAt'
>;

const LISTED_COLUMNS = {
	id: connectorKey.id,
	prefix: connectorKey.prefix,
	lastFour: connectorKey.lastFour,
	allowedBy: connectorKey.allowedBy,
	createdAt: connectorKey.createdAt,
	lastUsedAt: connectorKey.lastUsedAt
} satisfies Record<keyof ListedConnection, unknown>;

/** every live connection, newest first. */
export async function listConnections(db: Db): Promise<ListedConnection[]> {
	return db
		.select(LISTED_COLUMNS)
		.from(connectorKey)
		.where(isNull(connectorKey.revokedAt))
		.orderBy(desc(connectorKey.createdAt), desc(connectorKey.id));
}

const LAST_USED_WINDOW_MS = 60_000;

/** records that `key` was used, at most once a minute, and never rejects. */
export async function touchConnectorKey(db: Db, key: ConnectorKey, now = new Date()) {
	const staleBefore = new Date(now.getTime() - LAST_USED_WINDOW_MS);
	if (key.lastUsedAt !== null && key.lastUsedAt >= staleBefore) return;
	try {
		await db
			.update(connectorKey)
			.set({ lastUsedAt: now })
			.where(
				and(
					eq(connectorKey.id, key.id),
					or(isNull(connectorKey.lastUsedAt), lt(connectorKey.lastUsedAt, staleBefore))
				)
			);
	} catch (e) {
		console.error(`recording when connector key ${key.id} was last used failed:`, e);
	}
}

/** how long a spent or expired code or photo link is kept before the sweep deletes it. */
export const LEFTOVER_KEEP_MS = 24 * 60 * 60_000;

/** how long a revoked key's row is kept, as the trail of who allowed it and when it was cut. */
export const REVOKED_KEY_KEEP_MS = 30 * 24 * 60 * 60_000;

/** how long a live key goes unused, from its last use or else its minting, before the sweep revokes it. */
export const IDLE_KEY_REVOKE_MS = 90 * 24 * 60 * 60_000;

/**
 * revokes, as `connector`, every live key unused for `IDLE_KEY_REVOKE_MS` and ends the photo links it
 * handed out, as `revokeConnectorKey` does; then deletes codes and photo links that have been spent
 * or expired for `LEFTOVER_KEEP_MS`, and keys revoked for `REVOKED_KEY_KEEP_MS`: none admits
 * anything, and the rows are only a trail. an idle key revoked here is deleted by a later sweep, a
 * month on. `touchConnectorKey` records use at most once a minute, which is nothing against ninety
 * days. one batch, and never rejects.
 */
export async function sweepConnectorLeftovers(db: Db, now = new Date()): Promise<void> {
	const before = new Date(now.getTime() - LEFTOVER_KEEP_MS);
	const revokedBefore = new Date(now.getTime() - REVOKED_KEY_KEEP_MS);
	const idleBefore = new Date(now.getTime() - IDLE_KEY_REVOKE_MS);
	const idle = and(
		isNull(connectorKey.revokedAt),
		// the setup key is the hosting layer's own and never idle: it is revoked by a rotate or a Disconnect.
		ne(connectorKey.allowedBy, SETUP_KEY_ALLOWED_BY),
		or(
			lt(connectorKey.lastUsedAt, idleBefore),
			and(isNull(connectorKey.lastUsedAt), lt(connectorKey.createdAt, idleBefore))
		)
	);
	try {
		await db.batch([
			// the links first: once the key is revoked, `idle` no longer names it.
			db
				.update(photoLink)
				.set({ usedAt: now })
				.where(
					and(
						isNull(photoLink.usedAt),
						inArray(
							photoLink.connectorKeyId,
							db.select({ id: connectorKey.id }).from(connectorKey).where(idle)
						)
					)
				),
			db.update(connectorKey).set({ revokedAt: now, revokedBy: 'connector' }).where(idle),
			db
				.delete(connectorCode)
				.where(or(lt(connectorCode.expiresAt, before), lt(connectorCode.usedAt, before))),
			db.delete(photoLink).where(or(lt(photoLink.expiresAt, before), lt(photoLink.usedAt, before))),
			// a swept key's links go before it, whatever their age: their foreign key is `NO ACTION`.
			db
				.delete(photoLink)
				.where(
					inArray(
						photoLink.connectorKeyId,
						db
							.select({ id: connectorKey.id })
							.from(connectorKey)
							.where(lt(connectorKey.revokedAt, revokedBefore))
					)
				),
			db.delete(connectorKey).where(lt(connectorKey.revokedAt, revokedBefore))
		]);
	} catch (e) {
		console.error(
			'sweeping idle connector keys, spent codes, photo links and revoked keys failed:',
			e
		);
	}
}
