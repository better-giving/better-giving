import { and, exists, gt, isNull, lte, type SQL, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { Db } from '../db/client';
import { authMemberInvitation } from '../db/auth-schema';

// what every change to a hosted site's member list writes beside it, for the fiscal sponsor
// (./members-send.ts sends it): the statements a change puts in its own `batch()`, so the version
// and the owed snapshot commit with the change or not at all (AGENTS.md → Ledger, gifts, and
// schema: multi-row writes go in one atomic `batch()`).
//
// a change is an invitation sent, a member or invitation removed, an invitation redeemed, a role
// changed, and provisioning's first team. the tables are `member_list` and
// `member_snapshot_outbox` (../db/schema.ts), and the second's insert is what rings the `members`
// group (`GROUPS_OF_TABLE` in ../background/doorbell.ts).

/** the one row each of the two tables holds. */
export const MEMBERS_ROW = 'members';

/**
 * the daily sweep's change: an invitation that ran out since the list last changed. an invitation
 * expiring is no write, but the list sent drops it, so the sweep (`createJobs` in
 * ../background/jobs.ts) counts it as one — once, since the change it writes is dated after the
 * expiry — and the sponsor stops listing an address whose link is dead.
 */
export async function expiredInvitationsChanged(db: Db, now: Date): Promise<void> {
	const listChangedAt = sql`(select updated_at from member_list where id = ${MEMBERS_ROW})`;
	await db.batch(
		memberListChanged(db, {
			sponsored: true,
			now,
			onlyIf: exists(
				db
					.select({ id: authMemberInvitation.id })
					.from(authMemberInvitation)
					.where(
						and(
							isNull(authMemberInvitation.acceptedAt),
							isNull(authMemberInvitation.revokedAt),
							lte(authMemberInvitation.expiresAt, now),
							gt(authMemberInvitation.expiresAt, listChangedAt)
						)
					)
			)
		})
	);
}

/**
 * the statements for one change, in the order they run: where the site has a sponsor key
 * (`sponsored`, which is off unless a caller says the site has one), the one owed snapshot written
 * or replaced and due now, and then the list's version up by one. a replacement gives back any
 * lease on the row and clears its failures, so the send that held the old row lands nothing and the
 * next one carries this change. a site with no key writes only the version, so a key added later
 * still sends a version above any the sponsor holds.
 *
 * the owed row's version is the list's plus one, read before the version rises, so neither
 * statement reads what the other wrote and `onlyIf` is evaluated against the same state by both.
 *
 * `onlyIf` is a condition both statements read alike, so a guarded write that matches nothing
 * leaves the version where it was. where it tests the state before the change (a removal, a role
 * change, a revoke, a redeem) the statements go in the batch *before* the change; where it tests
 * the state after (an invite the take-back may undo) they go after. both statements are written as
 * an `insert … select … where`, which sqlite needs the `where` to parse an upsert after.
 */
export function memberListChanged(
	db: Db,
	input: {
		readonly sponsored?: boolean | undefined;
		readonly now: Date;
		readonly onlyIf?: SQL | undefined;
	}
): readonly [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]] {
	const at = input.now.getTime();
	const where = input.onlyIf ?? sql`1`;
	const version = db.run(sql`
		insert into member_list (id, version, updated_at)
		select ${MEMBERS_ROW}, 1, ${at} where ${where}
		on conflict (id) do update set version = member_list.version + 1, updated_at = excluded.updated_at`);
	if (!input.sponsored) return [version];

	return [
		db.run(sql`
			insert into member_snapshot_outbox (id, version, next_attempt_at, updated_at)
			select ${MEMBERS_ROW}, coalesce((select version from member_list where id = ${MEMBERS_ROW}), 0) + 1, ${at}, ${at} where ${where}
			on conflict (id) do update set
				version = excluded.version, status = 'pending', attempts = 0,
				next_attempt_at = excluded.next_attempt_at, leased_until = null, last_error = null,
				updated_at = excluded.updated_at`),
		version
	];
}
