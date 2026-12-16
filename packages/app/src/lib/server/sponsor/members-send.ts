import { and, eq } from 'drizzle-orm';
import { accessOf } from '../auth/roles';
import { listMembers } from '../auth/members';
import type { Db } from '../db/client';
import { memberList, memberSnapshotOutbox } from '../db/schema';
import { defineOutbox } from '../outbox/lease';
import { putSponsorMembers, type SponsoredMember, TIMEOUT_MS } from '../payments/sponsor';
import { MEMBERS_ROW } from './members-changed';

// the member list, sent to the fiscal sponsor: what reads `member_snapshot_outbox` and `PUT`s the
// list the site holds at that moment (../payments/sponsor.ts `putSponsorMembers`).
//
// **the row says only that a snapshot is owed.** the send reads the version and then the members
// and invitations as they stand, so what goes out is never older than the change that rang it. the
// version is read first: a change landing between the two reads is then in the list but not the
// version, and it replaced the row, so the next send carries a version above this one. read the
// other way round, that next send would carry a version the sponsor already holds and be ignored.
//
// **latest wins.** the lease is ../outbox/lease.ts's: a change that replaces the row gives its lease
// back, so the send holding the old row lands nothing, and the row is deleted only by a send whose
// lease still holds. a row replaced meanwhile stays, and is sent again.
//
// where each answer lands:
//   200 — the row is deleted.
//   401 or 422, and any other 4xx but a 404 or 429 (`refusal` in ../payments/sponsor.ts): the
//        sponsor refused the key or the body, and sending the same list again cannot change that.
//        the refusal is logged and kept in `last_error`, and the row waits a day, or for the next
//        change (which replaces it, due now). it never loops: the sweep and a restart ring it at
//        its due time (../background/run.ts) and no sooner.
//   anything else — a 500, a network fault or a timeout: `attempts` goes up and the row waits out
//        `backoffMs`. it is never given up on, since only the newest list is owed.

/** how long a claimed row is the claiming run's alone, from the time that run started at. */
const LEASE_MS = 2 * 60_000;

/** how long a row the sponsor refused waits: for the next change, or the daily sweep. */
export const REFUSED_WAIT_MS = 24 * 60 * 60_000;

const BACKOFF_FIRST_MS = 60_000;
const BACKOFF_CEILING_MS = 60 * 60_000;

const outbox = defineOutbox({
	table: memberSnapshotOutbox,
	key: { id: memberSnapshotOutbox.id },
	leaseMs: LEASE_MS,
	attemptMs: TIMEOUT_MS,
	lanes: 1
});

/** how long a row that has failed `attempts` times, one or more, waits: doubling from a minute to the ceiling. */
export function backoffMs(attempts: number): number {
	return Math.min(BACKOFF_CEILING_MS, BACKOFF_FIRST_MS * 2 ** (attempts - 1));
}

export type MembersSendDeps = {
	readonly db: Db;
	/** `SPONSOR_API_KEY`, or `null` when sending over a host-authenticated binding. */
	readonly apiKey: string | null;
	readonly fetch: typeof fetch;
};

/** one send run at `now`: the owed snapshot, if one is due, sent and landed. */
export async function sendOwedMembers(deps: MembersSendDeps, now: Date): Promise<void> {
	const { db } = deps;
	const claim = await outbox.claim(db, now, {
		claims: 1,
		returning: { attempts: memberSnapshotOutbox.attempts, version: memberSnapshotOutbox.version },
		set: { updatedAt: now }
	});
	await claim.each(async (row) => {
		const snapshot = await readSnapshot(db, now);
		const sent = await putSponsorMembers({ apiKey: deps.apiKey, fetch: deps.fetch }, snapshot);
		if (sent.ok) {
			// the version as well as the lease, so a row a change replaced is never the one deleted.
			await db
				.delete(memberSnapshotOutbox)
				.where(and(claim.holds(row), eq(memberSnapshotOutbox.version, row.version)));
			return;
		}
		const refused = sent.reason === 'not_configured' || sent.reason === 'invalid_request';
		console.error(
			refused
				? `the sponsor refused the member list at version ${snapshot.version}, so it is not sent again until the next change or tomorrow:`
				: `the member list at version ${snapshot.version} was not sent, and is tried again:`,
			sent.detail
		);
		const attempts = row.attempts + 1;
		await claim.land(row, {
			attempts,
			nextAttemptAt: new Date(now.getTime() + (refused ? REFUSED_WAIT_MS : backoffMs(attempts))),
			lastError: sent.detail,
			updatedAt: now
		});
	});
}

/** when a run could next claim the owed snapshot, or null where none is owed. */
export function nextMembersDue(db: Db): Promise<Date | null> {
	return outbox.nextDue(db);
}

/**
 * the list as it stands: every joined member and every live invitation by the permissions their
 * role grants, and the version it was read at. an address that is both (a redeem that wrote the
 * account and never reached its stamp, ../auth/invitations.ts) is listed once, as the member.
 */
async function readSnapshot(
	db: Db,
	now: Date
): Promise<{ version: number; members: SponsoredMember[] }> {
	const [held] = await db
		.select({ version: memberList.version })
		.from(memberList)
		.where(eq(memberList.id, MEMBERS_ROW));
	const listed = await listMembers(db, now);
	const byAddress = new Map<string, SponsoredMember>();
	for (const row of listed) {
		if (row.invited && byAddress.has(row.email)) continue;
		byAddress.set(row.email, { email: row.email, ...accessOf(row.role) });
	}
	// every change writes the version in the batch that queues the row (./members-changed.ts).
	if (held === undefined) throw new Error('a member snapshot is owed with no member list version');
	return { version: held.version, members: [...byAddress.values()] };
}
