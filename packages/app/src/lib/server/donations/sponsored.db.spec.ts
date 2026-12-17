import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseContact } from '../contacts/contact-input';
import { createDb, type Db } from '../db/client';
import type { PostableAccountId } from '../db/postable';
import type { EmailMessage, EmailProvider } from '../email/provider';
import type { PaymentEvent } from '../payments/provider';
import { soleProcessor } from '../payments/processors.testing';
import { createSponsorProvider, sponsorEvent } from '../payments/sponsor';
import { sendOwedRefundNotices } from './refund-notice';
import { recordAuthorizedGift, recordDonation } from './record';
import { settleEvent } from './settle';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';

// a gift taken through the sponsor, settled and refunded against a real database: the sponsor is
// the donee, so the site records the gift and its refund and posts, queues and mails nothing of
// its own but the staff notice. the adapter is the real one, answering from a scripted `fetch`.

const FORM_ID = 'frm_sponsored000001';
const PAYMENT_ID = 'pay_1';
const OCCURRED_AT = '2026-11-27T10:00:00Z';

let db: Db;
let revenueAccountId: PostableAccountId;

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row) throw new Error('no 4110 account in the chart of accounts');
	revenueAccountId = row.id as PostableAccountId;
});

beforeEach(async () => {
	for (const table of [
		'quickbooks_sync',
		'quickbooks_connection',
		'ledger_entry',
		'entry_group',
		'dispute',
		'payment',
		'line_item',
		'gift_change',
		'gift_match',
		'donation',
		'recurring_plan',
		'contact',
		'form',
		'auth_user',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
	);
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			FORM_ID,
			revenueAccountId
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, notification_email, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		         '1 Main St', 'Springfield', 'US', 'ops@hope.example', 0, 0)`)
	);
	// a QuickBooks company connected, so a queue row a posting owed would be written.
	await run(
		stmt(`insert into quickbooks_connection (id, realm_id, access_token, access_token_expires_at,
		                                    refresh_token, start_at, created_at, updated_at)
		 values ('quickbooks', '4620816365', 'access', 0, 'refresh', 0, 0, 0)`)
	);
});

/** the pending gift a sponsored quote leaves behind, with a dedication whose person asked to be told. */
async function pendingGift(): Promise<string> {
	const donationId = crypto.randomUUID();
	const donor = parseContact({
		kind: 'individual',
		first_name: 'Ada',
		last_name: 'Okafor',
		primary_email: 'ada@example.org'
	});
	if (!donor.ok) throw new Error('the fixture donor did not parse');
	const result = await recordDonation(db, {
		donationId,
		donor: donor.value,
		formId: FORM_ID,
		origin: 'https://acme.org',
		currency: 'USD',
		processor: 'sponsor',
		totalMinor: 10_000,
		feeMinor: 330,
		lines: [{ label: 'Donation', revenueAccountId, amountMinor: 10_000 }],
		method: 'card',
		providerTxnId: PAYMENT_ID,
		occurredAt: new Date('2026-11-27T09:00:00.000Z'),
		consentedToContact: false,
		note: undefined,
		tribute: {
			kind: 'memory',
			honoree: 'Margaret Chen',
			notify: { name: 'Iris Chen', email: 'iris@example.org' }
		},
		programId: null
	});
	if (!result.ok) throw new Error(`the fixture gift was not recorded: ${result.detail}`);
	return donationId;
}

/**
 * the sponsor's partner API, answering each read from what this case holds. `reversalKind` is what
 * the sponsor reads the reversal as now: its read is live, so every event naming a dispute reads
 * the dispute's current state.
 */
function sponsor(
	giftId: string,
	reversalKind: string,
	reversalFacts: Record<string, unknown> = {}
) {
	const payment = {
		id: PAYMENT_ID,
		gift_id: giftId,
		status: 'succeeded',
		method: 'card',
		amount: { gift: 9_670, gift_fee_cover: 330, contribution: 1_500, contribution_fee_cover: 50 },
		currency: 'usd',
		fee: 412,
		occurred_at: OCCURRED_AT
	};
	const reversal = {
		id: 'rev_1',
		payment_id: PAYMENT_ID,
		gift_id: giftId,
		kind: reversalKind,
		amount: { gift: 9_670, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
		currency: 'usd',
		occurred_at: '2026-11-28T10:00:00Z',
		...reversalFacts
	};
	const fetch: typeof globalThis.fetch = async (input) => {
		const path = new URL(new Request(input).url).pathname;
		if (path.endsWith(`/payments/${PAYMENT_ID}`)) return Response.json(payment);
		if (path.endsWith('/reversals/rev_1')) return Response.json(reversal);
		return Response.json({ code: 'not_found' }, { status: 404 });
	};
	return createSponsorProvider({ apiKey: 'spk_test', eventsSecret: 'whsec_AAAA', fetch });
}

function mailer() {
	const sent: EmailMessage[] = [];
	const port: EmailProvider = {
		async send(message) {
			sent.push(message);
			return { ok: true };
		}
	};
	return { port, sent };
}

function deps(
	giftId: string,
	email: EmailProvider,
	reversalKind = 'refund',
	reversalFacts: Record<string, unknown> = {}
) {
	const provider = sponsor(giftId, reversalKind, reversalFacts);
	return { db, provider, processors: soleProcessor(provider), email };
}

/** an envelope the pull hands over, read by the adapter as any trusted event is. */
function event(id: string, type: string, data: unknown): PaymentEvent {
	const read = sponsorEvent({ id, seq: 1, type, created_at: OCCURRED_AT, data });
	if (!read.ok) throw new Error(read.detail);
	return read.value;
}

const SETTLED = () => event('evt_1', 'payment.settled', { id: PAYMENT_ID });
const REFUNDED = () => event('evt_2', 'payment.refunded', { id: 'rev_1', payment_id: PAYMENT_ID });
const DISPUTED = () => event('evt_3', 'payment.disputed', { id: 'rev_1', payment_id: PAYMENT_ID });
const DISPUTE_CLOSED = () =>
	event('evt_4', 'payment.dispute_closed', { id: 'rev_1', payment_id: PAYMENT_ID });

async function counts() {
	const [row] = await all<{ groups: number; owed: number; refunds: number }>(
		stmt(`select (select count(*) from entry_group) as groups,
		             (select count(*) from quickbooks_sync) as owed,
		             (select count(*) from payment where direction = 'refund') as refunds`)
	);
	return { groups: row?.groups, owed: row?.owed, refunds: row?.refunds };
}

/** the change rows a gift's payment owes the read API's changed-gifts walk, by the sponsor's payment id. */
async function changeRows(providerTxnId: string): Promise<number | undefined> {
	const row = await first<{ n: number }>(
		stmt(
			`select count(*) as n from gift_change c join payment p on p.id = c.payment_id
			 where p.provider_txn_id = ?`,
			providerTxnId
		)
	);
	return row?.n;
}

async function giftRow(donationId: string) {
	const row = await first<{ receipt_sent_at: number | null; tribute_notified_at: number | null }>(
		stmt('select receipt_sent_at, tribute_notified_at from donation where id = ?', donationId)
	);
	return { receiptSentAt: row?.receipt_sent_at, tributeNotifiedAt: row?.tribute_notified_at };
}

describe('settleEvent() — a gift the sponsor took', () => {
	it('settles the payment, posts and queues nothing, and tells staff alone', async () => {
		const giftId = await pendingGift();
		const mail = mailer();

		const result = await settleEvent(deps(giftId, mail.port), SETTLED());

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const row = await first<{ status: string; amount_minor: number }>(
			stmt('select status, amount_minor from payment where provider_txn_id = ?', PAYMENT_ID)
		);
		expect(row?.status).toBe('succeeded');
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(await giftRow(giftId)).toEqual({ receiptSentAt: null, tributeNotifiedAt: null });
	});

	it('changes nothing and tells nobody when the same settlement arrives again', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		const mail = mailer();

		const again = await settleEvent(deps(giftId, mail.port), SETTLED());

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toEqual([]);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
	});
});

describe('settleEvent() — a refund of a gift the sponsor took', () => {
	it('records the refund with no notice owed, and posts and mails nothing', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		const mail = mailer();

		const result = await settleEvent(deps(giftId, mail.port), REFUNDED());

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const refund = await first<{
			provider: string;
			status: string;
			amount_minor: number;
			notice_owed_since: number | null;
		}>(
			stmt(`select provider, status, amount_minor, notice_owed_since from payment
			 where provider_txn_id = 'rev_1'`)
		);
		expect(refund).toMatchObject({
			provider: 'sponsor',
			status: 'succeeded',
			amount_minor: 10_000,
			notice_owed_since: null
		});
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 1 });
		expect(mail.sent).toEqual([]);

		const later = mailer();
		await sendOwedRefundNotices({ db, email: later.port }, new Date('2026-12-31T00:00:00Z'));
		expect(later.sent).toEqual([]);
	});

	it('changes nothing when the same refund arrives again', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		await settleEvent(deps(giftId, mailer().port), REFUNDED());
		const mail = mailer();

		const again = await settleEvent(deps(giftId, mail.port), REFUNDED());

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toEqual([]);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 1 });
	});

	it('records a partial refund as its row alone, owing no notice and mailing nobody', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		const mail = mailer();
		const partial = { gift: 4_000, gift_fee_cover: 0, contribution: 0, contribution_fee_cover: 0 };

		const result = await settleEvent(
			deps(giftId, mail.port, 'refund', { amount: partial }),
			REFUNDED()
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const refund = await first<{ amount_minor: number; notice_owed_since: number | null }>(
			stmt(`select amount_minor, notice_owed_since from payment where provider_txn_id = 'rev_1'`)
		);
		expect(refund).toEqual({ amount_minor: 4_000, notice_owed_since: null });
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 1 });
		expect(mail.sent).toEqual([]);
		const later = mailer();
		await sendOwedRefundNotices({ db, email: later.port }, new Date('2026-12-31T00:00:00Z'));
		expect(later.sent).toEqual([]);
	});

	it('tells staff and writes no refund for a refund naming a gift this site never recorded', async () => {
		const mail = mailer();

		const result = await settleEvent(
			deps(crypto.randomUUID(), mail.port, 'refund', {
				payment_id: 'pay_elsewhere',
				gift_id: 'gift_never_recorded'
			}),
			REFUNDED()
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		expect(mail.sent.map((message) => message.to)).toEqual(['ops@hope.example']);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
	});

	it('answers not_yet and writes nothing for a refund before its payment settled', async () => {
		const giftId = await pendingGift();

		const result = await settleEvent(deps(giftId, mailer().port), REFUNDED());

		expect(result).toMatchObject({ ok: true, outcome: 'not_yet' });
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
	});
});

describe('settleEvent() — a dispute of a gift the sponsor took', () => {
	it('writes nothing and tells nobody for a dispute won with no opening recorded', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		const mail = mailer();

		const result = await settleEvent(deps(giftId, mail.port, 'dispute_won'), DISPUTE_CLOSED());

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		expect(mail.sent).toEqual([]);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
	});

	it('answers the opening the same once the dispute reads won, so the pull passes it', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		const mail = mailer();

		const result = await settleEvent(deps(giftId, mail.port, 'dispute_won'), DISPUTED());

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		expect(mail.sent).toEqual([]);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
	});

	it('puts back a dispute won after its opening, posting nothing and mailing nobody', async () => {
		const giftId = await pendingGift();
		await settleEvent(deps(giftId, mailer().port), SETTLED());
		const opened = await settleEvent(deps(giftId, mailer().port, 'dispute_opened'), DISPUTED());
		expect(opened).toMatchObject({ ok: true, outcome: 'updated' });
		const mail = mailer();

		const result = await settleEvent(deps(giftId, mail.port, 'dispute_won'), DISPUTE_CLOSED());

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const row = await first<{ status: string; outcome: string | null }>(
			stmt(`select payment.status, dispute.outcome from payment
			 join dispute on dispute.payment_id = payment.id
			 where payment.provider_txn_id = 'rev_1'`)
		);
		expect(row).toEqual({ status: 'cancelled', outcome: 'won' });
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 1 });
		expect(mail.sent).toEqual([]);
	});
});

/** the sponsor's partner API answering each path from `routes`, and anything else a 404. */
function partner(routes: Readonly<Record<string, unknown>>) {
	const fetch: typeof globalThis.fetch = async (input) => {
		const path = new URL(new Request(input).url).pathname;
		const found = Object.entries(routes).find(([suffix]) => path.endsWith(suffix));
		return found === undefined
			? Response.json({ code: 'not_found' }, { status: 404 })
			: Response.json(found[1]);
	};
	const provider = createSponsorProvider({ apiKey: 'spk_test', eventsSecret: 'whsec_AAAA', fetch });
	return { db, provider, processors: soleProcessor(provider) };
}

describe('settleEvent() — a crypto gift the sponsor took', () => {
	const COIN_ID = 'pay_coin_1';
	const REPEAT_ID = 'pay_coin_2';

	/** the pending gift a sponsored crypto quote leaves behind: a deposit address and the coin it takes. */
	async function pendingCoinGift(): Promise<string> {
		const donationId = crypto.randomUUID();
		const donor = parseContact({
			kind: 'individual',
			first_name: 'Ada',
			last_name: 'Okafor',
			primary_email: 'ada@example.org'
		});
		if (!donor.ok) throw new Error('the fixture donor did not parse');
		const result = await recordDonation(db, {
			donationId,
			donor: donor.value,
			formId: FORM_ID,
			origin: null,
			currency: 'USD',
			processor: 'sponsor',
			totalMinor: 10_330,
			feeMinor: 330,
			lines: [{ label: 'Donation', revenueAccountId, amountMinor: 10_330 }],
			method: 'crypto',
			providerTxnId: COIN_ID,
			deposit: {
				coin: 'usdttrc20',
				network: 'Tron',
				validUntil: new Date('2026-12-04T10:00:00.000Z')
			},
			occurredAt: new Date('2026-11-27T09:00:00.000Z'),
			consentedToContact: false,
			note: undefined,
			tribute: null,
			programId: null
		});
		if (!result.ok) throw new Error(`the fixture gift was not recorded: ${result.detail}`);
		return donationId;
	}

	/** a coin payment as the sponsor reads it once the coins arrived, its four parts restated to them. */
	const arrived = (id: string, giftId: string | null, over: Record<string, unknown> = {}) => ({
		id,
		...(giftId === null ? {} : { gift_id: giftId }),
		status: 'succeeded',
		method: 'crypto',
		amount: { gift: 8_000, gift_fee_cover: 264, contribution: 0, contribution_fee_cover: 0 },
		currency: 'usd',
		occurred_at: OCCURRED_AT,
		arrival: {
			coin: 'usdttrc20',
			coin_amount: '82.64',
			valued_by: 'arrival_rate',
			repeat_of: null
		},
		...over
	});

	it('settles at the restated parts, records the coin that arrived, and posts nothing', async () => {
		const giftId = await pendingCoinGift();
		const mail = mailer();

		const result = await settleEvent(
			{ ...partner({ [`/payments/${COIN_ID}`]: arrived(COIN_ID, giftId) }), email: mail.port },
			event('evt_c1', 'payment.settled', { id: COIN_ID })
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const row = await first<{
			status: string;
			amount_minor: number;
			coin: string;
			coin_amount: string;
			total_minor: number;
			fee_minor: number;
			line: number;
		}>(
			stmt(
				`select p.status, p.amount_minor, p.coin, p.coin_amount, d.total_minor, d.fee_minor,
				        (select line_total_minor from line_item where donation_id = d.id) as line
				 from payment p join donation d on d.id = p.donation_id where p.provider_txn_id = ?`,
				COIN_ID
			)
		);
		// restated from the 10,330 quoted to the 8,264 that arrived, the cover split in the ratio quoted.
		expect(row).toEqual({
			status: 'succeeded',
			amount_minor: 8_264,
			coin: 'usdttrc20',
			coin_amount: '82.64',
			total_minor: 8_264,
			fee_minor: 264,
			line: 8_264
		});
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('ends the wait on an address nobody paid, so the donor is no longer told it is waiting', async () => {
		const giftId = await pendingCoinGift();
		const expired = {
			id: COIN_ID,
			gift_id: giftId,
			status: 'cancelled',
			method: 'crypto',
			amount: { gift: 10_000, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
			currency: 'usd',
			occurred_at: OCCURRED_AT
		};

		const result = await settleEvent(
			{ ...partner({ [`/payments/${COIN_ID}`]: expired }), email: mailer().port },
			event('evt_c0', 'payment.expired', { id: COIN_ID, method: 'crypto' })
		);

		expect(result.ok).toBe(true);
		const row = await first<{ status: string }>(
			stmt('select status from payment where provider_txn_id = ?', COIN_ID)
		);
		expect(row?.status).toBe('cancelled');
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
	});

	it('skips an expiry whose payment still reads pending, so the pull goes on to the next event', async () => {
		const giftId = await pendingCoinGift();
		const pending = {
			id: COIN_ID,
			gift_id: giftId,
			status: 'pending',
			method: 'crypto',
			amount: { gift: 10_000, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
			currency: 'usd',
			occurred_at: OCCURRED_AT
		};

		const result = await settleEvent(
			{ ...partner({ [`/payments/${COIN_ID}`]: pending }), email: mailer().port },
			event('evt_c0', 'payment.expired', { id: COIN_ID, method: 'crypto' })
		);

		// `not_yet` would hold the pull here (../payouts/pull.ts); the gift stays as it was.
		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		const row = await first<{ status: string }>(
			stmt('select status from payment where provider_txn_id = ?', COIN_ID)
		);
		expect(row?.status).toBe('pending');
	});

	it('tells staff when the same payment is read again with a different amount of the coin', async () => {
		const giftId = await pendingCoinGift();
		await settleEvent(
			{
				...partner({ [`/payments/${COIN_ID}`]: arrived(COIN_ID, giftId) }),
				email: mailer().port
			},
			event('evt_c1', 'payment.settled', { id: COIN_ID })
		);
		const mail = mailer();
		const corrected = arrived(COIN_ID, giftId, {
			arrival: { coin: 'usdttrc20', coin_amount: '90', valued_by: 'arrival_rate', repeat_of: null }
		});

		const again = await settleEvent(
			{ ...partner({ [`/payments/${COIN_ID}`]: corrected }), email: mail.port },
			event('evt_c6', 'payment.settled', { id: COIN_ID })
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		// the figures the first read recorded stand.
		const row = await first<{ coin_amount: string }>(
			stmt('select coin_amount from payment where provider_txn_id = ?', COIN_ID)
		);
		expect(row?.coin_amount).toBe('82.64');
	});

	it('changes nothing when the same arrival is read again', async () => {
		const giftId = await pendingCoinGift();
		const routes = { [`/payments/${COIN_ID}`]: arrived(COIN_ID, giftId) };
		await settleEvent(
			{ ...partner(routes), email: mailer().port },
			event('evt_c1', 'payment.settled', { id: COIN_ID })
		);
		const mail = mailer();

		const again = await settleEvent(
			{ ...partner(routes), email: mail.port },
			event('evt_c2', 'payment.settled', { id: COIN_ID })
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toEqual([]);
	});

	it('records a deposit sent again as a gift of its own from the same donor, posting nothing', async () => {
		const giftId = await pendingCoinGift();
		const routes = {
			[`/payments/${COIN_ID}`]: arrived(COIN_ID, giftId),
			[`/payments/${REPEAT_ID}`]: arrived(REPEAT_ID, null, {
				amount: { gift: 2_000, gift_fee_cover: 66, contribution: 0, contribution_fee_cover: 0 },
				arrival: {
					coin: 'usdttrc20',
					coin_amount: '20.66',
					valued_by: 'processor_estimate',
					repeat_of: COIN_ID
				}
			})
		};
		await settleEvent(
			{ ...partner(routes), email: mailer().port },
			event('evt_c1', 'payment.settled', { id: COIN_ID })
		);
		const mail = mailer();

		const result = await settleEvent(
			{ ...partner(routes), email: mail.port },
			event('evt_c3', 'payment.settled', { id: REPEAT_ID })
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [repeat] = await all<{
			donation_id: string;
			amount_minor: number;
			parent: string | null;
			coin_amount: string;
			same_donor: number;
			status: string;
		}>(
			stmt(
				`select p.donation_id, p.amount_minor, parent.provider_txn_id as parent, p.coin_amount, p.status,
				        d.contact_id = first.contact_id as same_donor
				 from payment p
				 join donation d on d.id = p.donation_id
				 join payment parent on parent.id = p.parent_payment_id
				 join donation first on first.id = parent.donation_id
				 where p.provider_txn_id = ?`,
				REPEAT_ID
			)
		);
		expect(repeat).toMatchObject({
			amount_minor: 2_066,
			parent: COIN_ID,
			coin_amount: '20.66',
			same_donor: 1,
			status: 'succeeded'
		});
		expect(repeat?.donation_id).not.toBe(giftId);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		// the deposit reaches the changed-gifts walk once, and a replay adds no second row.
		expect(await changeRows(REPEAT_ID)).toBe(1);

		const again = await settleEvent(
			{ ...partner(routes), email: mailer().port },
			event('evt_c4', 'payment.settled', { id: REPEAT_ID })
		);
		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(await changeRows(REPEAT_ID)).toBe(1);
	});

	it('tells staff of no new gift for a deposit sent again that the same read reports sent back', async () => {
		const giftId = await pendingCoinGift();
		const routes = {
			[`/payments/${COIN_ID}`]: arrived(COIN_ID, giftId),
			[`/payments/${REPEAT_ID}`]: arrived(REPEAT_ID, null, {
				amount: { gift: 2_000, gift_fee_cover: 66, contribution: 0, contribution_fee_cover: 0 },
				arrival: {
					coin: 'usdttrc20',
					coin_amount: '20.66',
					valued_by: 'arrival_rate',
					repeat_of: COIN_ID
				},
				also_refunded: { reversal_id: 'rev_9', occurred_at: '2026-11-28T10:00:00Z' }
			})
		};
		await settleEvent(
			{ ...partner(routes), email: mailer().port },
			event('evt_c1', 'payment.settled', { id: COIN_ID })
		);
		const mail = mailer();

		const result = await settleEvent(
			{ ...partner(routes), email: mail.port },
			event('evt_c5', 'payment.settled', { id: REPEAT_ID })
		);

		// the deposit is recorded and its refund with it, so the gift never stands as money kept.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(mail.sent).toEqual([]);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 1 });
		const repeat = await first<{ status: string }>(
			stmt(`select status from payment where provider_txn_id = ?`, REPEAT_ID)
		);
		expect(repeat?.status).toBe('succeeded');
	});
});

describe('settleEvent() — a repeating gift the sponsor took', () => {
	const CONTACT_ID = '019fb300-0000-7000-8000-000000000001';
	const AUTHORIZED_ID = '019fb301-0000-7000-8000-000000000001';
	// the sponsor's parts sum to more than the 2_575 the donor authorized, so a plan or gift taking its
	// figure from the authorization rather than from what was collected shows.
	const COLLECTED = { gift: 2_600, gift_fee_cover: 80, contribution: 0, contribution_fee_cover: 0 };
	const RECURRING = {
		id: 'rec_1',
		gift_id: AUTHORIZED_ID,
		customer_id: 'cus_1',
		state: 'active',
		interval: 'monthly',
		amount: COLLECTED,
		next_charge_at: '2026-12-27T10:00:00Z',
		latest_payment_id: 'pay_r1',
		ended_at: null
	};
	const charge = (id: string) => ({
		id,
		gift_id: AUTHORIZED_ID,
		recurring_id: 'rec_1',
		status: 'succeeded',
		method: 'card',
		amount: COLLECTED,
		currency: 'usd',
		occurred_at: OCCURRED_AT
	});
	const charged = (eventId: string, paymentId: string) =>
		event(eventId, 'recurring.charged', { recurring: RECURRING, payment: { id: paymentId } });

	beforeEach(async () => {
		await run(
			stmt(
				`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
				 values (?, 'individual', 'Ada Okafor', 'ada@example.org', 0, 0)`,
				CONTACT_ID
			)
		);
		// the gift `mintCommitment` records when the donor authorizes the commitment, through the writer it calls.
		const written = await recordAuthorizedGift(db, {
			donationId: AUTHORIZED_ID,
			contactId: CONTACT_ID,
			formId: FORM_ID,
			origin: 'https://acme.org',
			currency: 'USD',
			totalMinor: 2_575,
			feeMinor: 75,
			lines: [{ label: 'Donation', revenueAccountId, amountMinor: 2_575 }],
			note: undefined,
			tribute: null,
			programId: null,
			occurredAt: new Date('2026-11-27T09:00:00.000Z')
		});
		if (!written.ok) throw new Error(`the authorized gift was not written: ${written.detail}`);
	});

	const routes = (over: Record<string, unknown> = {}) => ({
		'/recurring/rec_1': RECURRING,
		'/payments/pay_r1': charge('pay_r1'),
		'/payments/pay_r2': charge('pay_r2'),
		...over
	});

	async function plans() {
		return all<{
			id: string;
			provider: string;
			provider_subscription_id: string;
			provider_customer_id: string;
			interval: string;
			amount_minor: number;
			status: string;
		}>(
			stmt(
				`select id, provider, provider_subscription_id, provider_customer_id, interval, amount_minor, status
				 from recurring_plan`
			)
		);
	}

	it('writes the plan from the gift, interval and parts on the first collection, and claims the gift', async () => {
		const mail = mailer();

		const result = await settleEvent(
			{ ...partner(routes()), email: mail.port },
			charged('evt_r1', 'pay_r1')
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [plan] = await plans();
		expect(plan).toMatchObject({
			provider: 'sponsor',
			provider_subscription_id: 'rec_1',
			provider_customer_id: 'cus_1',
			interval: 'monthly',
			amount_minor: 2_680,
			status: 'active'
		});
		const gift = await first<{ recurring_id: string; total_minor: number; fee_minor: number }>(
			stmt('select recurring_id, total_minor, fee_minor from donation where id = ?', AUTHORIZED_ID)
		);
		expect(gift).toEqual({ recurring_id: plan?.id, total_minor: 2_680, fee_minor: 80 });
		const paid = await first<{ status: string; provider: string }>(
			stmt(`select status, provider from payment where provider_txn_id = 'pay_r1'`)
		);
		expect(paid).toEqual({ status: 'succeeded', provider: 'sponsor' });
		// the sponsor took the money, so its income is booked at the payout and nothing is posted or queued.
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
		// the collection reaches the changed-gifts walk, which no posting would carry it to.
		expect(await changeRows('pay_r1')).toBe(1);
		// the sponsor mails the receipt, so staff's notice is the one mail.
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('records each later collection as a gift of its own under the plan, posting nothing, and no second plan', async () => {
		await settleEvent({ ...partner(routes()), email: mailer().port }, charged('evt_r1', 'pay_r1'));
		const mail = mailer();

		const result = await settleEvent(
			{ ...partner(routes()), email: mail.port },
			charged('evt_r2', 'pay_r2')
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [plan] = await plans();
		const gifts = await all<{ id: string; total_minor: number }>(
			stmt('select id, total_minor from donation where recurring_id = ?', plan?.id ?? '')
		);
		expect(gifts.map((g) => g.total_minor)).toEqual([2_680, 2_680]);
		expect(await plans()).toHaveLength(1);
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 0 });
		expect(await changeRows('pay_r2')).toBe(1);
		// a later collection is no news to staff.
		expect(mail.sent).toEqual([]);
	});

	it('records a collection the same read reports sent back as refunded, and tells staff of no new gift', async () => {
		const mail = mailer();
		const refunded = {
			...charge('pay_r1'),
			also_refunded: { reversal_id: 'rev_r1', occurred_at: '2026-11-28T10:00:00Z' }
		};

		const result = await settleEvent(
			{ ...partner(routes({ '/payments/pay_r1': refunded })), email: mail.port },
			charged('evt_r1', 'pay_r1')
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [plan] = await plans();
		expect(plan).toMatchObject({ provider_subscription_id: 'rec_1', amount_minor: 2_680 });
		expect(await counts()).toEqual({ groups: 0, owed: 0, refunds: 1 });
		const refund = await first<{ amount_minor: number; provider_txn_id: string; parent: string }>(
			stmt(
				`select r.amount_minor, r.provider_txn_id, p.provider_txn_id as parent
				 from payment r join payment p on p.id = r.parent_payment_id
				 where r.direction = 'refund'`
			)
		);
		expect(refund).toEqual({ amount_minor: 2_680, provider_txn_id: 'rev_r1', parent: 'pay_r1' });
		expect(mail.sent).toEqual([]);
	});

	it('records a gift in a state nobody knows as lapsed, and tells staff', async () => {
		await settleEvent({ ...partner(routes()), email: mailer().port }, charged('evt_r1', 'pay_r1'));
		const mail = mailer();
		const odd = { ...RECURRING, state: 'cancelled' };

		const result = await settleEvent(
			{ ...partner(routes({ '/recurring/rec_1': odd })), email: mail.port },
			event('evt_r5', 'recurring.ended', odd)
		);

		expect(result).toMatchObject({ ok: true, outcome: 'stopped' });
		expect((await plans())[0]?.status).toBe('lapsed');
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('cancelled');
	});

	it('answers the same collection again as already recorded', async () => {
		await settleEvent({ ...partner(routes()), email: mailer().port }, charged('evt_r1', 'pay_r1'));

		const again = await settleEvent(
			{ ...partner(routes()), email: mailer().port },
			charged('evt_r1b', 'pay_r1')
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(await plans()).toHaveLength(1);
		expect(await changeRows('pay_r1')).toBe(1);
	});

	it('lapses the plan when the sponsor reports a failed attempt that gave up', async () => {
		await settleEvent({ ...partner(routes()), email: mailer().port }, charged('evt_r1', 'pay_r1'));
		const lapsed = { ...RECURRING, state: 'lapsed' };
		const failed = event('evt_r3', 'recurring.failed', {
			...lapsed,
			failed_attempt: {
				attempt_key: 'att_1',
				attempt_count: 3,
				next_retry_at: null,
				failed_at: '2026-12-27T10:00:00Z',
				amount: 2_575,
				currency: 'usd'
			}
		});

		const result = await settleEvent(
			{ ...partner(routes({ '/recurring/rec_1': lapsed })), email: mailer().port },
			failed
		);

		expect(result).toMatchObject({ ok: true, outcome: 'stopped' });
		expect((await plans())[0]?.status).toBe('lapsed');
	});

	it('ends the plan when the sponsor reports the gift ended', async () => {
		await settleEvent({ ...partner(routes()), email: mailer().port }, charged('evt_r1', 'pay_r1'));
		const ended = { ...RECURRING, state: 'ended', ended_at: '2026-12-01T10:00:00Z' };

		const result = await settleEvent(
			{ ...partner(routes({ '/recurring/rec_1': ended })), email: mailer().port },
			event('evt_r4', 'recurring.ended', ended)
		);

		expect(result).toMatchObject({ ok: true, outcome: 'stopped' });
		expect((await plans())[0]?.status).toBe('cancelled');
	});
});
