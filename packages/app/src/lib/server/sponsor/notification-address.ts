import type { Db } from '../db/client';
import { notificationAddressOutbox as pending } from '../db/schema';
import { defineOutbox } from '../outbox/lease';
import { putNotificationAddress, TIMEOUT_MS } from '../payments/sponsor';
import { backoffMs, REFUSED_WAIT_MS } from './members-send';

const outbox = defineOutbox({
	table: pending,
	// A replacement can be claimed in the same millisecond with the same lease end.
	// Both a delayed success and a delayed failure must still match the version.
	key: { id: pending.id, version: pending.version },
	leaseMs: 2 * 60_000,
	attemptMs: TIMEOUT_MS,
	lanes: 1
});

export function nextNotificationDue(db: Db): Promise<Date | null> {
	return outbox.nextDue(db);
}

export async function sendNotificationAddress(
	deps: { readonly db: Db; readonly apiKey: string; readonly fetch: typeof fetch },
	now: Date
): Promise<void> {
	const { db } = deps;
	const claim = await outbox.claim(db, now, {
		claims: 1,
		returning: { attempts: pending.attempts, email: pending.email },
		set: { updatedAt: now }
	});
	await claim.each(async (row) => {
		const sent = await putNotificationAddress(deps, row);
		if (sent.ok) {
			await db.delete(pending).where(claim.holds(row));
			return;
		}
		const refused = sent.reason === 'not_configured' || sent.reason === 'invalid_request';
		const attempts = row.attempts + 1;
		const delay = refused ? REFUSED_WAIT_MS : backoffMs(attempts);
		const landed = await claim.land(row, {
			attempts,
			nextAttemptAt: new Date(now.getTime() + delay),
			lastError: sent.detail,
			updatedAt: now
		});
		if (landed) console.error('notification address delivery failed', row.version, sent.detail);
	});
}
