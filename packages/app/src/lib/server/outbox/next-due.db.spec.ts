import type { Client, InStatement, InValue } from '@libsql/client';
import { uuidv7 } from 'uuidv7';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextBooksDue, sendDueEntries } from '../accounting/deliver';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { all, client, run, stmt } from '../db/database.testing';
import { contact, donation, giftMatch, payment, quickbooksSync } from '../db/schema';
import type { EmailMessage, EmailProvider } from '../email/provider';
import { post, postingStatements, type Posting } from '../ledger/posting';
import { nameEmployer, REMINDER_AFTER_MS } from '../matching/match';
import { nextPackDue, PACK_TRIES, sendOwedPack, sendUnsentPacks } from '../matching/pack';
import { nextReminderDue, sendDueReminders } from '../matching/reminders';
import { deleteDestination, createDestination } from '../webhooks/destinations';
import { nextWebhookDue, sendDueWebhooks } from '../webhooks/deliver';
import { HELD_UNTIL, webhookStatements } from '../webhooks/events';
import { nextZapierDue, sendDueZapierEvents } from '../zapier/deliver';
import { zapierStatements } from '../zapier/events';
import { subscribe } from '../zapier/subscriptions';
import { nextSendDue } from './next-due';
import { createAccountingProvider } from '../accounting/factory';
import type { AccountingProvider } from '../accounting/provider';

// when the earliest owed send is due, for each of the five senders, against a real database: a
// row a sender would send now reads at or before now, a row due later reads at that time, and a
// row the sender cannot take reads as nothing. the last group runs each real sender at the time
// its read gave, and a millisecond before it, and holds the sender to sending exactly then.
// the plans are the reads' own statements, captured as the driver was handed them.

const START = new Date('2026-11-12T12:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (offsetMs: number) => new Date(START.getTime() + offsetMs);

const ORIGIN = 'https://give.example.org';
const PINNED = { origin: ORIGIN, pinned: true };
const REALM = '4620816365';
const ENV = {
	QUICKBOOKS_CLIENT_ID: 'client',
	QUICKBOOKS_CLIENT_SECRET: 'secret',
	QUICKBOOKS_API_URL: 'https://quickbooks.example.org',
	BETTER_AUTH_URL: ORIGIN
};
const KEY_HASH = 'a'.repeat(64);

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'zapier_delivery',
		'zapier_subscription',
		'api_key',
		'webhook_delivery',
		'webhook_destination_event',
		'webhook_destination',
		'quickbooks_sync',
		'quickbooks_connection',
		'ledger_entry',
		'entry_group',
		'payment',
		'gift_match',
		'donation',
		'contact',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into api_key (id, name, kind, key_hash, prefix, last_four, created_at)
			 values ('0192f0c4-7d2a-7000-8000-000000000000', 'Zapier', 'zapier', ?, 'bgz_AAAA', 'AAAA', 0)`,
			KEY_HASH
		)
	);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(START);
});

afterEach(() => {
	vi.useRealTimers();
});

const sentMail = () => {
	const sent: EmailMessage[] = [];
	const port: EmailProvider = {
		async send(message) {
			sent.push(message);
			return { ok: true };
		}
	};
	return { port, sent };
};

const failingMail: EmailProvider = {
	async send() {
		return {
			ok: false,
			reason: 'connect_failed',
			detail: 'no route to host',
			indeterminate: false
		};
	}
};

// ---- the books ------------------------------------------------------------------------------

type Picked = { income?: boolean; fee?: boolean; undeposited?: boolean };

/**
 * a company connected with the accounts `picked` names, income and fees by default — any of them
 * unpicked is the state the schema calls ordinary between the connect and the accounts screen. the
 * access token outlives the spec, so the real adapter reaches its own checks without a refresh.
 */
async function connected(picked: Picked = { income: true, fee: true }): Promise<void> {
	await run(
		stmt(
			`insert into quickbooks_connection (id, realm_id, access_token, access_token_expires_at,
			                                    refresh_token, start_at, created_at, updated_at,
			                                    income_account_id, fee_account_id,
			                                    undeposited_funds_account_id)
			 values ('quickbooks', ?, 'access', ?, 'refresh', 0, 0, 0, ?, ?, ?)`,
			REALM,
			at(24 * HOUR).getTime(),
			picked.income ? '1' : null,
			picked.fee ? '2' : null,
			picked.undeposited ? '3' : null
		)
	);
}

/** the real sender's run at `START`, with every request it makes refused and counted. */
async function runSender(): Promise<{ requests: number }> {
	let requests = 0;
	vi.stubGlobal('fetch', async () => {
		requests += 1;
		throw new Error('the spec answers no request to Intuit');
	});
	try {
		await sendDueEntries(
			{ db, provider: createAccountingProvider(ENV, db), email: sentMail().port, origin: null },
			START
		);
	} finally {
		vi.unstubAllGlobals();
	}
	return { requests };
}

function adjustment(
	sourceId: string = uuidv7(),
	sourceType: 'adjustment' | 'payment' | 'refund' = 'adjustment'
): Posting {
	return post({
		sourceType,
		sourceId,
		currency: 'USD',
		occurredAt: at(-24 * HOUR),
		memo: 'gift posted to the wrong fund',
		lines: [
			{ accountId: postableId('donationsDeductible'), amountMinor: 2_500 },
			{ accountId: postableId('bankCash'), amountMinor: -2_500 }
		]
	});
}

/** `posting`'s group id, queued for the books where `queue` says. */
async function commit(postings: readonly Posting[], queue: readonly Posting[]): Promise<void> {
	await db.batch([
		...postings.flatMap((posting) => postingStatements(db, posting)),
		...queue.map((posting) =>
			db.insert(quickbooksSync).values({
				entryGroupId: posting.group.id ?? '',
				createdAt: at(-5 * MINUTE),
				updatedAt: at(-5 * MINUTE)
			})
		)
	] as unknown as Parameters<Db['batch']>[0]);
}

/** an owed row, tried `attempts` times, last written `agoMs` before `START`. */
async function queuedBooksRow(attempts = 0, agoMs = 5 * MINUTE): Promise<string> {
	const posting = adjustment();
	await commit([posting], [posting]);
	const id = posting.group.id ?? '';
	const written = START.getTime() - agoMs;
	await run(
		stmt(
			'update quickbooks_sync set attempts = ?, updated_at = ?, created_at = ? where entry_group_id = ?',
			attempts,
			written,
			written,
			id
		)
	);
	return id;
}

/** a gift received in hand, settled with no fee and queued for the books. */
async function queuedSettledGift(): Promise<string> {
	const [contactId, donationId, paymentId] = [uuidv7(), uuidv7(), uuidv7()];
	await db.batch([
		db.insert(contact).values({ id: contactId, kind: 'individual', displayName: 'Ada Okafor' }),
		db.insert(donation).values({
			id: donationId,
			contactId,
			totalMinor: 2_500,
			currency: 'USD',
			receivedAt: at(-24 * HOUR)
		}),
		db.insert(payment).values({
			id: paymentId,
			donationId,
			amountMinor: 2_500,
			currency: 'USD',
			method: 'check',
			status: 'succeeded',
			provider: 'manual',
			occurredAt: at(-24 * HOUR),
			direction: 'inbound'
		})
	]);
	const gift = post({
		sourceType: 'payment',
		sourceId: paymentId,
		currency: 'USD',
		occurredAt: at(-24 * HOUR),
		memo: null,
		lines: [
			{ accountId: postableId('bankCash'), amountMinor: 2_500 },
			{ accountId: postableId('donationsDeductible'), amountMinor: -2_500 }
		]
	});
	await commit([gift], [gift]);
	return gift.group.id ?? '';
}

/** a refund's reversal queued, the gift it answers posted and `sent` only where `giftSent`. */
async function queuedReversal(giftSent: boolean): Promise<string> {
	const [contactId, donationId, giftPaymentId, refundId] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
	const paid = {
		donationId,
		amountMinor: 5_000,
		currency: 'USD',
		method: 'check',
		status: 'succeeded',
		provider: 'manual',
		occurredAt: at(-24 * HOUR)
	} as const;
	await db.batch([
		db.insert(contact).values({ id: contactId, kind: 'individual', displayName: 'Ada Okafor' }),
		db.insert(donation).values({
			id: donationId,
			contactId,
			totalMinor: 5_000,
			currency: 'USD',
			receivedAt: at(-24 * HOUR)
		}),
		db.insert(payment).values({ ...paid, id: giftPaymentId, direction: 'inbound' }),
		db.insert(payment).values({
			...paid,
			id: refundId,
			direction: 'refund',
			parentPaymentId: giftPaymentId
		})
	]);
	const gift = adjustment(giftPaymentId, 'payment');
	const reversal = adjustment(refundId, 'refund');
	await commit([gift, reversal], [reversal]);
	if (giftSent) {
		await db.insert(quickbooksSync).values({
			entryGroupId: gift.group.id ?? '',
			createdAt: at(-6 * MINUTE),
			updatedAt: at(-6 * MINUTE),
			status: 'sent',
			remoteId: 'qb-1',
			realmId: REALM
		});
	}
	return reversal.group.id ?? '';
}

describe('the books', () => {
	beforeEach(() => connected());

	it('reads the time a row the sender would send now was last written, a time already past', async () => {
		await queuedBooksRow();
		expect(await nextBooksDue(db, ENV)).toEqual(at(-5 * MINUTE));
	});

	it('reads the end of the backoff for a row waiting one out', async () => {
		await queuedBooksRow(1, 30_000);
		expect(await nextBooksDue(db, ENV)).toEqual(at(30_000));
	});

	it('reads the earliest of several owed rows', async () => {
		await queuedBooksRow(1, 30_000);
		await queuedBooksRow(2, 30_000);
		expect(await nextBooksDue(db, ENV)).toEqual(at(30_000));
	});

	it('reads the end of a lease that outlasts the wait', async () => {
		const id = await queuedBooksRow();
		await run(
			stmt(
				'update quickbooks_sync set leased_until = ? where entry_group_id = ?',
				at(90_000).getTime(),
				id
			)
		);
		expect(await nextBooksDue(db, ENV)).toEqual(at(90_000));
	});

	it('reads the end of the wait, not an expired lease, for a row whose lease has run out', async () => {
		const id = await queuedBooksRow(1, 30_000);
		await run(
			stmt(
				'update quickbooks_sync set leased_until = ? where entry_group_id = ?',
				at(-MINUTE).getTime(),
				id
			)
		);
		expect(await nextBooksDue(db, ENV)).toEqual(at(30_000));
	});

	it('reads nothing where no company is connected', async () => {
		await queuedBooksRow();
		await run(stmt('delete from quickbooks_connection'));
		expect(await nextBooksDue(db, ENV)).toBeNull();
	});

	it.each([
		['no account is picked', {}],
		[
			'the fee and undeposited accounts are picked but income is not',
			{ fee: true, undeposited: true }
		]
	] satisfies [string, Picked][])(
		'reads nothing while the income account is unpicked and %s, as the real sender sends nothing',
		async (_, picked) => {
			await run(stmt('delete from quickbooks_connection'));
			await connected(picked);
			const id = await queuedBooksRow();
			expect(await runSender()).toEqual({ requests: 0 });

			const [row] = await all<{ status: string; attempts: number; remote_id: string | null }>(
				stmt('select status, attempts, remote_id from quickbooks_sync where entry_group_id = ?', id)
			);
			expect(row).toEqual({ status: 'pending', attempts: 0, remote_id: null });
			expect(await nextBooksDue(db, ENV)).toBeNull();
		}
	);

	it('reads the time of a gift with no fee while the fee account is unpicked, as the real sender sends it', async () => {
		await run(stmt('delete from quickbooks_connection'));
		await connected({ income: true, undeposited: true });
		await queuedSettledGift();
		expect(await nextBooksDue(db, ENV)).toEqual(at(-5 * MINUTE));
		expect((await runSender()).requests).toBeGreaterThan(0);
	});

	it('reads nothing where a key the books cannot be reached without is unset', async () => {
		await queuedBooksRow();
		expect(await nextBooksDue(db, { ...ENV, QUICKBOOKS_CLIENT_SECRET: '' })).toBeNull();
	});

	it('reads nothing for a row given up on', async () => {
		const id = await queuedBooksRow();
		await run(stmt("update quickbooks_sync set status = 'failed' where entry_group_id = ?", id));
		expect(await nextBooksDue(db, ENV)).toBeNull();
	});

	it('reads nothing for a row already sent', async () => {
		const id = await queuedBooksRow();
		await run(
			stmt(
				"update quickbooks_sync set status = 'sent', remote_id = 'qb-1', realm_id = ? where entry_group_id = ?",
				REALM,
				id
			)
		);
		expect(await nextBooksDue(db, ENV)).toBeNull();
	});

	it('reads nothing for a reversal whose gift has not gone over, and its time once it has', async () => {
		await queuedReversal(false);
		expect(await nextBooksDue(db, ENV)).toBeNull();
		await run(stmt('delete from quickbooks_sync'));
		await queuedReversal(true);
		expect(await nextBooksDue(db, ENV)).toEqual(at(-5 * MINUTE));
	});

	it('reads the next runnable row where an earlier one cannot run', async () => {
		await queuedReversal(false);
		await queuedBooksRow(1, 30_000);
		expect(await nextBooksDue(db, ENV)).toEqual(at(30_000));
	});
});

// ---- Zaps -----------------------------------------------------------------------------------

let hooks = 0;

async function listen(): Promise<string> {
	hooks += 1;
	const subscribed = await subscribe(
		db,
		{ trigger: 'new_gift', hookUrl: `https://hooks.zapier.com/hooks/standard/1/${hooks}/` },
		KEY_HASH
	);
	if (subscribed === null) throw new Error('the subscribe was refused');
	return subscribed.id;
}

/** a gift from a new donor, with its fan-out to every open Zap, due at `dueAt`. */
async function owedToZap(dueAt: Date): Promise<void> {
	const [contactId, donationId, paymentId] = [uuidv7(), uuidv7(), uuidv7()];
	await db.batch([
		db.insert(contact).values({ id: contactId, kind: 'individual', displayName: 'Ada Okafor' }),
		db.insert(donation).values({
			id: donationId,
			contactId,
			totalMinor: 5_000,
			currency: 'USD',
			receivedAt: at(-24 * HOUR)
		}),
		db.insert(payment).values({
			id: paymentId,
			donationId,
			amountMinor: 5_000,
			currency: 'USD',
			direction: 'inbound',
			method: 'check',
			status: 'succeeded',
			provider: 'manual',
			occurredAt: at(-24 * HOUR)
		}),
		...zapierStatements(db, { paymentId, contactId })
	]);
	await run(
		stmt(
			'update zapier_delivery set next_attempt_at = ? where payment_id = ?',
			dueAt.getTime(),
			paymentId
		)
	);
}

describe('Zaps', () => {
	it('reads at or before now for a row the sender would post now', async () => {
		await listen();
		await owedToZap(at(-MINUTE));
		expect(await nextZapierDue(db)).toEqual(at(-MINUTE));
	});

	it('reads the time a later row is due', async () => {
		await listen();
		await owedToZap(at(10 * MINUTE));
		await owedToZap(at(20 * MINUTE));
		expect(await nextZapierDue(db)).toEqual(at(10 * MINUTE));
	});

	it('reads the end of a lease that outlasts the time the row is due', async () => {
		await listen();
		await owedToZap(at(-MINUTE));
		await run(stmt('update zapier_delivery set leased_until = ?', at(2 * MINUTE).getTime()));
		expect(await nextZapierDue(db)).toEqual(at(2 * MINUTE));
	});

	it('reads the time the row is due, not an expired lease, where the lease has run out', async () => {
		await listen();
		await owedToZap(at(10 * MINUTE));
		await run(stmt('update zapier_delivery set leased_until = ?', at(-MINUTE).getTime()));
		expect(await nextZapierDue(db)).toEqual(at(10 * MINUTE));
	});

	it('reads nothing for a row owed to a Zap that has ended', async () => {
		const id = await listen();
		await owedToZap(at(-MINUTE));
		await run(
			stmt(
				"update zapier_subscription set ended_at = ?, ended_reason = 'gone' where id = ?",
				START.getTime(),
				id
			)
		);
		expect(await nextZapierDue(db)).toBeNull();
	});

	it('reads nothing for a row no longer owed', async () => {
		await listen();
		await owedToZap(at(-MINUTE));
		await run(stmt("update zapier_delivery set status = 'sent'"));
		expect(await nextZapierDue(db)).toBeNull();
	});

	// a deleted destination's row a run still holds is dropped at the end of that lease; a live
	// destination's row is posted at its due time: the read is whichever of the two comes first.
	it.each([
		['the drop comes first', 2 * MINUTE, 10 * MINUTE, 2 * MINUTE],
		['the post comes first', 10 * MINUTE, 2 * MINUTE, 2 * MINUTE]
	])('reads the earlier of a drop and a post when %s', async (_order, leaseEnds, postDue, read) => {
		const deleted = await destination();
		const live = await destination();
		await owedToDestinations(at(postDue));
		await run(
			stmt(
				'update webhook_delivery set leased_until = ?, next_attempt_at = ? where destination_id = ?',
				at(leaseEnds).getTime(),
				HELD_UNTIL.getTime(),
				deleted
			)
		);
		await run(
			stmt('update webhook_destination set archived_at = ? where id = ?', START.getTime(), deleted)
		);
		expect(await all(stmt('select id from webhook_destination where archived_at is null'))).toEqual(
			[{ id: live }]
		);
		expect(await nextWebhookDue(db)).toEqual(at(read));
	});

	// three rows, so one is still unstarted when the run's two lanes (../outbox/budget.ts) fail.
	it('reads the failed post’s next attempt, not now, for the rows a failing hook was given back', async () => {
		await listen();
		for (let i = 0; i < 3; i += 1) await owedToZap(at(-MINUTE));
		const fetch = (async () => new Response('down', { status: 503 })) as typeof globalThis.fetch;
		await sendDueZapierEvents({ db, fetch }, START);
		expect(await nextZapierDue(db)).toEqual(at(MINUTE));
	});

	it('reads a failing row’s give-up time where its backoff would outlast it', async () => {
		await listen();
		await owedToZap(at(-MINUTE));
		await run(
			stmt(
				'update zapier_delivery set attempts = 10, created_at = ?',
				at(-72 * HOUR + 10 * MINUTE).getTime()
			)
		);
		const fetch = (async () => new Response('down', { status: 503 })) as typeof globalThis.fetch;
		await sendDueZapierEvents({ db, fetch }, START);
		expect(await nextZapierDue(db)).toEqual(at(10 * MINUTE));

		vi.setSystemTime(at(10 * MINUTE));
		await sendDueZapierEvents({ db, fetch }, at(10 * MINUTE));
		expect(await all(stmt('select status from zapier_delivery'))).toEqual([{ status: 'failed' }]);
	});
});

// ---- webhook destinations -------------------------------------------------------------------

let destinations = 0;

async function destination(): Promise<string> {
	destinations += 1;
	const created = await createDestination(db, {
		url: `https://crm.example.org/hooks/${destinations}`,
		events: ['gift.made']
	});
	if (!created.ok) throw new Error(created.box);
	return created.destination.id;
}

/** a gift fanned out to every destination, its rows due at `dueAt`. */
async function owedToDestinations(dueAt: Date): Promise<void> {
	const [contactId, donationId, paymentId] = [uuidv7(), uuidv7(), uuidv7()];
	await db.batch([
		db.insert(contact).values({
			id: contactId,
			kind: 'individual',
			displayName: 'Ada Okafor',
			primaryEmail: 'ada@example.org'
		}),
		db.insert(donation).values({
			id: donationId,
			contactId,
			totalMinor: 5_000,
			currency: 'USD',
			receivedAt: at(-24 * HOUR)
		}),
		db.insert(payment).values({
			id: paymentId,
			donationId,
			amountMinor: 5_000,
			currency: 'USD',
			direction: 'inbound',
			method: 'check',
			status: 'succeeded',
			provider: 'manual',
			occurredAt: at(-24 * HOUR)
		}),
		...webhookStatements(db, { paymentId, contactId })
	]);
	await run(
		stmt(
			'update webhook_delivery set next_attempt_at = ? where subject_id = ?',
			dueAt.getTime(),
			paymentId
		)
	);
}

describe('webhook destinations', () => {
	it('reads at or before now for a row the sender would post now', async () => {
		await destination();
		await owedToDestinations(at(-MINUTE));
		expect(await nextWebhookDue(db)).toEqual(at(-MINUTE));
	});

	it('reads the end of a lease that outlasts the time the row is due', async () => {
		await destination();
		await owedToDestinations(at(-MINUTE));
		await run(stmt('update webhook_delivery set leased_until = ?', at(2 * MINUTE).getTime()));
		expect(await nextWebhookDue(db)).toEqual(at(2 * MINUTE));
	});

	it('reads the time the row is due, not an expired lease, where the lease has run out', async () => {
		await destination();
		await owedToDestinations(at(10 * MINUTE));
		await run(stmt('update webhook_delivery set leased_until = ?', at(-MINUTE).getTime()));
		expect(await nextWebhookDue(db)).toEqual(at(10 * MINUTE));
	});

	it('reads the time a later row is due', async () => {
		await destination();
		await owedToDestinations(at(10 * MINUTE));
		expect(await nextWebhookDue(db)).toEqual(at(10 * MINUTE));
	});

	it('reads nothing for a row of a paused destination, held at the far-future time', async () => {
		const id = await destination();
		await owedToDestinations(at(-MINUTE));
		await run(
			stmt(
				'update webhook_destination set paused_at = ?, failing_since = ? where id = ?',
				START.getTime(),
				START.getTime(),
				id
			)
		);
		await run(stmt('update webhook_delivery set next_attempt_at = ?', HELD_UNTIL.getTime()));
		expect(await nextWebhookDue(db)).toBeNull();
	});

	it('reads past a row held at the far-future time to the next runnable one', async () => {
		await destination();
		await owedToDestinations(HELD_UNTIL);
		await owedToDestinations(at(5 * MINUTE));
		expect(await nextWebhookDue(db)).toEqual(at(5 * MINUTE));
	});

	it('reads nothing for the rows a delete dropped', async () => {
		const id = await destination();
		await owedToDestinations(at(-MINUTE));
		expect(await deleteDestination(db, id, START)).toBeTruthy();
		expect(await nextWebhookDue(db)).toBeNull();
	});

	// a run held these rows at the delete: the claim's sweep drops them once no run holds them,
	// whatever their `next_attempt_at`.
	it('reads when the next claim drops a deleted destination’s rows a run still owed it', async () => {
		const id = await destination();
		await owedToDestinations(at(-MINUTE));
		await run(
			stmt(
				'update webhook_delivery set leased_until = ?, next_attempt_at = ?',
				at(MINUTE).getTime(),
				HELD_UNTIL.getTime()
			)
		);
		await run(
			stmt('update webhook_destination set archived_at = ? where id = ?', START.getTime(), id)
		);
		expect(await nextWebhookDue(db)).toEqual(at(MINUTE));

		await run(
			stmt(
				'update webhook_delivery set leased_until = null, next_attempt_at = ?',
				at(HOUR).getTime()
			)
		);
		const due = await nextWebhookDue(db);
		expect(due?.getTime()).toBeLessThanOrEqual(START.getTime());

		const fetch = (async () => new Response('ok')) as typeof globalThis.fetch;
		await sendDueWebhooks({ db, fetch, onPaused: async () => undefined }, START);
		expect(await all(stmt('select status from webhook_delivery'))).toEqual([{ status: 'dropped' }]);
		expect(await nextWebhookDue(db)).toBeNull();
	});

	// three rows, so one is still unstarted when the run's two lanes (../outbox/budget.ts) fail.
	it('reads the failed post’s next attempt, not now, for the rows a failing destination was given back', async () => {
		vi.spyOn(Math, 'random').mockReturnValue(0.5);
		await destination();
		for (let i = 0; i < 3; i += 1) await owedToDestinations(at(-MINUTE));
		const fetch = (async () => new Response('down', { status: 500 })) as typeof globalThis.fetch;
		await sendDueWebhooks({ db, fetch, onPaused: async () => undefined }, START);
		expect(await all(stmt('select attempts from webhook_delivery order by attempts'))).toEqual([
			{ attempts: 0 },
			{ attempts: 1 },
			{ attempts: 1 }
		]);
		expect(await nextWebhookDue(db)).toEqual(at(MINUTE));
	});

	it('reads what a failing destination asked for, not the plain step, for the rows it was given back', async () => {
		await destination();
		for (let i = 0; i < 3; i += 1) await owedToDestinations(at(-MINUTE));
		const asking = (async () =>
			new Response('down', {
				status: 503,
				headers: { 'retry-after': '900' }
			})) as typeof globalThis.fetch;
		await sendDueWebhooks({ db, fetch: asking, onPaused: async () => undefined }, START);
		expect(await all(stmt('select attempts from webhook_delivery order by attempts'))).toEqual([
			{ attempts: 0 },
			{ attempts: 1 },
			{ attempts: 1 }
		]);
		expect(await nextWebhookDue(db)).toEqual(at(15 * MINUTE));
	});

	it('reads nothing for the rows given back to a destination another run paused mid-run', async () => {
		const id = await destination();
		for (let i = 0; i < 3; i += 1) await owedToDestinations(at(-MINUTE));
		const pausedByAnotherRun = (async () => {
			await run(
				stmt(
					'update webhook_destination set paused_at = ?, failing_since = ? where id = ?',
					START.getTime(),
					START.getTime(),
					id
				)
			);
			return new Response('down', { status: 500 });
		}) as typeof globalThis.fetch;
		await sendDueWebhooks(
			{ db, fetch: pausedByAnotherRun, onPaused: async () => undefined },
			START
		);
		expect(await all(stmt('select attempts from webhook_delivery order by attempts'))).toEqual([
			{ attempts: 0 },
			{ attempts: 1 },
			{ attempts: 1 }
		]);
		expect(await nextWebhookDue(db)).toBeNull();
	});

	it('reads a minute on for the rows given back where the failed posts were their rows’ last', async () => {
		await destination();
		for (let i = 0; i < 3; i += 1) await owedToDestinations(at(-MINUTE));
		await run(stmt('update webhook_delivery set attempts = 9'));
		const fetch = (async () => new Response('down', { status: 500 })) as typeof globalThis.fetch;
		await sendDueWebhooks({ db, fetch, onPaused: async () => undefined }, START);
		expect(
			await all(stmt('select status, attempts from webhook_delivery order by attempts'))
		).toEqual([
			{ status: 'pending', attempts: 9 },
			{ status: 'failed', attempts: 10 },
			{ status: 'failed', attempts: 10 }
		]);
		expect(await nextWebhookDue(db)).toEqual(at(MINUTE));
	});
});

// ---- match reminders and packs --------------------------------------------------------------

const CONTACT_ID = '019fb900-0000-7000-8000-000000000001';
const NO_EMAIL_CONTACT_ID = '019fb900-0000-7000-8000-000000000002';

async function fileProfile(): Promise<void> {
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, created_at, updated_at)
		 values ('default', 'Greenfield Food Bank Inc.', '12-3456789', 'No goods or services.',
		         '1 Main St', 'Springfield', 'US', 0, 0)`)
	);
}

/** a settled gift whose donor named an employer, no pack sent. */
async function namedGift(contactId = CONTACT_ID): Promise<string> {
	const id = uuidv7();
	await db.batch([
		db.insert(donation).values({
			id,
			contactId,
			totalMinor: 15_000,
			currency: 'USD',
			receivedAt: at(-24 * HOUR)
		}),
		db.insert(payment).values({
			id: uuidv7(),
			donationId: id,
			amountMinor: 15_000,
			currency: 'USD',
			direction: 'inbound',
			method: 'check',
			status: 'succeeded',
			provider: 'manual',
			occurredAt: at(-24 * HOUR)
		}),
		db.insert(giftMatch).values({ donationId: id })
	]);
	await nameEmployer(db, { donationId: id }, 'Northwind Logistics');
	return id;
}

beforeEach(async () => {
	await run(
		stmt(
			`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
			 values (?, 'individual', 'Maya Reyes', 'maya@example.org', 0, 0)`,
			CONTACT_ID
		)
	);
	await run(
		stmt(
			`insert into contact (id, kind, display_name, created_at, updated_at)
			 values (?, 'individual', 'Sam Okafor', 0, 0)`,
			NO_EMAIL_CONTACT_ID
		)
	);
});

describe('match reminders', () => {
	let deps: { db: Db; email: EmailProvider; giftOrigin: typeof PINNED };
	beforeEach(async () => {
		deps = { db, email: sentMail().port, giftOrigin: PINNED };
		await fileProfile();
	});

	it('reads the time the reminder a pack armed is due', async () => {
		const id = await namedGift();
		await sendOwedPack(deps, id, START);
		expect(await nextReminderDue(deps)).toEqual(at(REMINDER_AFTER_MS));
	});

	it('reads at or before now for a reminder the sender would send now', async () => {
		const id = await namedGift();
		await sendOwedPack(deps, id, at(-REMINDER_AFTER_MS - HOUR));
		const due = await nextReminderDue(deps);
		expect(due?.getTime()).toBeLessThanOrEqual(START.getTime());
	});

	it('reads nothing with no pinned gift origin', async () => {
		const id = await namedGift();
		await sendOwedPack(deps, id, START);
		expect(await nextReminderDue({ ...deps, giftOrigin: null })).toBeNull();
	});

	it('reads nothing for a gift voided or matched since', async () => {
		const id = await namedGift();
		await sendOwedPack(deps, id, START);
		await run(
			stmt(
				"update gift_match set voided_at = ?, voided_by = 'staff', void_reason = 'refunded' where donation_id = ?",
				START.getTime(),
				id
			)
		);
		expect(await nextReminderDue(deps)).toBeNull();
	});
});

describe('match packs', () => {
	let deps: { db: Db; email: EmailProvider; giftOrigin: typeof PINNED };
	beforeEach(() => {
		deps = { db, email: sentMail().port, giftOrigin: PINNED };
	});

	beforeEach(fileProfile);

	it('reads now for an owed pack never tried', async () => {
		await namedGift();
		expect(await nextPackDue(deps, at(3 * MINUTE))).toEqual(at(3 * MINUTE));
	});

	it('reads an hour after a failure for a pack whose send failed', async () => {
		const id = await namedGift();
		await sendOwedPack({ ...deps, email: failingMail }, id, at(-30 * MINUTE));
		expect(await nextPackDue(deps, START)).toEqual(at(30 * MINUTE));
	});

	it('reads nothing for a pack that spent its tries, or whose donor has no address', async () => {
		const spent = await namedGift();
		await sendOwedPack({ ...deps, email: failingMail }, spent, at(-30 * MINUTE));
		await run(
			stmt('update gift_match set pack_tries = ? where donation_id = ?', PACK_TRIES, spent)
		);
		const noAddress = await namedGift(NO_EMAIL_CONTACT_ID);
		await sendOwedPack({ ...deps, email: failingMail }, noAddress, at(-30 * MINUTE));
		expect(await nextPackDue(deps, START)).toBeNull();
	});

	it('reads nothing with no pinned gift origin', async () => {
		await namedGift();
		expect(await nextPackDue({ ...deps, giftOrigin: null }, START)).toBeNull();
	});

	it('reads nothing while the profile lacks a field the pack cannot be written without', async () => {
		await namedGift();
		await run(stmt('delete from org_profile'));
		expect(await nextPackDue(deps, START)).toBeNull();
	});

	it('reads nothing for a pack already sent', async () => {
		const id = await namedGift();
		await sendOwedPack(deps, id, START);
		expect(await nextPackDue(deps, START)).toBeNull();
	});
});

// ---- the earliest of the five ---------------------------------------------------------------

describe('nextSendDue', () => {
	it('reads nothing where nothing is owed', async () => {
		expect(await nextSendDue({ db, env: ENV }, START)).toBeNull();
	});

	it('reads the earliest of the five senders', async () => {
		await connected();
		await queuedBooksRow(1, 30_000);
		await listen();
		await owedToZap(at(10 * MINUTE));
		await destination();
		await owedToDestinations(at(20 * MINUTE));
		expect(await nextSendDue({ db, env: ENV }, START)).toEqual(at(30_000));

		await run(stmt('delete from quickbooks_sync'));
		expect(await nextSendDue({ db, env: ENV }, START)).toEqual(at(10 * MINUTE));

		await run(stmt('delete from zapier_delivery'));
		expect(await nextSendDue({ db, env: ENV }, START)).toEqual(at(20 * MINUTE));
	});

	it('takes a reminder or a pack into account, and none without a pinned origin', async () => {
		await fileProfile();
		const id = await namedGift();
		expect(await nextSendDue({ db, env: ENV }, at(3 * MINUTE))).toEqual(at(3 * MINUTE));
		expect(await nextSendDue({ db, env: { ...ENV, BETTER_AUTH_URL: '' } }, START)).toBeNull();
		await sendOwedPack({ db, email: sentMail().port, giftOrigin: PINNED }, id, START);
		expect(await nextSendDue({ db, env: ENV }, START)).toEqual(at(REMINDER_AFTER_MS));
	});
});

// ---- each sender, run at the time its read gave ---------------------------------------------

type Arranged = {
	readonly read: () => Promise<Date | null>;
	/** a run of the real sender scheduled at `time`, answering how many rows it sent. */
	readonly runAt: (time: Date) => Promise<number>;
};

const acceptingBooks = (asked: string[]): AccountingProvider => {
	const answer = async (key: string) => {
		asked.push(key);
		return { ok: true as const, value: { remoteId: `qb-${key.slice(0, 8)}`, companyId: REALM } };
	};
	const refused = async (): Promise<never> => {
		throw new Error('asked the provider something a delivery does not ask');
	};
	return {
		sendGift: (gift) => answer(gift.key),
		sendCorrection: (correction) => answer(correction.key),
		sendReversal: (reversal) => answer(reversal.key),
		readCompany: refused,
		listAccounts: refused,
		createHoldingAccount: refused,
		authorizeUrl: refused,
		exchangeCode: refused,
		revokeTokens: refused
	};
};

const SENDERS: readonly [string, () => Promise<Arranged>][] = [
	[
		'the books',
		async () => {
			await connected();
			await queuedBooksRow(1, 30_000);
			const asked: string[] = [];
			return {
				read: () => nextBooksDue(db, ENV),
				async runAt(time) {
					vi.setSystemTime(time);
					const before = asked.length;
					await sendDueEntries(
						{ db, provider: acceptingBooks(asked), email: sentMail().port, origin: null },
						time
					);
					return asked.length - before;
				}
			};
		}
	],
	[
		'Zaps',
		async () => {
			await listen();
			await owedToZap(at(10 * MINUTE));
			const posts: string[] = [];
			const fetch = (async (input: RequestInfo | URL) => {
				posts.push(String(input));
				return new Response('{"status":"success"}');
			}) as typeof globalThis.fetch;
			return {
				read: () => nextZapierDue(db),
				async runAt(time) {
					vi.setSystemTime(time);
					const before = posts.length;
					await sendDueZapierEvents({ db, fetch }, time);
					return posts.length - before;
				}
			};
		}
	],
	[
		'webhook destinations',
		async () => {
			await destination();
			await owedToDestinations(at(10 * MINUTE));
			const posts: string[] = [];
			const fetch = (async (input: RequestInfo | URL) => {
				posts.push(String(input));
				return new Response('ok');
			}) as typeof globalThis.fetch;
			return {
				read: () => nextWebhookDue(db),
				async runAt(time) {
					vi.setSystemTime(time);
					const before = posts.length;
					await sendDueWebhooks({ db, fetch, onPaused: async () => undefined }, time);
					return posts.length - before;
				}
			};
		}
	],
	[
		'match reminders',
		async () => {
			await fileProfile();
			const mail = sentMail();
			const deps = { db, email: mail.port, giftOrigin: PINNED };
			await sendOwedPack(deps, await namedGift(), START);
			mail.sent.length = 0;
			return {
				read: () => nextReminderDue(deps),
				async runAt(time) {
					const before = mail.sent.length;
					await sendDueReminders(deps, time);
					return mail.sent.length - before;
				}
			};
		}
	],
	[
		'match packs',
		async () => {
			await fileProfile();
			const mail = sentMail();
			const deps = { db, email: mail.port, giftOrigin: PINNED };
			await sendOwedPack({ ...deps, email: failingMail }, await namedGift(), at(-30 * MINUTE));
			return {
				read: () => nextPackDue(deps, START),
				async runAt(time) {
					const before = mail.sent.length;
					await sendUnsentPacks(deps, time);
					return mail.sent.length - before;
				}
			};
		}
	]
];

describe('each sender, run at the time its read gave', () => {
	it.each(SENDERS)('%s sends a row exactly when the read said one was due', async (_, arrange) => {
		const sender = await arrange();
		const due = await sender.read();
		expect(due).not.toBeNull();
		if (due === null) return;

		expect(await sender.runAt(new Date(due.getTime() - 1))).toBe(0);
		expect(await sender.runAt(due)).toBeGreaterThanOrEqual(1);
	});
});

// ---- the plans ------------------------------------------------------------------------------

/** a handle over the spec's database that keeps every statement it was sent. */
function capturing(): {
	readonly db: Db;
	readonly last: () => InStatement;
	readonly sent: readonly InStatement[];
} {
	const sent: InStatement[] = [];
	const watching = new Proxy(client, {
		get(target, key) {
			if (key === 'execute') {
				return (statement: InStatement) => {
					sent.push(statement);
					return target.execute(statement);
				};
			}
			const value: unknown = Reflect.get(target, key, target);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	}) as Client;
	return { db: createDb(watching), last: () => sent.at(-1) ?? '', sent };
}

async function planOf(statement: InStatement): Promise<string> {
	const { sql, args } = typeof statement === 'string' ? { sql: statement, args: [] } : statement;
	const plan = await all<{ detail: string }>(
		stmt(`explain query plan ${sql}`, ...((args ?? []) as InValue[]))
	);
	return plan.map((step) => step.detail).join(' | ');
}

describe('the reads’ plans', () => {
	it.each([
		['the books', 'quickbooks_sync_status_due_idx', (d: Db) => nextBooksDue(d, ENV)],
		['Zaps', 'zapier_delivery_due_idx', (d: Db) => nextZapierDue(d)],
		['webhook destinations', 'webhook_delivery_due_idx', (d: Db) => nextWebhookDue(d)],
		[
			'match reminders',
			'gift_match_reminder_due_idx',
			(d: Db) => nextReminderDue({ db: d, email: sentMail().port, giftOrigin: PINNED })
		]
	])('%s reads through an index and scans no outbox', async (name, index, read) => {
		const watched = capturing();
		await read(watched.db);

		const detail = await planOf(watched.last());
		console.info(`next-due plan, ${name}: ${detail}`);
		expect(detail).toMatch(new RegExp(`USING (COVERING )?INDEX ${index}`));
		expect(detail).not.toMatch(
			/SCAN (quickbooks_sync|zapier_delivery|webhook_delivery|gift_match)\b/
		);
	});

	it('webhook destinations read a deleted destination’s owed rows through an index', async () => {
		const watched = capturing();
		await nextWebhookDue(watched.db);
		expect(watched.sent).toHaveLength(2);

		const detail = await planOf(watched.sent[0] ?? '');
		console.info(`next-due plan, webhook drops: ${detail}`);
		expect(detail).toMatch(/USING (COVERING )?INDEX webhook_delivery_owed_idx/);
		expect(detail).not.toMatch(/SCAN webhook_delivery\b/);
	});
});
