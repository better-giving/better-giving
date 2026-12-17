import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseContact } from '$lib/server/contacts/contact-input';
import { postableId } from '$lib/server/db/accounts';
import { createDb } from '$lib/server/db/client';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';
import { recordDonation } from '$lib/server/donations/record';
import { settleEvent } from '$lib/server/donations/settle';
import type { EmailMessage, EmailProvider } from '$lib/server/email/provider';
import { readPublishedConfig } from '$lib/server/forms/published-config';
import { pullSponsorEvents } from '$lib/server/payouts/pull';
import { soleProcessor } from '$lib/server/payments/processors.testing';
import { refusing, type PaymentResult, type SponsorFeed } from '$lib/server/payments/provider';
import { createSponsorProvider, sponsorEvent } from '$lib/server/payments/sponsor';
import { carryingSponsorTransport } from '$lib/server/payments/sponsor-transport';
import { recordReadiness } from '$lib/server/sponsor/readiness';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { mountRoutes } from '../route-request.testing';
import * as sponsorEvents from './api.sponsor.events';

// the hourly pull of a hosted site's sponsor events and the delivery route they also arrive on, at
// exactly `/api/sponsor/events`: what the pull applies, the cursor it keeps, and that an event —
// a settlement or a payout — is applied once however many ways it reaches this deployment. what a
// sponsored gift settles and refunds to is $lib/server/donations/sponsored.db.spec.ts's.
//
// the route runs through react router (../route-request.testing.ts), so the raw body reaches the
// handler unread and the real verifier in ../payments/sponsor.ts is the one that checks it.

const SECRET_BYTES = new Uint8Array(32).map((_, at) => at + 1);
const SECRET = `whsec_${Buffer.from(SECRET_BYTES).toString('base64')}`;
const NOW = new Date('2026-11-27T11:00:00Z');

// storage is per file, not per test ($lib/server/db/database.testing.ts), so each case starts from
// no cursor and no money in the books. foreign keys are off across the deletes and back on after,
// in the order the migration leaves them.
beforeEach(async () => {
	await run(stmt('pragma foreign_keys = off'));
	for (const table of [
		'ledger_entry',
		'entry_group',
		'sponsor_event_cursor',
		'sponsor_readiness',
		'quickbooks_sync',
		'pledge',
		'line_item',
		'payment',
		'donation',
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
	await run(stmt('pragma foreign_keys = on'));
});

/** the headers the sponsor sends with `body`, signed with `secret` at `at` (unix seconds). */
function deliveryHeaders(
	secret: string,
	body: string,
	at: number,
	id = 'msg_test'
): Record<string, string> {
	const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
	const signature = createHmac('sha256', key).update(`${id}.${at}.${body}`).digest('base64');
	return {
		'content-type': 'application/json',
		'webhook-id': id,
		'webhook-timestamp': String(at),
		'webhook-signature': `v1,${signature}`
	};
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

/** the partner API: `payments` and `reversals` answered by id, and anything else a 404. */
function partnerApi(payments: readonly unknown[] = [], reversals: readonly unknown[] = []) {
	const fetch: typeof globalThis.fetch = async (input) => {
		const path = new URL(new Request(input).url).pathname;
		const id = path.slice(path.lastIndexOf('/') + 1);
		const found =
			(path.includes('/reversals/') ? reversals : payments).find(
				(one) => (one as { id: string }).id === id
			) ?? null;
		return found === null
			? Response.json({ code: 'not_found' }, { status: 404 })
			: Response.json(found);
	};
	return {
		fetch,
		provider: createSponsorProvider({ apiKey: 'spk_test', eventsSecret: SECRET, fetch })
	};
}

type Envelope = { readonly seq: number; readonly payload: Record<string, unknown> };

/** a body the sponsor never pushed, with the sequence the feed gives it: `seq` on the body. */
function envelope(seq: number, payload: Record<string, unknown>): Envelope {
	return { seq, payload: { ...payload, seq } };
}

/** a feed answering each page from `events`, the way `readSponsorFeed` pages one. */
function feed(events: readonly Envelope[], pageSize = 2) {
	const asked: number[] = [];
	const sponsorFeed: Feed = async (after) => {
		asked.push(after);
		const rest = events.filter((one) => one.seq > after);
		const page = rest.slice(0, pageSize);
		const last = page.at(-1)?.seq ?? after;
		const more = rest.length > page.length;
		const envelopes = page.map(({ seq, payload }) => ({ ...payload, seq }));
		return { ok: true as const, value: { events: envelopes, next: last, more } };
	};
	return { sponsorFeed, asked };
}

type Feed = (after: number) => Promise<PaymentResult<SponsorFeed>>;

function deps(
	provider: ReturnType<typeof partnerApi>['provider'],
	sponsorFeed: Feed,
	email: EmailProvider = mailer().port
) {
	return {
		db: createDb(client),
		provider,
		processors: soleProcessor(provider),
		email,
		sponsorFeed
	};
}

async function cursor(): Promise<number | null> {
	const row = await first<{ seq: number }>(stmt(`select seq from sponsor_event_cursor`));
	return row?.seq ?? null;
}

async function payoutLines(key: string) {
	return all<{ account_id: string; amount_minor: number }>(
		stmt(
			`select e.account_id, e.amount_minor from ledger_entry e
			 join entry_group g on g.id = e.entry_group_id
			 where g.source_type = 'payout' and g.source_id = ?`,
			key
		)
	);
}

function settled(payoutId: string, seq: number): Envelope {
	const payload = {
		id: `evt_${payoutId}`,
		created_at: '2026-11-27T10:00:00Z',
		type: 'payout.settled',
		data: {
			payout_id: payoutId,
			amount: 50_000,
			currency: 'usd',
			settled_at: '2026-11-27T09:00:00Z',
			payment_ids: []
		}
	};
	return { seq, payload };
}

function returned(returnId: string, seq: number): Envelope {
	const payload = {
		id: `evt_${returnId}`,
		created_at: '2026-11-27T10:30:00Z',
		type: 'payout.returned',
		data: {
			return_id: returnId,
			payout_id: 'po_returned_of',
			amount: 2_000,
			currency: 'usd',
			returned_at: '2026-11-27T09:30:00Z'
		}
	};
	return { seq, payload };
}

/** a payout the ledger refuses: `data` is the settled body with `refused` laid over it. */
function refusedPayout(payoutId: string, seq: number, refused: Record<string, unknown>): Envelope {
	const { payload } = settled(payoutId, seq);
	return { seq, payload: { ...payload, data: { ...(payload.data as object), ...refused } } };
}

/** `payment.settled` for `pay_unsettled`, the one payment the specs below hold back. */
function settlementOfHeld(seq: number): Envelope {
	return envelope(seq, {
		id: `evt_settled_held_${seq}`,
		created_at: '2026-11-27T10:00:00Z',
		type: 'payment.settled',
		data: { id: 'pay_unsettled' }
	});
}

/** the sponsor's `GET /payments/pay_unsettled`, in the `status` it reads now. */
function heldPayment(giftId: string, status: 'pending' | 'succeeded') {
	return {
		id: 'pay_unsettled',
		gift_id: giftId,
		status,
		method: 'card',
		amount: { gift: 9_670, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
		currency: 'usd',
		occurred_at: '2026-11-27T09:00:00Z'
	};
}

async function payoutGroups(): Promise<number> {
	const row = await first<{ groups: number }>(
		stmt(`select count(*) as groups from entry_group where source_type = 'payout'`)
	);
	return row?.groups ?? -1;
}

async function paymentStatus(providerTxnId: string): Promise<unknown> {
	return (await first(stmt(`select status from payment where provider_txn_id = ?`, providerTxnId)))
		?.status;
}

/** a gift recorded at authorization, its payment row `pending` under `providerTxnId`. */
async function pendingGift(giftId: string, formId: string, providerTxnId: string) {
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			formId,
			postableId('donationsDeductible')
		)
	);
	const donor = parseContact({
		kind: 'individual',
		first_name: 'Ada',
		primary_email: `${giftId}@example.org`
	});
	if (!donor.ok) throw new Error('the fixture donor did not parse');
	const recorded = await recordDonation(createDb(client), {
		donationId: giftId,
		donor: donor.value,
		formId,
		origin: 'https://acme.org',
		currency: 'USD',
		processor: 'sponsor',
		totalMinor: 10_000,
		feeMinor: 330,
		lines: [
			{
				label: 'Donation',
				revenueAccountId: postableId('donationsDeductible'),
				amountMinor: 10_000
			}
		],
		method: 'card',
		providerTxnId,
		occurredAt: new Date('2026-11-27T09:00:00Z'),
		consentedToContact: false,
		note: undefined,
		tribute: null,
		programId: null
	});
	if (!recorded.ok) throw new Error(recorded.detail);
}

describe('pullSponsorEvents()', () => {
	it('applies every event past the cursor and keeps the last sequence applied through', async () => {
		const { sponsorFeed } = feed([settled('po_pull_1', 1), settled('po_pull_2', 2)]);

		await pullSponsorEvents(deps(partnerApi().provider, sponsorFeed), NOW);

		expect(await cursor()).toBe(2);
		expect(await payoutLines('settled:po_pull_1')).toHaveLength(2);
		expect(await payoutLines('settled:po_pull_2')).toHaveLength(2);
	});

	it('asks after the cursor it kept, so a restart resumes where it stopped', async () => {
		const first = feed([settled('po_resume_1', 1), settled('po_resume_2', 2)]);
		await pullSponsorEvents(deps(partnerApi().provider, first.sponsorFeed), NOW);

		const second = feed([
			settled('po_resume_1', 1),
			settled('po_resume_2', 2),
			settled('po_resume_3', 3)
		]);
		await pullSponsorEvents(deps(partnerApi().provider, second.sponsorFeed), NOW);

		expect(second.asked).toEqual([2]);
		expect(await cursor()).toBe(3);
		expect(await payoutLines('settled:po_resume_3')).toHaveLength(2);
	});

	it('applies a payout once when it arrives by delivery and again through the pull', async () => {
		const event = settled('po_replay_1', 1);
		const { provider } = partnerApi();
		const read = sponsorEvent(event.payload);
		if (!read.ok) throw new Error(read.detail);
		await settleEvent(deps(provider, feed([]).sponsorFeed), read.value);

		await pullSponsorEvents(deps(provider, feed([event]).sponsorFeed), NOW);

		expect(await payoutLines('settled:po_replay_1')).toEqual([
			{ account_id: postableId('bankCash'), amount_minor: 50_000 },
			{ account_id: postableId('grantIncome'), amount_minor: -50_000 }
		]);
		expect(await cursor()).toBe(1);
	});

	it('stops at an event worth sending again, keeping the cursor at the event applied', async () => {
		const giftId = crypto.randomUUID();
		await pendingGift(giftId, 'frm_pull_refund', 'pay_unsettled');
		// a settlement this app never saw pushed, of a payment the sponsor still reads as pending.
		const { sponsorFeed } = feed([
			settled('po_before', 1),
			envelope(2, {
				id: 'evt_settled_early',
				created_at: '2026-11-27T10:00:00Z',
				type: 'payment.settled',
				data: { id: 'pay_unsettled' }
			})
		]);

		const { provider } = partnerApi([
			{
				id: 'pay_unsettled',
				gift_id: giftId,
				status: 'pending',
				method: 'card',
				amount: {
					gift: 10_000,
					gift_fee_cover: 330,
					contribution: 0,
					contribution_fee_cover: 0
				},
				currency: 'usd',
				occurred_at: '2026-11-27T09:00:00Z'
			}
		]);
		await pullSponsorEvents(deps(provider, sponsorFeed), NOW);

		expect(await cursor()).toBe(1);
		expect(await payoutLines('settled:po_before')).toHaveLength(2);
		expect(
			(await first(stmt(`select status from payment where provider_txn_id = 'pay_unsettled'`)))
				?.status
		).toBe('pending');
	});

	it('applies nothing after an event held back, and carries on from it once the sponsor reads it settled', async () => {
		const giftId = crypto.randomUUID();
		await pendingGift(giftId, 'frm_pull_held', 'pay_unsettled');
		const events = [settled('po_held_1', 1), settlementOfHeld(2), settled('po_held_3', 3)];

		await pullSponsorEvents(
			deps(partnerApi([heldPayment(giftId, 'pending')]).provider, feed(events, 5).sponsorFeed),
			NOW
		);

		expect(await cursor()).toBe(1);
		expect(await payoutLines('settled:po_held_1')).toHaveLength(2);
		expect(await payoutLines('settled:po_held_3')).toEqual([]);
		expect(await paymentStatus('pay_unsettled')).toBe('pending');

		const resumed = feed(events, 5);
		await pullSponsorEvents(
			deps(partnerApi([heldPayment(giftId, 'succeeded')]).provider, resumed.sponsorFeed),
			NOW
		);

		expect(resumed.asked).toEqual([1]);
		expect(await cursor()).toBe(3);
		expect(await paymentStatus('pay_unsettled')).toBe('succeeded');
		expect(await payoutLines('settled:po_held_1')).toHaveLength(2);
		expect(await payoutLines('settled:po_held_3')).toHaveLength(2);
	});

	it('holds the cursor at an event whose settlement the sponsor could not be asked for, and resumes there', async () => {
		const giftId = crypto.randomUUID();
		await pendingGift(giftId, 'frm_pull_down', 'pay_unsettled');
		const events = [settled('po_down_1', 1), settlementOfHeld(2), settled('po_down_3', 3)];
		const down = createSponsorProvider({
			apiKey: 'spk_test',
			eventsSecret: SECRET,
			fetch: async () => Response.json({ code: 'provider_error' }, { status: 502 })
		});

		await pullSponsorEvents(deps(down, feed(events, 5).sponsorFeed), NOW);

		expect(await cursor()).toBe(1);
		expect(await payoutLines('settled:po_down_3')).toEqual([]);
		expect(await paymentStatus('pay_unsettled')).toBe('pending');

		await pullSponsorEvents(
			deps(partnerApi([heldPayment(giftId, 'succeeded')]).provider, feed(events, 5).sponsorFeed),
			NOW
		);

		expect(await cursor()).toBe(3);
		expect(await paymentStatus('pay_unsettled')).toBe('succeeded');
		expect(await payoutLines('settled:po_down_3')).toHaveLength(2);
	});

	it('pages through a feed of five events, asking after the last sequence of each page', async () => {
		const events = [1, 2, 3, 4, 5].map((seq) => settled(`po_page_${seq}`, seq));
		const { sponsorFeed, asked } = feed(events, 2);

		await pullSponsorEvents(deps(partnerApi().provider, sponsorFeed), NOW);

		expect(asked).toEqual([0, 2, 4]);
		expect(await cursor()).toBe(5);
		expect(await payoutLines('settled:po_page_5')).toHaveLength(2);
	});

	it('stops after ten pages of a backlog and reads the rest on the next run', async () => {
		const events = Array.from({ length: 11 }, (_, at) => settled(`po_backlog_${at + 1}`, at + 1));
		const firstRun = feed(events, 1);

		await pullSponsorEvents(deps(partnerApi().provider, firstRun.sponsorFeed), NOW);

		expect(firstRun.asked).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
		expect(await cursor()).toBe(10);
		expect(await payoutLines('settled:po_backlog_11')).toEqual([]);

		const nextRun = feed(events, 1);
		await pullSponsorEvents(deps(partnerApi().provider, nextRun.sponsorFeed), NOW);

		expect(nextRun.asked).toEqual([10]);
		expect(await cursor()).toBe(11);
		expect(await payoutLines('settled:po_backlog_11')).toHaveLength(2);
	});

	it('books a returned payout under its return id, and a pull of it again changes nothing', async () => {
		const event = returned('ret_pull_1', 1);

		await pullSponsorEvents(deps(partnerApi().provider, feed([event]).sponsorFeed), NOW);
		await run(stmt(`delete from sponsor_event_cursor`));
		await pullSponsorEvents(deps(partnerApi().provider, feed([event]).sponsorFeed), NOW);

		const lines = await payoutLines('returned:ret_pull_1');
		expect(lines).toHaveLength(2);
		expect(lines).toEqual(
			expect.arrayContaining([
				{ account_id: postableId('grantIncome'), amount_minor: 2_000 },
				{ account_id: postableId('bankCash'), amount_minor: -2_000 }
			])
		);
		expect(await cursor()).toBe(1);
	});

	it.each([
		['a currency the ledger refuses', { currency: 'us' }, 'bad_currency'],
		['an amount of nothing', { amount: 0 }, 'zero_amount']
	])(
		'tells staff of a payout with %s, posts nothing, and passes it in the pull',
		async (_, refused, code) => {
			await run(
				stmt(`insert into org_profile (id, legal_name, notification_email, created_at, updated_at)
				 values ('default', 'Hope Foundation', 'ops@hope.example', 0, 0)`)
			);
			const mail = mailer();
			const events = [refusedPayout('po_refused', 1, refused), settled('po_after_refused', 2)];

			await pullSponsorEvents(
				deps(partnerApi().provider, feed(events, 5).sponsorFeed, mail.port),
				NOW
			);

			expect(await payoutLines('settled:po_refused')).toEqual([]);
			expect(await payoutGroups()).toBe(1);
			expect(await cursor()).toBe(2);
			expect(await payoutLines('settled:po_after_refused')).toHaveLength(2);
			expect(mail.sent.map((message) => message.to)).toEqual(['ops@hope.example']);
			expect(mail.sent[0]?.text).toContain(code);
		}
	);

	it('changes nothing when the pull returns an event a delivery already applied', async () => {
		const event = settled('po_pushed', 1);
		const { provider } = partnerApi();
		const read = sponsorEvent(event.payload);
		if (!read.ok) throw new Error(read.detail);
		await settleEvent(deps(provider, feed([]).sponsorFeed), read.value);
		// a delivery never moves the cursor; it stands at 1 here as a run that already passed this
		// event would leave it, and the sponsor hands the event back.
		await run(
			stmt(`insert into sponsor_event_cursor (id, seq, updated_at) values ('sponsor', 1, 0)`)
		);

		await pullSponsorEvents(deps(provider, feed([event]).sponsorFeed), NOW);

		expect(await payoutLines('settled:po_pushed')).toHaveLength(2);
		expect(await cursor()).toBe(1);
	});

	it('leaves the cursor where it was when the feed cannot be read', async () => {
		const unreadable: Feed = async () => ({
			ok: false as const,
			reason: 'unreachable' as const,
			detail: 'no answer'
		});

		await pullSponsorEvents(deps(partnerApi().provider, unreadable), NOW);

		expect(await cursor()).toBeNull();
	});

	it('does nothing where this deployment holds no sponsor', async () => {
		const stripe = refusing('stripe', 'not_configured', 'no Stripe key in this spec.');
		const asked: number[] = [];
		await pullSponsorEvents(
			{
				db: createDb(client),
				provider: stripe,
				processors: soleProcessor(stripe),
				email: mailer().port,
				sponsorFeed: async (after: number) => {
					asked.push(after);
					return { ok: true, value: { events: [], next: after, more: false } };
				}
			},
			NOW
		);
		expect(asked).toEqual([]);
	});
});

/** the delivery route as the deployment mounts it: no layout, and the spec env with the sponsor set. */
const route = mountRoutes([{ path: 'api/sponsor/events', module: sponsorEvents }]);
const ADDRESS = 'https://give.example.org/api/sponsor/events';
const env = readEnv({}, specRateLimiters());

function configured(): Env {
	return { ...env, SPONSOR_API_KEY: 'spk_test', SPONSOR_EVENTS_SECRET: SECRET } as Env;
}

// the whole of every 401's body: it names no secret and no variable, so the sponsor's dashboard
// shows nothing about how this deployment is configured.
const SIGNATURE_REFUSED = { message: 'The delivery’s signature did not verify.' };

/** one delivery of `body`, signed with `secret`, stamped `at`. */
function deliver(body: string, secret = SECRET, at = Math.floor(Date.now() / 1000)) {
	const headers = new Headers(deliveryHeaders(secret, body, at));
	return route(new Request(ADDRESS, { method: 'POST', headers, body }), { env: configured() });
}

describe('POST /api/sponsor/events', () => {
	it('books a settled payout as grant income off bank cash', async () => {
		const response = await deliver(JSON.stringify(settled('po_delivered', 1).payload));

		expect(response.status).toBe(204);
		expect(await response.text()).toBe('');
		expect(await payoutLines('settled:po_delivered')).toEqual([
			{ account_id: postableId('bankCash'), amount_minor: 50_000 },
			{ account_id: postableId('grantIncome'), amount_minor: -50_000 }
		]);
		// only the pull moves the cursor, from the feed's own sequence.
		expect(await cursor()).toBeNull();
	});

	it('books a returned payout under its return id, and the same delivery sent again changes nothing', async () => {
		const body = JSON.stringify(returned('ret_delivered', 1).payload);
		const once = await deliver(body);
		const again = await deliver(body, SECRET, Math.floor(Date.now() / 1000) + 1);

		expect(once.status).toBe(204);
		expect(again.status).toBe(204);
		expect(await again.text()).toBe('');
		const lines = await payoutLines('returned:ret_delivered');
		expect(lines).toHaveLength(2);
		expect(lines).toEqual(
			expect.arrayContaining([
				{ account_id: postableId('grantIncome'), amount_minor: 2_000 },
				{ account_id: postableId('bankCash'), amount_minor: -2_000 }
			])
		);
	});

	it('answers 204 and posts nothing for a payout the ledger refuses', async () => {
		const response = await deliver(
			JSON.stringify(refusedPayout('po_refused_route', 1, { currency: 'us' }).payload)
		);

		expect(response.status).toBe(204);
		expect(await response.text()).toBe('');
		expect(await payoutGroups()).toBe(0);
	});

	it('answers a signed test event 204 with no body, and posts nothing', async () => {
		const response = await deliver(
			JSON.stringify({
				id: 'evt_test_1',
				seq: 0,
				type: 'test',
				created_at: '2026-11-27T10:00:00Z',
				data: {}
			})
		);

		expect(response.status).toBe(204);
		expect(await response.text()).toBe('');
		expect(await payoutGroups()).toBe(0);
	});

	it('accepts a delivery carrying two signatures when only one is made with the secret', async () => {
		const body = JSON.stringify(settled('po_rotation', 1).payload);
		const at = Math.floor(Date.now() / 1000);
		const old = `whsec_${Buffer.alloc(32, 9).toString('base64')}`;
		const headers = new Headers(deliveryHeaders(SECRET, body, at));
		const stale = deliveryHeaders(old, body, at)['webhook-signature'];
		headers.set('webhook-signature', `${stale} ${headers.get('webhook-signature')}`);

		const response = await route(new Request(ADDRESS, { method: 'POST', headers, body }), {
			env: configured()
		});

		expect(response.status).toBe(204);
		expect(await payoutLines('settled:po_rotation')).toHaveLength(2);
	});

	it.each([
		['pretty-printed', (payload: object) => JSON.stringify(payload, null, 2)],
		[
			'key-reordered',
			(payload: object) => JSON.stringify(Object.fromEntries(Object.entries(payload).reverse()))
		],
		[
			'\\u-escaped',
			(payload: object) => JSON.stringify(payload).replace('payout.settled', 'payout\\u002esettled')
		]
	] as const)('accepts a %s body signed exactly as it was sent', async (name, write) => {
		const payoutId = `po_shape_${name.replace(/\W/g, '')}`;
		const payload = settled(payoutId, 1).payload;
		const body = write(payload);
		expect(body).not.toBe(JSON.stringify(payload));

		const response = await deliver(body);

		expect(response.status).toBe(204);
		expect(await payoutLines(`settled:${payoutId}`)).toHaveLength(2);
	});

	it('refuses a body other than the one that was signed, and posts neither', async () => {
		const signed = JSON.stringify(settled('po_signed_a', 1).payload);
		const sent = JSON.stringify(settled('po_sent_b', 1).payload);
		const headers = new Headers(deliveryHeaders(SECRET, signed, Math.floor(Date.now() / 1000)));

		const response = await route(new Request(ADDRESS, { method: 'POST', headers, body: sent }), {
			env: configured()
		});

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual(SIGNATURE_REFUSED);
		expect(await payoutLines('settled:po_sent_b')).toEqual([]);
		expect(await payoutLines('settled:po_signed_a')).toEqual([]);
	});

	it.each(['webhook-id', 'webhook-timestamp', 'webhook-signature'])(
		'refuses a delivery with no %s header, and posts nothing',
		async (missing) => {
			const body = JSON.stringify(settled('po_headerless', 1).payload);
			const headers = new Headers(deliveryHeaders(SECRET, body, Math.floor(Date.now() / 1000)));
			headers.delete(missing);

			const response = await route(new Request(ADDRESS, { method: 'POST', headers, body }), {
				env: configured()
			});

			expect(response.status).toBe(401);
			expect(await response.json()).toEqual(SIGNATURE_REFUSED);
			expect(await payoutLines('settled:po_headerless')).toEqual([]);
		}
	);

	it('books the same payout once when the same delivery is sent again', async () => {
		const body = JSON.stringify(settled('po_twice', 1).payload);
		const once = await deliver(body);
		const again = await deliver(body, SECRET, Math.floor(Date.now() / 1000) + 1);

		expect(once.status).toBe(204);
		expect(again.status).toBe(204);
		expect(await again.text()).toBe('');
		expect(await payoutLines('settled:po_twice')).toHaveLength(2);
	});

	it('refuses a body no signature under the configured secret verifies', async () => {
		const body = JSON.stringify(settled('po_unsigned', 1).payload);
		const other = `whsec_${Buffer.alloc(32, 9).toString('base64')}`;
		const response = await deliver(body, other);

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual(SIGNATURE_REFUSED);
	});

	it('refuses a delivery stamped more than five minutes ago, signed or not', async () => {
		const body = JSON.stringify(settled('po_stale', 1).payload);
		const response = await deliver(body, SECRET, Math.floor(Date.now() / 1000) - 301);

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual(SIGNATURE_REFUSED);
	});

	it('answers 400 with what it could not read for a signed event in a shape it cannot read', async () => {
		const response = await deliver(
			JSON.stringify({
				id: 'evt_unreadable_1',
				seq: 1,
				type: 'payout.settled',
				created_at: '2026-11-27T10:00:00Z',
				data: {}
			})
		);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'The sponsor’s event carried a payout in a shape this app cannot read.'
		});
		expect(await payoutGroups()).toBe(0);
	});

	it('answers 405 to a GET, with Allow: POST', async () => {
		const response = await route(new Request(ADDRESS), { env: configured() });

		expect(response.status).toBe(405);
		expect(response.headers.get('allow')).toBe('POST');
	});
});

describe('POST /api/sponsor/events — a gift the sponsor took', () => {
	it('answers 409 not_yet and writes nothing for a payment the sponsor still holds', async () => {
		const giftId = crypto.randomUUID();
		await pendingGift(giftId, 'frm_sponsorheld1', 'pay_held');
		const body = JSON.stringify({
			id: 'evt_held_route',
			seq: 1,
			created_at: '2026-11-27T10:00:00Z',
			type: 'payment.settled',
			data: { id: 'pay_held' }
		});
		const held = partnerApi([
			{
				id: 'pay_held',
				gift_id: giftId,
				status: 'pending',
				method: 'card',
				amount: { gift: 10_000, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
				currency: 'usd',
				occurred_at: '2026-11-27T09:00:00Z'
			}
		]);
		// the route builds its provider from the environment over the global `fetch`, so the
		// payment read is scripted there.
		const original = globalThis.fetch;
		globalThis.fetch = held.fetch;
		let response: Response;
		try {
			response = await deliver(body);
		} finally {
			globalThis.fetch = original;
		}

		expect(response.status).toBe(409);
		expect((await response.json()) as Record<string, unknown>).toMatchObject({
			outcome: 'not_yet'
		});
		expect(
			(await first(stmt(`select status from payment where provider_txn_id = 'pay_held'`)))?.status
		).toBe('pending');
		expect(await cursor()).toBeNull();
	});

	it('settles a sponsored gift on its delivery and posts no income of its own', async () => {
		const giftId = crypto.randomUUID();
		await pendingGift(giftId, 'frm_sponsorroute1', 'pay_route');
		const body = JSON.stringify({
			id: 'evt_settled_route',
			seq: 1,
			created_at: '2026-11-27T10:00:00Z',
			type: 'payment.settled',
			data: { id: 'pay_route' }
		});

		// the sponsor's `GET /payments/{id}`, the one read a settlement takes.
		const original = globalThis.fetch;
		globalThis.fetch = (async () =>
			Response.json({
				id: 'pay_route',
				gift_id: giftId,
				status: 'succeeded',
				method: 'card',
				amount: { gift: 9_670, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
				currency: 'usd',
				occurred_at: '2026-11-27T10:00:00Z'
			})) as typeof globalThis.fetch;
		let response: Response;
		try {
			response = await deliver(body);
		} finally {
			globalThis.fetch = original;
		}

		expect(response.status).toBe(204);
		expect(
			(await first(stmt(`select status from payment where provider_txn_id = 'pay_route'`)))?.status
		).toBe('succeeded');
		const posted = await first<{ groups: number }>(
			stmt(`select count(*) as groups from entry_group where source_type <> 'payout'`)
		);
		expect(posted?.groups).toBe(0);
		expect(await cursor()).toBeNull();
	});
});

/** an `availability.changed` envelope carrying a readiness body at `revision`. */
function availability(
	revision: number,
	over: {
		sponsor?: Record<string, unknown>;
		contribution?: unknown;
		clients?: unknown;
		rails?: unknown;
		intervals?: unknown;
		fee_rules?: unknown;
		coins?: unknown;
	} = {}
): string {
	return JSON.stringify({
		id: `evt_availability_${revision}_${crypto.randomUUID()}`,
		seq: 1,
		created_at: '2026-11-27T10:00:00Z',
		type: 'availability.changed',
		data: {
			revision,
			charges_enabled: true,
			currencies: ['usd'],
			sponsor: over.sponsor ?? {
				legal_name: 'Sponsor Inc',
				ein: '12-3456789',
				address: ['1 Main St'],
				deductibility_statement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.',
				terms_url: 'https://sponsor.example/terms',
				privacy_url: 'https://sponsor.example/privacy'
			},
			contribution:
				'contribution' in over ? over.contribution : { options: [0.1, 0.15, 0.2], starts_at: 0.15 },
			clients: 'clients' in over ? over.clients : READY_CLIENTS,
			rails: 'rails' in over ? over.rails : READY_RAILS,
			intervals: 'intervals' in over ? over.intervals : READY_INTERVALS,
			fee_rules: 'fee_rules' in over ? over.fee_rules : READY_FEE_RULES,
			coins: 'coins' in over ? over.coins : READY_COINS
		}
	});
}

const READY_CLIENTS = [{ name: 'stripe', publishable_key: 'pk_test_sponsored' }];
const READY_RAILS = {
	card: { state: 'active', offered: true },
	ach: { state: 'unrequested', offered: false }
};
const READY_INTERVALS = { card: ['monthly', 'yearly', 'weekly'], ach: [], crypto: [] };
const READY_FEE_RULES = {
	card: { percent: 0.029, fixed_minor: 30 },
	ach: { percent: 0.008, fixed_minor: 0, cap_minor: 500 }
};
const READY_COINS = [
	{
		coin: 'usdttrc20',
		ticker: 'usdt',
		name: 'Tether USD (Tron)',
		network: 'Tron',
		memo_required: false
	}
];

async function storedReadiness() {
	return first<{
		revision: number;
		sponsor: string;
		contribution: string | null;
		clients: string | null;
		rails: string | null;
		intervals: string | null;
		fee_rules: string | null;
		coins: string | null;
	}>(
		stmt(
			`select revision, sponsor, contribution, clients, rails, intervals, fee_rules, coins
			 from sponsor_readiness where id = 'sponsor'`
		)
	);
}

describe('POST /api/sponsor/events — the sponsor’s readiness', () => {
	it('stores a signed availability.changed delivery’s sponsor and contribution as received', async () => {
		const response = await deliver(availability(3));

		expect(response.status).toBe(204);
		const row = await storedReadiness();
		expect(row?.revision).toBe(3);
		expect(JSON.parse(row?.sponsor ?? 'null')).toEqual({
			legal_name: 'Sponsor Inc',
			ein: '12-3456789',
			address: ['1 Main St'],
			deductibility_statement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.',
			terms_url: 'https://sponsor.example/terms',
			privacy_url: 'https://sponsor.example/privacy'
		});
		expect(JSON.parse(row?.contribution ?? 'null')).toEqual({
			options: [0.1, 0.15, 0.2],
			starts_at: 0.15
		});
		// the browser halves and the rail table, as received.
		expect(JSON.parse(row?.clients ?? 'null')).toEqual(READY_CLIENTS);
		expect(JSON.parse(row?.rails ?? 'null')).toEqual(READY_RAILS);
		// the cadences, fee rules and coins, as received: `weekly` is stored with the rest and dropped when a form is served.
		expect(JSON.parse(row?.intervals ?? 'null')).toEqual(READY_INTERVALS);
		expect(JSON.parse(row?.fee_rules ?? 'null')).toEqual(READY_FEE_RULES);
		expect(JSON.parse(row?.coins ?? 'null')).toEqual(READY_COINS);
		expect(await cursor()).toBeNull();
	});

	it('stores no clients or rails from a body whose fields are not a list and an object', async () => {
		expect((await deliver(availability(3, { clients: 'stripe', rails: ['card'] }))).status).toBe(
			204
		);

		expect(await storedReadiness()).toMatchObject({ revision: 3, clients: null, rails: null });
	});

	it('stores no intervals, fee rules or coins from a body whose fields are not an object, an object and a list', async () => {
		expect(
			(
				await deliver(
					availability(3, { intervals: ['monthly'], fee_rules: 'card', coins: { coin: 'btc' } })
				)
			).status
		).toBe(204);

		expect(await storedReadiness()).toMatchObject({
			revision: 3,
			intervals: null,
			fee_rules: null,
			coins: null
		});
	});

	it('reads a body that leaves out intervals, fee rules and coins as not stated', async () => {
		const body = JSON.parse(availability(3));
		delete body.data.intervals;
		delete body.data.fee_rules;
		delete body.data.coins;

		expect((await deliver(JSON.stringify(body))).status).toBe(204);

		expect(await storedReadiness()).toMatchObject({
			revision: 3,
			intervals: null,
			fee_rules: null,
			coins: null
		});
	});

	it('ignores an older or equal revision and replaces the row with a newer one', async () => {
		await deliver(availability(5));
		const stored = await first(stmt(`select * from sponsor_readiness where id = 'sponsor'`));
		expect(stored).toMatchObject({ revision: 5 });

		for (const revision of [4, 5]) {
			const response = await deliver(
				availability(revision, {
					sponsor: {
						legal_name: 'Stale Sponsor',
						ein: '98-1111111',
						deductibility_statement: 'Stale Sponsor is a 501(c)(3).'
					},
					contribution: { options: [0.5], starts_at: null },
					clients: [{ name: 'paypal', publishable_key: 'stale' }],
					rails: { card: { state: 'inactive', offered: false } },
					intervals: { card: [] },
					fee_rules: { card: { percent: 0.5, fixed_minor: 99 } },
					coins: []
				})
			);
			expect(response.status, String(revision)).toBe(204);
		}
		// every column, so a write that kept the sponsor but moved the contribution or the stamp shows.
		expect(await first(stmt(`select * from sponsor_readiness where id = 'sponsor'`))).toEqual(
			stored
		);

		const newerClients = [{ name: 'chariot', publishable_key: 'connect_id' }];
		const newerRails = { daf: { state: 'active', offered: true } };
		const newerIntervals = { card: ['yearly'] };
		const newerFees = { card: { percent: 0.03, fixed_minor: 25, round_up_minor: 100 } };
		const newer = await deliver(
			availability(6, {
				contribution: null,
				clients: newerClients,
				rails: newerRails,
				intervals: newerIntervals,
				fee_rules: newerFees,
				coins: []
			})
		);
		expect(newer.status).toBe(204);
		const row = await storedReadiness();
		expect(row).toMatchObject({ revision: 6, contribution: null });
		expect(JSON.parse(row?.clients ?? 'null')).toEqual(newerClients);
		expect(JSON.parse(row?.rails ?? 'null')).toEqual(newerRails);
		expect(JSON.parse(row?.intervals ?? 'null')).toEqual(newerIntervals);
		expect(JSON.parse(row?.fee_rules ?? 'null')).toEqual(newerFees);
		expect(JSON.parse(row?.coins ?? 'null')).toEqual([]);
	});

	it('keeps the stored sponsor when a newer revision names one a form would drop', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect((await deliver(availability(1))).status).toBe(204);
		const stored = await first(stmt(`select * from sponsor_readiness where id = 'sponsor'`));
		expect(stored).toMatchObject({ revision: 1 });

		const response = await deliver(
			availability(2, { sponsor: { legal_name: 'Sponsor Inc', ein: 'pending' } })
		);

		expect(response.status).toBe(204);
		expect(await first(stmt(`select * from sponsor_readiness where id = 'sponsor'`))).toEqual(
			stored
		);
		expect(logged).toHaveBeenCalled();
	});

	it('answers incomplete, so the delivery is sent again, when the row cannot be stored', async () => {
		const readySponsor = {
			legal_name: 'Sponsor Inc',
			ein: '12-3456789',
			deductibility_statement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.'
		};
		// a negative revision is one the table's own check refuses, which no signed delivery carries.
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const result = await recordReadiness(
			{ db: createDb(client) },
			{
				kind: 'availability',
				id: 'evt_unstorable',
				type: 'availability.changed',
				occurredAt: NOW,
				readiness: {
					revision: -1,
					sponsor: readySponsor,
					contribution: null,
					clients: null,
					rails: null,
					intervals: null,
					feeRules: null,
					coins: null
				}
			}
		);

		expect(result).toEqual({
			ok: false,
			reason: 'incomplete',
			detail: 'readiness revision -1 could not be stored, so it is worth delivering again.'
		});
		expect(await storedReadiness()).toBeNull();
		// the same call with a revision the table takes stores, so the refusal above was the revision's.
		const stored = await recordReadiness(
			{ db: createDb(client) },
			{
				kind: 'availability',
				id: 'evt_storable',
				type: 'availability.changed',
				occurredAt: NOW,
				readiness: {
					revision: 0,
					sponsor: readySponsor,
					contribution: null,
					clients: null,
					rails: null,
					intervals: null,
					feeRules: null,
					coins: null
				}
			}
		);
		expect(stored).toMatchObject({ ok: true, outcome: 'updated' });
	});

	it('answers 503, so the sponsor sends the delivery again, when the row cannot be stored', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await run(
			stmt(
				`create trigger refuse_readiness before insert on sponsor_readiness
				 begin select raise(abort, 'refused'); end`
			)
		);
		try {
			const response = await deliver(availability(3));

			expect(response.status).toBe(503);
			expect(await storedReadiness()).toBeNull();
		} finally {
			await run(stmt('drop trigger refuse_readiness'));
		}
		// the same delivery once the table takes it stores, so the 503 was the write's.
		expect((await deliver(availability(3))).status).toBe(204);
		expect((await storedReadiness())?.revision).toBe(3);
	});

	it('answers 204 and stores nothing for a signed delivery whose readiness body is unreadable', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const response = await deliver(availability(3, { contribution: [0.1] }));

		expect(response.status).toBe(204);
		expect(await storedReadiness()).toBeNull();
		expect(logged).toHaveBeenCalled();
	});

	it('stores a readiness body the pull reads, as a delivery stores it', async () => {
		const { sponsorFeed } = feed([envelope(1, JSON.parse(availability(2)))]);
		await pullSponsorEvents(deps(partnerApi().provider, sponsorFeed), NOW);

		expect((await storedReadiness())?.revision).toBe(2);
		expect(await cursor()).toBe(1);
	});

	it('passes a readiness body it cannot read, logged, so the pull goes on past it', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const unreadable = envelope(1, JSON.parse(availability(2, { contribution: [0.1] })));
		const { sponsorFeed } = feed([unreadable, settled('po_after_readiness', 2)]);

		await pullSponsorEvents(deps(partnerApi().provider, sponsorFeed), NOW);

		expect(await cursor()).toBe(2);
		expect(await payoutLines('settled:po_after_readiness')).toHaveLength(2);
		expect(await storedReadiness()).toBeNull();
		expect(logged).toHaveBeenCalledWith(
			'the sponsor’s readiness body could not be read, so it is ignored:',
			unreadable.payload.id
		);
	});
});

describe('readPublishedConfig() — a site the sponsor’s readiness names', () => {
	const SERVED_FORM = 'frm_sponsoredconfig';

	async function servedForm(asksContribution: boolean, taxId: string | null = null) {
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
				                   suggested_amounts, allowed_origins, ask_contribution, created_at, updated_at)
				 values (?, 'Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', ?, 0, 0)`,
				SERVED_FORM,
				postableId('donationsDeductible'),
				asksContribution ? 1 : 0
			)
		);
		await run(
			stmt(
				`insert into org_profile (id, legal_name, tax_id, created_at, updated_at)
				 values ('default', 'Hope Foundation', ?, 0, 0)`,
				taxId
			)
		);
	}

	function served() {
		return readPublishedConfig(
			createDb(client),
			SERVED_FORM,
			configured(),
			async () => ['one_time'],
			async () => ['card'],
			async () => []
		);
	}

	it('serves the sponsor, its EIN and statement, and the contribution, to a form that asks', async () => {
		// no EIN of the organisation's own: a sponsored site's EIN is the sponsor's.
		await servedForm(true);
		await deliver(availability(1));

		const result = await served();
		expect(result.ok ? result.config : result.error).toMatchObject({
			orgLegalName: 'Hope Foundation',
			ein: '12-3456789',
			deductibilityStatement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.',
			sponsor: { legalName: 'Sponsor Inc', ein: '12-3456789' },
			contribution: { options: [0.1, 0.15, 0.2], startsAt: 0.15 }
		});
	});

	it('serves no starting option where the sponsor states none', async () => {
		await servedForm(true);
		await deliver(availability(1, { contribution: { options: [0.1, 0.2], starts_at: null } }));

		const result = await served();
		expect(result.ok ? result.config.contribution : null).toStrictEqual({ options: [0.1, 0.2] });
	});

	it('serves the sponsor and no contribution to a form whose switch is off', async () => {
		await servedForm(false);
		await deliver(availability(1));

		const result = await served();
		expect(result.ok ? result.config.sponsor : null).toEqual({
			legalName: 'Sponsor Inc',
			ein: '12-3456789'
		});
		expect(result.ok && 'contribution' in result.config).toBe(false);
	});

	it.each([
		['states none', null],
		['offers a rate outside [0, 1]', { options: [0.1, 1.5], starts_at: null }],
		['starts on a rate it does not offer', { options: [0.1, 0.2], starts_at: 0.15 }]
	])('serves the sponsor and no contribution where the stored one %s', async (_what, stored) => {
		await servedForm(true);
		await deliver(availability(1, { contribution: stored }));

		const result = await served();
		expect(result.ok ? result.config.sponsor?.legalName : null).toBe('Sponsor Inc');
		expect(result.ok && 'contribution' in result.config).toBe(false);
	});

	it('serves neither, and the organisation’s own EIN, where no readiness is stored', async () => {
		await servedForm(true, '98-7654321');

		const result = await served();
		expect(result.ok ? result.config.ein : result.error).toBe('98-7654321');
		expect(result.ok && ('sponsor' in result.config || 'contribution' in result.config)).toBe(
			false
		);
	});

	it('serves neither, and the organisation’s own EIN, where a stored one outlives the sponsor’s keys', async () => {
		await servedForm(true, '98-7654321');
		expect((await deliver(availability(1))).status).toBe(204);
		expect(await storedReadiness()).toMatchObject({ revision: 1 });
		const stripeOnly = {
			...env,
			STRIPE_SECRET_KEY: 'sk_test_spec',
			STRIPE_PUBLISHABLE_KEY: 'pk_test_spec',
			STRIPE_WEBHOOK_SECRET: 'whsec_spec'
		} as Env;

		const result = await readPublishedConfig(
			createDb(client),
			SERVED_FORM,
			stripeOnly,
			async () => ['one_time'],
			async () => ['card'],
			async () => []
		);
		expect(result.ok ? result.config.ein : result.error).toBe('98-7654321');
		expect(result.ok ? result.config.deductibilityStatement : null).not.toContain('Sponsor Inc');
		expect(result.ok && ('sponsor' in result.config || 'contribution' in result.config)).toBe(
			false
		);
	});

	it('serves no sponsor from a delivered one the form would drop, and asks for the EIN again', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await servedForm(true);
		const response = await deliver(
			availability(1, { sponsor: { legal_name: 'Sponsor Inc', ein: 'pending' } })
		);
		expect(response.status).toBe(204);

		const result = await served();
		expect(result.ok ? 'served' : result.reason).toBe('org_profile_incomplete');
	});

	it.each([
		['an EIN with no digit', { legal_name: 'Sponsor Inc', ein: 'pending' }],
		['a blank legal name', { legal_name: '   ', ein: '12-3456789' }]
	])(
		'serves no sponsor from a stored row with %s, and asks for the EIN again',
		async (_what, fields) => {
			await servedForm(true);
			await run(
				stmt(
					`insert into sponsor_readiness (id, revision, sponsor, contribution, updated_at)
				 values ('sponsor', 1, ?, null, 0)`,
					JSON.stringify({
						...fields,
						deductibility_statement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.'
					})
				)
			);

			const result = await served();
			expect(result.ok ? 'served' : result.reason).toBe('org_profile_incomplete');
		}
	);

	it('serves the same stored row once its sponsor is one a form can read', async () => {
		// the live half of the two cases above: the read is on, so their absence is the judging.
		await servedForm(true);
		await run(
			stmt(
				`insert into sponsor_readiness (id, revision, sponsor, contribution, updated_at)
				 values ('sponsor', 1, ?, null, 0)`,
				JSON.stringify({
					legal_name: 'Sponsor Inc',
					ein: '12-3456789',
					deductibility_statement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.'
				})
			)
		);

		const result = await served();
		expect(result.ok ? result.config.sponsor?.legalName : result.reason).toBe('Sponsor Inc');
	});
});

describe('POST /api/sponsor/events — host-authenticated binding transport', () => {
	const noopFetch: typeof globalThis.fetch = async () =>
		Response.json({ code: 'not_found' }, { status: 404 });

	function hostedDelivery(
		body: string,
		options: {
			readonly eventAuthenticated?: boolean;
			readonly headers?: Record<string, string>;
			readonly method?: string;
		} = {}
	) {
		const at = String(Math.floor(Date.now() / 1000));
		const hostedEnv = carryingSponsorTransport(env, {
			fetch: noopFetch,
			eventAuthenticated: options.eventAuthenticated
		});
		const headers = new Headers(
			options.headers ?? {
				'content-type': 'application/json',
				'webhook-id': 'msg_hosted_1',
				'webhook-timestamp': at
			}
		);
		const method = options.method ?? 'POST';
		return route(
			new Request(ADDRESS, { method, headers, ...(method === 'POST' ? { body } : {}) }),
			{ env: hostedEnv }
		);
	}

	it('returns 404 to public POST and GET requests when eventAuthenticated is not true', async () => {
		const body = JSON.stringify(settled('po_public_blocked', 1).payload);
		const postPublic = await hostedDelivery(body);
		const postFalse = await hostedDelivery(body, { eventAuthenticated: false });
		const getPublic = await hostedDelivery('', { method: 'GET' });

		expect(postPublic.status).toBe(404);
		expect(postFalse.status).toBe(404);
		expect(getPublic.status).toBe(404);
		expect(await payoutGroups()).toBe(0);
	});

	it('answers 204 for a provisioning test event when eventAuthenticated is true and no signature is sent', async () => {
		const response = await hostedDelivery(
			JSON.stringify({
				id: 'evt_test_hosted',
				seq: 0,
				type: 'test',
				created_at: '2026-12-17T00:00:00Z',
				data: {}
			}),
			{ eventAuthenticated: true }
		);

		expect(response.status).toBe(204);
		expect(await response.text()).toBe('');
		expect(await payoutGroups()).toBe(0);
	});

	it('books a settled payout without HMAC signature and deduplicates redeliveries when eventAuthenticated is true', async () => {
		const body = JSON.stringify(settled('po_hosted_1', 1).payload);
		const first = await hostedDelivery(body, { eventAuthenticated: true });
		const second = await hostedDelivery(body, { eventAuthenticated: true });

		expect(first.status).toBe(204);
		expect(second.status).toBe(204);
		expect(await payoutLines('settled:po_hosted_1')).toEqual([
			{ account_id: postableId('bankCash'), amount_minor: 50_000 },
			{ account_id: postableId('grantIncome'), amount_minor: -50_000 }
		]);
	});

	it('returns 401 when an authenticated hosted delivery is missing webhook-id or has a stale webhook-timestamp', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const body = JSON.stringify(settled('po_hosted_bad_headers', 1).payload);
		const stale = String(Math.floor(Date.now() / 1000) - 600);

		const noId = await hostedDelivery(body, {
			eventAuthenticated: true,
			headers: {
				'content-type': 'application/json',
				'webhook-timestamp': String(Math.floor(Date.now() / 1000))
			}
		});
		const oldTs = await hostedDelivery(body, {
			eventAuthenticated: true,
			headers: {
				'content-type': 'application/json',
				'webhook-id': 'msg_stale',
				'webhook-timestamp': stale
			}
		});

		expect(noId.status).toBe(401);
		expect(oldTs.status).toBe(401);
		expect(await payoutGroups()).toBe(0);
	});
});
