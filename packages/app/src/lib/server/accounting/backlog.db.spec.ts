import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import {
	contact,
	donation,
	entryGroup,
	payment,
	quickbooksSync,
	type QuickbooksSyncStatus
} from '../db/schema';
import { post, postingStatements } from '../ledger/posting';
import { readQuickbooksBacklog, retryFailedEntries } from './backlog';
import type { RefusalWords } from './provider';
import { client, run, stmt } from '$lib/server/db/database.testing';

// what the QuickBooks page says about the queue, and the one press that acts on it — against a real database,
// because both are `quickbooks_sync` and standing in for it would prove the stand-in (CLAUDE.md).
//
// nothing here sends anything: ./deliver.db.spec.ts is the run. what is asserted is the
// reading an operator is shown and the rows a retry leaves behind.

const MINUTE = 60_000;
const NOW = new Date('2026-03-01T10:00:00.000Z');
/** a refusal with every part it can have. */
const CLOSED = {
	problem: 'The books are closed for this period.',
	fix: 'Change the closing date in QuickBooks.',
	message: 'Account Period Closed',
	code: '6210'
};

/** a stored refusal as the reason the page reads, with the one answer QuickBooks gave for it. */
const asReason = ({ problem, fix, code, message }: typeof CLOSED) => ({
	problem,
	fix,
	said: [{ code, message }]
});

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	// the lines before the group they hang off, and the queue before both: both are foreign keys,
	// so any other order is a constraint violation rather than an empty table.
	for (const table of [
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'payment',
		'gift_match',
		'donation',
		'contact'
	]) {
		await run(stmt(`delete from ${table}`));
	}
});

/** one queued entry group, in the state and at the age a case is about. */
async function queued(input: {
	status: QuickbooksSyncStatus;
	minutesAgo: number;
	notified?: boolean;
}): Promise<string> {
	const queuedAt = new Date(NOW.getTime() - input.minutesAgo * MINUTE);
	// through `post()` rather than around it: a group written straight in is a group with no lines,
	// which is the unbalanced write ../ledger/sole-writer.spec.ts exists to refuse.
	const entry = post({
		sourceType: 'donation',
		sourceId: uuidv7(),
		currency: 'USD',
		occurredAt: queuedAt,
		memo: null,
		lines: [
			{ accountId: postableId('undepositedFunds'), amountMinor: 10_000 },
			{ accountId: postableId('donationsDeductible'), amountMinor: -10_000 }
		]
	});
	const id = entry.group.id;
	if (id === undefined) throw new Error('post() minted no entry group id');
	await db.batch([
		...postingStatements(db, entry),
		db.insert(quickbooksSync).values({
			entryGroupId: id,
			status: input.status,
			attempts: input.status === 'pending' ? 0 : 3,
			lastError: input.status === 'failed' ? CLOSED : null,
			notifiedAt: input.notified === true ? queuedAt : null,
			createdAt: queuedAt,
			updatedAt: queuedAt
		})
	]);
	return id;
}

/**
 * a gift whose queue row is `giftStatus`, refunded in full, the refund queued and waiting: every
 * row written the way the settlement and the refund write them, down to the payment rows the
 * refund is keyed on.
 */
async function refundedGift(giftStatus: 'failed' | 'sent'): Promise<string> {
	const contactId = uuidv7();
	const donationId = uuidv7();
	const giftId = uuidv7();
	const refundId = uuidv7();
	const at = new Date(NOW.getTime() - 60 * MINUTE);
	const moved = (sourceType: 'payment' | 'refund', sourceId: string, sign: 1 | -1) =>
		post({
			sourceType,
			sourceId,
			currency: 'USD',
			occurredAt: at,
			memo: null,
			lines: [
				{ accountId: postableId('undepositedFunds'), amountMinor: sign * 10_000 },
				{ accountId: postableId('donationsDeductible'), amountMinor: -sign * 10_000 }
			]
		});
	const gift = moved('payment', giftId, 1);
	const refund = moved('refund', refundId, -1);
	const giftGroup = gift.group.id;
	const refundGroup = refund.group.id;
	if (giftGroup === undefined || refundGroup === undefined) {
		throw new Error('post() minted no entry group id');
	}
	const paid = {
		donationId,
		amountMinor: 10_000,
		currency: 'USD',
		method: 'card',
		status: 'succeeded',
		provider: 'stripe',
		occurredAt: at
	} as const;
	await db.batch([
		db.insert(contact).values({ id: contactId, kind: 'individual', displayName: 'Ada Lovelace' }),
		db.insert(donation).values({
			id: donationId,
			contactId,
			totalMinor: 10_000,
			currency: 'USD',
			receivedAt: at
		}),
		db
			.insert(payment)
			.values({ ...paid, id: giftId, direction: 'inbound', providerTxnId: `pi_${giftId}` }),
		db.insert(payment).values({
			...paid,
			id: refundId,
			direction: 'refund',
			parentPaymentId: giftId,
			providerTxnId: `re_${refundId}`
		}),
		...postingStatements(db, gift),
		...postingStatements(db, refund),
		db.insert(quickbooksSync).values({
			entryGroupId: giftGroup,
			status: giftStatus,
			attempts: 1,
			lastError: giftStatus === 'failed' ? CLOSED : null,
			remoteId: giftStatus === 'sent' ? '42' : null,
			createdAt: at,
			updatedAt: at
		}),
		db.insert(quickbooksSync).values({ entryGroupId: refundGroup, createdAt: at, updatedAt: at })
	]);
	return giftGroup;
}

/**
 * the settle-up of a dispute won whose opening was never recorded, on the gift in `giftGroup`:
 * the fee the processor kept, keyed on the gift's own payment row, queued and waiting.
 */
async function settledUpOnGift(giftGroup: string): Promise<void> {
	const [giftRow] = await db
		.select({ sourceId: entryGroup.sourceId })
		.from(entryGroup)
		.where(eq(entryGroup.id, giftGroup));
	if (giftRow === undefined) throw new Error(`no entry group ${giftGroup}`);
	const settleUp = post({
		sourceType: 'adjustment',
		sourceId: giftRow.sourceId,
		currency: 'USD',
		occurredAt: NOW,
		memo: null,
		lines: [
			{ accountId: postableId('processorFees'), amountMinor: 1_500 },
			{ accountId: postableId('undepositedFunds'), amountMinor: -1_500 }
		]
	});
	const id = settleUp.group.id;
	if (id === undefined) throw new Error('post() minted no entry group id');
	await db.batch([
		...postingStatements(db, settleUp),
		db.insert(quickbooksSync).values({ entryGroupId: id, createdAt: NOW, updatedAt: NOW })
	]);
}

/** a queued entry QuickBooks refused with `why`. */
async function refused(
	status: 'failed' | 'pending',
	why: Partial<RefusalWords>,
	leased = false
): Promise<void> {
	const entryGroupId = await queued({ status, minutesAgo: 10 });
	await db
		.update(quickbooksSync)
		.set({
			attempts: 1,
			lastError: { ...CLOSED, ...why },
			leasedUntil: leased ? new Date(NOW.getTime() + MINUTE) : null
		})
		.where(eq(quickbooksSync.entryGroupId, entryGroupId));
}

describe('the backlog the QuickBooks page reads', () => {
	it('counts what was given up on and says a gift is still owed', async () => {
		await queued({ status: 'failed', minutesAgo: 90 });
		await queued({ status: 'pending', minutesAgo: 200 });
		await queued({ status: 'sent', minutesAgo: 500 });

		expect(await readQuickbooksBacklog(db, NOW)).toEqual({
			failed: 1,
			owed: true,
			failedReasons: [{ reason: asReason(CLOSED), entries: 1, held: null }],
			retriedReasons: []
		});
	});

	it('says a gift is still owed where it only waits for a run', async () => {
		await queued({ status: 'pending', minutesAgo: 1 });

		expect(await readQuickbooksBacklog(db, NOW)).toMatchObject({ failed: 0, owed: true });
	});

	it('groups the entries behind each reason, those given up on apart from those tried again', async () => {
		await refused('failed', { problem: 'multicurrency is off' });
		await refused('failed', { problem: 'period closed' });
		await refused('failed', { problem: 'period closed' });
		await refused('pending', { problem: 'answered 502' });
		// a send in flight: its answer is about to replace what the row says.
		await refused('pending', { problem: 'answered 503' }, true);
		await queued({ status: 'pending', minutesAgo: 1 });

		expect(await readQuickbooksBacklog(db, NOW)).toMatchObject({
			failedReasons: [
				{ reason: asReason({ ...CLOSED, problem: 'period closed' }), entries: 2 },
				{ reason: asReason({ ...CLOSED, problem: 'multicurrency is off' }), entries: 1 }
			],
			retriedReasons: [{ reason: asReason({ ...CLOSED, problem: 'answered 502' }), entries: 1 }]
		});
	});

	it('makes one reason of refusals with the same problem and fix, whatever QuickBooks gave for each', async () => {
		await refused('failed', { problem: 'multicurrency is off' });
		await refused('failed', { problem: 'multicurrency is off' });
		await refused('failed', { code: '6240', message: 'Duplicate Name' });
		await refused('failed', { code: '6240', message: 'Duplicate Name' });
		await refused('failed', {});

		const { failedReasons } = await readQuickbooksBacklog(db, NOW);

		expect(failedReasons).toEqual([
			{
				reason: {
					problem: CLOSED.problem,
					fix: CLOSED.fix,
					said: [
						{ code: '6240', message: 'Duplicate Name' },
						{ code: '6210', message: 'Account Period Closed' }
					]
				},
				entries: 3,
				held: null
			},
			{
				reason: asReason({ ...CLOSED, problem: 'multicurrency is off' }),
				entries: 2,
				held: null
			}
		]);
	});

	it('puts a reason first on the entries it holds in all, not on its largest answer', async () => {
		await refused('failed', { problem: 'multicurrency is off' });
		await refused('failed', { problem: 'multicurrency is off' });
		await refused('failed', { code: '6240' });
		await refused('failed', { code: '6241' });
		await refused('failed', { code: '6242' });

		const { failedReasons } = await readQuickbooksBacklog(db, NOW);

		expect(failedReasons.map(({ reason, entries }) => [reason.problem, entries])).toEqual([
			[CLOSED.problem, 3],
			['multicurrency is off', 2]
		]);
	});

	it('reads a queue with nothing owed as nothing owed', async () => {
		await queued({ status: 'sent', minutesAgo: 500 });

		expect(await readQuickbooksBacklog(db, NOW)).toEqual({
			failed: 0,
			owed: false,
			failedReasons: [],
			retriedReasons: []
		});
	});

	it('counts the refunds waiting on gifts given up on, on the reason those gifts hold', async () => {
		await refused('failed', { problem: 'multicurrency is off' });
		await refundedGift('failed');
		await refundedGift('failed');
		// a refund behind a gift that went over is sent by the next run, and waits on nobody.
		await refundedGift('sent');

		const { failedReasons } = await readQuickbooksBacklog(db, NOW);

		expect(failedReasons).toMatchObject([
			{ reason: { problem: CLOSED.problem }, held: { refunds: 2, gifts: 2 } },
			{ reason: { problem: 'multicurrency is off' }, held: null }
		]);
	});

	it('counts a gift once where its refund and a won dispute’s settle-up both wait on it', async () => {
		await settledUpOnGift(await refundedGift('failed'));

		const { failedReasons } = await readQuickbooksBacklog(db, NOW);

		expect(failedReasons).toMatchObject([{ held: { refunds: 2, gifts: 1 } }]);
	});

	it('counts what waits behind a reason whichever answer QuickBooks gave for the gift', async () => {
		await refundedGift('failed');
		const other = await refundedGift('failed');
		await db
			.update(quickbooksSync)
			.set({ lastError: { ...CLOSED, code: '6240' } })
			.where(eq(quickbooksSync.entryGroupId, other));

		const { failedReasons } = await readQuickbooksBacklog(db, NOW);

		expect(failedReasons).toMatchObject([{ entries: 2, held: { refunds: 2, gifts: 2 } }]);
	});

	it('preserves docSection and deduplicates matching QuickBooks answers when merging refusals', async () => {
		await refused('failed', {
			problem: 'Intuit app settings aren’t configured on the server.',
			fix: 'Finish QuickBooks setup on the server and try again.',
			code: '401',
			message: 'invalid_client',
			docSection: 'quickbooks'
		});
		await refused('failed', {
			problem: 'Intuit app settings aren’t configured on the server.',
			fix: 'Finish QuickBooks setup on the server and try again.',
			code: '401',
			message: 'invalid_client'
		});

		const { failedReasons } = await readQuickbooksBacklog(db, NOW);

		expect(failedReasons).toEqual([
			{
				reason: {
					problem: 'Intuit app settings aren’t configured on the server.',
					fix: 'Finish QuickBooks setup on the server and try again.',
					docSection: 'quickbooks',
					said: [{ code: '401', message: 'invalid_client' }]
				},
				entries: 2,
				held: null
			}
		]);
	});
});

describe('the retry press', () => {
	it('queues every given-up row again and takes the notice stamp off it', async () => {
		const given = await queued({ status: 'failed', minutesAgo: 90, notified: true });

		expect(await retryFailedEntries(db)).toBe(1);

		const [row] = await db
			.select({
				status: quickbooksSync.status,
				notifiedAt: quickbooksSync.notifiedAt,
				attempts: quickbooksSync.attempts
			})
			.from(quickbooksSync)
			.where(eq(quickbooksSync.entryGroupId, given));
		// the count stays: it is what makes the next send look before it posts, and what keeps a
		// start-date move from dropping a gift that may already be in the books.
		expect(row).toEqual({ status: 'pending', notifiedAt: null, attempts: 3 });
	});

	it('leaves a gift that was already sent alone', async () => {
		const sent = await queued({ status: 'sent', minutesAgo: 500 });

		expect(await retryFailedEntries(db)).toBe(0);

		const [row] = await db
			.select({ status: quickbooksSync.status })
			.from(quickbooksSync)
			.where(eq(quickbooksSync.entryGroupId, sent));
		expect(row?.status).toBe('sent');
	});
});
