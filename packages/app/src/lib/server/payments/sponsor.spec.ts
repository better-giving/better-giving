import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntentRequest } from './provider';
import {
	createSponsorProvider,
	forgetSponsorBalances,
	readSponsorBalance,
	readSponsorBalanceCached,
	readSponsorFeed,
	sponsorEvent
} from './sponsor';

// the sponsor adapter, driven through the `fetch` it is handed: what it sends is what the sponsor
// would receive, and what it answers is read off a scripted reply.

type Recorded = {
	readonly url: string;
	readonly method: string;
	readonly headers: Headers;
	readonly body: string;
};

function scripted(replies: readonly { status: number; json?: unknown }[]) {
	const remaining = [...replies];
	const calls: Recorded[] = [];
	const fetch: typeof globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		calls.push({
			url: request.url,
			method: request.method,
			headers: request.headers,
			body: await request.text()
		});
		const reply = remaining.shift();
		if (reply === undefined) throw new Error('the adapter made a call this case did not script');
		return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), {
			status: reply.status,
			headers: { 'content-type': 'application/json' }
		});
	};
	return { fetch, calls };
}

const SECRET_BYTES = new Uint8Array(32).map((_, index) => index + 1);
const EVENTS_SECRET = `whsec_${Buffer.from(SECRET_BYTES).toString('base64')}`;

function provider(fetch: typeof globalThis.fetch) {
	return createSponsorProvider({ apiKey: 'spk_test', eventsSecret: EVENTS_SECRET, fetch });
}

const GIFT_ID = '0192f0c4-0000-7000-8000-000000000001';

const INTENT: IntentRequest = {
	amountMinor: 10_330,
	currency: 'USD',
	method: 'card',
	idempotencyKey: GIFT_ID,
	deploymentOrigin: 'https://give.example.org',
	sponsored: {
		giftId: GIFT_ID,
		amount: { gift: 10_000, giftFeeCover: 330, contribution: 0, contributionFeeCover: 0 },
		contributionOffered: false,
		donor: { email: 'ada@example.org', firstName: 'Ada', lastName: 'Lovelace' },
		form: { id: 'form-1', name: 'Spring appeal' },
		program: { id: 'program-1', name: 'Meals' },
		tribute: {
			kind: 'memory',
			honoree: 'Charles',
			notify: { name: 'Byron', email: 'b@example.org' }
		},
		pageOrigin: 'https://www.example.org',
		donorIp: '203.0.113.7'
	}
};

describe('createIntent', () => {
	it('posts the contract body under the gift id as its idempotency key', async () => {
		const { fetch, calls } = scripted([
			{
				status: 201,
				json: { id: 'pay_1', reference: 'R-1', client: { provider: 'stripe', token: 'pi_secret' } }
			}
		]);
		const result = await provider(fetch).createIntent(INTENT);

		expect(result).toEqual({
			ok: true,
			value: { providerTxnId: 'pay_1', paymentToken: 'pi_secret', reference: 'R-1' }
		});
		const [call] = calls;
		expect(call?.method).toBe('POST');
		expect(call?.url).toBe('https://better.giving/api/partner/v1/payments');
		expect(call?.headers.get('authorization')).toBe('Bearer spk_test');
		expect(call?.headers.get('idempotency-key')).toBe(GIFT_ID);
		expect(JSON.parse(call?.body ?? '')).toEqual({
			gift_id: GIFT_ID,
			amount: { gift: 10_000, gift_fee_cover: 330, contribution: 0, contribution_fee_cover: 0 },
			currency: 'USD',
			method: 'card',
			contribution_offered: false,
			deployment_origin: 'https://give.example.org',
			page_origin: 'https://www.example.org',
			donor_ip: '203.0.113.7',
			donor: { email: 'ada@example.org', first_name: 'Ada', last_name: 'Lovelace' },
			tribute: {
				kind: 'memory',
				honoree: 'Charles',
				notify: { name: 'Byron', email: 'b@example.org' }
			},
			form: { id: 'form-1', name: 'Spring appeal' },
			program: { id: 'program-1', name: 'Meals' }
		});
	});

	it.each([
		[401, 'key_invalid', 'not_configured'],
		[400, 'invalid_request', 'invalid_request'],
		[404, 'not_found', 'not_found'],
		[409, 'idempotency_conflict', 'internal_error'],
		[409, 'fee_not_ready', 'fee_not_ready'],
		[410, 'authorization_expired', 'authorization_expired'],
		[422, 'unsupported', 'unsupported'],
		[422, 'coin_not_accepted', 'coin_not_accepted'],
		[422, 'above_maximum', 'above_maximum'],
		[429, 'rate_limited', 'rate_limited'],
		[502, 'provider_error', 'provider_error']
	] as const)('answers %i %s as %s', async (status, code, reason) => {
		const { fetch } = scripted([{ status, json: { code, title: 'Refused' } }]);
		const result = await provider(fetch).createIntent(INTENT);
		expect(result.ok ? null : result.reason).toBe(reason);
	});

	it('answers below_minimum with the smallest charge it names', async () => {
		const { fetch } = scripted([
			{ status: 422, json: { code: 'below_minimum', minimum_minor: 500 } }
		]);
		const result = await provider(fetch).createIntent(INTENT);
		expect(result).toMatchObject({ ok: false, reason: 'below_minimum', minimumMinor: 500 });
	});

	it('answers a 5xx with no readable code as provider_error', async () => {
		const { fetch } = scripted([{ status: 503 }]);
		const result = await provider(fetch).createIntent(INTENT);
		expect(result.ok ? null : result.reason).toBe('provider_error');
	});

	it('answers no answer at all as unreachable', async () => {
		const fetch: typeof globalThis.fetch = async () => {
			throw new TypeError('fetch failed');
		};
		const result = await provider(fetch).createIntent(INTENT);
		expect(result.ok ? null : result.reason).toBe('unreachable');
	});
});

/** a Standard Webhooks signature over `id.timestamp.body`, as the sponsor makes one. */
function sign(id: string, timestamp: number, body: string, key: Uint8Array = SECRET_BYTES): string {
	return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}

function delivery(
	envelope: unknown,
	options: { readonly at?: number; readonly signature?: (signed: string) => string } = {}
) {
	const body = JSON.stringify(envelope);
	const timestamp = Math.floor((options.at ?? Date.now()) / 1000);
	const id = 'msg_1';
	const signed = sign(id, timestamp, body);
	return {
		body,
		headers: {
			'webhook-id': id,
			'webhook-timestamp': String(timestamp),
			'webhook-signature': options.signature?.(signed) ?? signed
		}
	};
}

const SETTLED = {
	id: 'evt_1',
	seq: 7,
	type: 'payment.settled',
	created_at: '2026-11-27T10:00:00Z',
	data: { id: 'pay_1', gift_id: GIFT_ID }
};

const NO_FETCH: typeof globalThis.fetch = async () => {
	throw new Error('verifying an event calls nobody');
};

describe('verifyEvent', () => {
	it('accepts a delivery signed with the site’s secret', async () => {
		const result = await provider(NO_FETCH).verifyEvent(delivery(SETTLED));
		expect(result.ok).toBe(true);
	});

	it('accepts a delivery where one of two signatures matches', async () => {
		const other = sign('msg_1', 0, 'x', new Uint8Array(32));
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(SETTLED, { signature: (signed) => `${other} ${signed}` })
		);
		expect(result.ok).toBe(true);
	});

	it('refuses a delivery whose signature does not match', async () => {
		const wrong = sign('msg_1', 0, 'x', new Uint8Array(32));
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(SETTLED, { signature: () => wrong })
		);
		expect(result.ok ? null : result.reason).toBe('bad_signature');
	});

	it('refuses a delivery with no signature headers', async () => {
		const result = await provider(NO_FETCH).verifyEvent({
			body: JSON.stringify(SETTLED),
			headers: {}
		});
		expect(result.ok ? null : result.reason).toBe('bad_signature');
	});

	it.each([
		['six minutes old', -6 * 60_000],
		['six minutes ahead', 6 * 60_000]
	])('refuses a delivery stamped %s', async (_, offset) => {
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(SETTLED, { at: Date.now() + offset })
		);
		expect(result.ok ? null : result.reason).toBe('bad_signature');
	});

	describe('inside the five-minute window', () => {
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		it.each([
			['four minutes old', -4 * 60_000],
			['four minutes ahead', 4 * 60_000]
		])('accepts a delivery stamped %s', async (_, offset) => {
			const result = await provider(NO_FETCH).verifyEvent(
				delivery(SETTLED, { at: Date.now() + offset })
			);
			expect(result.ok).toBe(true);
		});
	});

	describe('what the signature covers', () => {
		it('refuses the right key signing another body', async () => {
			const sent = delivery(SETTLED);
			const result = await provider(NO_FETCH).verifyEvent({
				...sent,
				body: JSON.stringify({ ...SETTLED, data: { id: 'pay_2' } })
			});
			expect(result.ok ? null : result.reason).toBe('bad_signature');
		});

		it('refuses the right key signing another webhook-timestamp', async () => {
			const sent = delivery(SETTLED);
			const result = await provider(NO_FETCH).verifyEvent({
				...sent,
				headers: {
					...sent.headers,
					'webhook-timestamp': String(Number(sent.headers['webhook-timestamp']) + 1)
				}
			});
			expect(result.ok ? null : result.reason).toBe('bad_signature');
		});

		it('refuses the right key signing another webhook-id', async () => {
			const sent = delivery(SETTLED);
			const result = await provider(NO_FETCH).verifyEvent({
				...sent,
				headers: { ...sent.headers, 'webhook-id': 'msg_2' }
			});
			expect(result.ok ? null : result.reason).toBe('bad_signature');
		});
	});

	describe('a signature list', () => {
		it.each([
			['a malformed entry', 'v1,%%%'],
			['a v2 entry', 'v2,AAAA'],
			['an entry with no signature', 'v1']
		])('accepts the matching signature listed after %s', async (_, before) => {
			const result = await provider(NO_FETCH).verifyEvent(
				delivery(SETTLED, { signature: (signed) => `${before} ${signed}` })
			);
			expect(result.ok).toBe(true);
		});

		it('refuses the right signature under a version other than v1', async () => {
			const result = await provider(NO_FETCH).verifyEvent(
				delivery(SETTLED, { signature: (signed) => `v2${signed.slice(2)}` })
			);
			expect(result.ok ? null : result.reason).toBe('bad_signature');
		});
	});

	it('names SPONSOR_EVENTS_SECRET where the secret is not a whsec_ one', async () => {
		const unreadable = createSponsorProvider({
			apiKey: 'spk_test',
			eventsSecret: 'not-a-whsec-secret',
			fetch: NO_FETCH
		});

		const result = await unreadable.verifyEvent(delivery(SETTLED));

		expect(result).toMatchObject({
			ok: false,
			reason: 'bad_signature',
			detail: expect.stringContaining('`SPONSOR_EVENTS_SECRET` is not a `whsec_` secret')
		});
	});
});

describe('readSettlement', () => {
	const PAYMENT = {
		id: 'pay_1',
		gift_id: GIFT_ID,
		status: 'succeeded',
		method: 'apple_pay',
		amount: { gift: 10_000, gift_fee_cover: 330, contribution: 1_500, contribution_fee_cover: 50 },
		currency: 'usd',
		fee: 412,
		reference: 'R-1',
		occurred_at: '2026-11-27T10:00:00Z'
	};

	it('reads the payment, as the site’s gift and its cover, with the gift named back', async () => {
		const { fetch, calls } = scripted([{ status: 200, json: PAYMENT }]);
		const result = await provider(fetch).readSettlement('pay_1');

		expect(calls[0]?.method).toBe('GET');
		expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/payments/pay_1');
		expect(result).toEqual({
			ok: true,
			value: {
				providerTxnId: 'pay_1',
				status: 'succeeded',
				method: 'card',
				amountMinor: 10_330,
				currency: 'USD',
				feeMinor: null,
				metadata: { donation_id: GIFT_ID, gift_minor: '10000', fee_covered: 'true' },
				reference: 'R-1',
				occurredAt: new Date('2026-11-27T10:00:00Z'),
				arrival: null
			}
		});
	});

	it('carries a refund the read already reports', async () => {
		const { fetch } = scripted([
			{
				status: 200,
				json: {
					...PAYMENT,
					also_refunded: { reversal_id: 'rev_1', occurred_at: '2026-11-27T11:00:00Z' }
				}
			}
		]);
		const result = await provider(fetch).readSettlement('pay_1');
		expect(result).toMatchObject({
			ok: true,
			value: {
				alsoRefunded: { providerReversalId: 'rev_1', occurredAt: new Date('2026-11-27T11:00:00Z') }
			}
		});
	});

	it('answers a payment the sponsor does not hold as not_found', async () => {
		const { fetch } = scripted([{ status: 404, json: { code: 'not_found' } }]);
		const result = await provider(fetch).readSettlement('pay_x');
		expect(result.ok ? null : result.reason).toBe('not_found');
	});
});

describe('readReversal', () => {
	const REVERSAL = {
		id: 'rev_1',
		payment_id: 'pay_1',
		gift_id: GIFT_ID,
		amount: { gift: 10_000, gift_fee_cover: 330, contribution: 1_500, contribution_fee_cover: 50 },
		currency: 'usd',
		occurred_at: '2026-11-28T10:00:00Z'
	};
	const event = {
		kind: 'reversal',
		id: 'evt_2',
		type: 'payment.refunded',
		occurredAt: new Date('2026-11-28T10:00:00Z'),
		providerNoticeId: 'rev_1'
	} as const;
	const facts = {
		reversedTxnId: 'pay_1',
		providerReversalId: 'rev_1',
		occurredAt: new Date('2026-11-28T10:00:00Z'),
		reversedMetadata: { donation_id: GIFT_ID }
	};

	it('reads the reversal the event names, as the site’s gift and its cover', async () => {
		const { fetch, calls } = scripted([{ status: 200, json: { ...REVERSAL, kind: 'refund' } }]);
		const result = await provider(fetch).readReversal(event);

		expect(calls[0]?.method).toBe('GET');
		expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/reversals/rev_1');
		expect(result).toEqual({
			ok: true,
			value: {
				...facts,
				kind: 'refund',
				amountMinor: 10_330,
				currency: 'USD',
				feeReturnedMinor: null
			}
		});
	});

	it.each([
		['refund_failed', { kind: 'refund_failed' }],
		[
			'dispute_opened',
			{
				kind: 'dispute_opened',
				amountMinor: 10_330,
				currency: 'USD',
				feeMinor: null,
				reason: 'fraudulent',
				dashboardUrl: null,
				respondBy: new Date('2026-12-10T00:00:00Z')
			}
		],
		['dispute_won', { kind: 'dispute_won', feeReturnedMinor: null, feeKeptMinor: null }],
		[
			'dispute_lost',
			{
				kind: 'dispute_lost',
				amountMinor: 10_330,
				currency: 'USD',
				feeMinor: null,
				reason: 'fraudulent',
				dashboardUrl: null
			}
		]
	])('reads %s', async (kind, read) => {
		const { fetch } = scripted([
			{
				status: 200,
				json: { ...REVERSAL, kind, reason: 'fraudulent', respond_by: '2026-12-10T00:00:00Z' }
			}
		]);
		const result = await provider(fetch).readReversal(event);
		expect(result).toEqual({ ok: true, value: { ...facts, ...read } });
	});

	it('reads nothing_moved as money that has not moved', async () => {
		const { fetch } = scripted([{ status: 200, json: { ...REVERSAL, kind: 'nothing_moved' } }]);
		const result = await provider(fetch).readReversal(event);
		expect(result).toEqual({
			ok: true,
			value: { kind: 'nothing_moved', providerReversalId: 'rev_1' }
		});
	});

	it('reads a refund of the contribution alone as nothing moved on the site', async () => {
		const { fetch } = scripted([
			{
				status: 200,
				json: {
					...REVERSAL,
					kind: 'refund',
					amount: { gift: 0, gift_fee_cover: 0, contribution: 1_500, contribution_fee_cover: 50 }
				}
			}
		]);
		const result = await provider(fetch).readReversal(event);
		expect(result).toEqual({
			ok: true,
			value: { kind: 'nothing_moved', providerReversalId: 'rev_1' }
		});
	});

	it('answers a reversal the sponsor does not hold as not_found', async () => {
		const { fetch } = scripted([{ status: 404, json: { code: 'not_found' } }]);
		const result = await provider(fetch).readReversal(event);
		expect(result.ok ? null : result.reason).toBe('not_found');
	});

	it('answers a reversal it cannot read as provider_error', async () => {
		const { fetch } = scripted([{ status: 200, json: { ...REVERSAL, kind: 'chargeback' } }]);
		const result = await provider(fetch).readReversal(event);
		expect(result.ok ? null : result.reason).toBe('provider_error');
	});
});

describe('what an event is about', () => {
	const envelope = (type: string, data: unknown) => ({ ...SETTLED, type, data });

	it('reads payment.settled as a settlement of the payment it carries', async () => {
		const result = await provider(NO_FETCH).verifyEvent(delivery(SETTLED));
		expect(result).toEqual({
			ok: true,
			value: {
				kind: 'settlement',
				id: 'evt_1',
				type: 'payment.settled',
				occurredAt: new Date('2026-11-27T10:00:00Z'),
				providerTxnId: 'pay_1'
			}
		});
	});

	it.each([
		'payment.refunded',
		'payment.refund_failed',
		'payment.disputed',
		'payment.dispute_closed'
	])('reads %s as a reversal naming the reversal it carries', async (type) => {
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(envelope(type, { id: 'rev_1', payment_id: 'pay_1' }))
		);
		expect(result).toMatchObject({
			ok: true,
			value: { kind: 'reversal', providerNoticeId: 'rev_1', type }
		});
	});

	it('reads payout.settled as a payout carrying its body', async () => {
		const body = {
			payout_id: 'po_1',
			amount: 52_000,
			currency: 'usd',
			settled_at: '2026-11-26T00:00:00Z',
			payment_ids: ['pay_1']
		};
		const result = await provider(NO_FETCH).verifyEvent(delivery(envelope('payout.settled', body)));
		expect(result).toMatchObject({
			ok: true,
			value: { kind: 'payout', payout: { kind: 'settled', body } }
		});
	});

	it('reads payout.returned as a payout return carrying its body', async () => {
		const body = {
			return_id: 'ret_1',
			payout_id: 'po_1',
			amount: 2_000,
			currency: 'usd',
			returned_at: '2026-11-26T00:00:00Z'
		};
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(envelope('payout.returned', body))
		);
		expect(result).toMatchObject({
			ok: true,
			value: { kind: 'payout', payout: { kind: 'returned', body } }
		});
	});

	it('refuses a payout whose body it cannot read', async () => {
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(envelope('payout.settled', { payout_id: 'po_1', amount: '52000' }))
		);
		expect(result.ok ? null : result.reason).toBe('invalid_request');
	});

	it('reads availability.changed as the readiness body’s revision, sponsor and contribution', async () => {
		const sponsor = { legal_name: 'Sponsor Inc', ein: '12-3456789', terms_url: 'https://s.org/t' };
		const contribution = { options: [0.1, 0.15, 0.2], starts_at: null };
		const result = await provider(NO_FETCH).verifyEvent(
			delivery(
				envelope('availability.changed', { revision: 4, sponsor, contribution, currencies: [] })
			)
		);
		expect(result).toMatchObject({
			ok: true,
			value: { kind: 'availability', readiness: { revision: 4, sponsor, contribution } }
		});
	});

	it('reads a readiness body stating no contribution as a null one', () => {
		const result = sponsorEvent(
			envelope('availability.changed', { revision: 0, sponsor: { legal_name: 'S' } })
		);
		expect(result).toMatchObject({
			ok: true,
			value: { kind: 'availability', readiness: { revision: 0, contribution: null } }
		});
	});

	it.each([
		['no revision', { sponsor: {} }],
		['a revision that is not a whole number', { revision: 1.5, sponsor: {} }],
		['a negative revision', { revision: -1, sponsor: {} }],
		['no sponsor object', { revision: 1, sponsor: 'Sponsor Inc' }],
		['a contribution that is not an object', { revision: 1, sponsor: {}, contribution: [0.1] }]
	])(
		'ignores a readiness body with %s, logged, so neither delivery nor pull stops on it',
		async (_what, data) => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			const result = await provider(NO_FETCH).verifyEvent(
				delivery(envelope('availability.changed', data))
			);
			expect(result).toMatchObject({
				ok: true,
				value: { kind: 'ignored', type: 'availability.changed' }
			});
			expect(logged).toHaveBeenCalledOnce();
		}
	);

	it.each([
		'payment.failed',
		'payment.expired',
		'recurring.charged',
		'recurring.failed',
		'recurring.ended',
		'something.new'
	])('ignores %s', async (type) => {
		const result = await provider(NO_FETCH).verifyEvent(delivery(envelope(type, {})));
		expect(result).toMatchObject({ ok: true, value: { kind: 'ignored', type } });
	});

	it('reads a pulled envelope with no signature the same way', () => {
		expect(sponsorEvent(SETTLED)).toMatchObject({
			ok: true,
			value: { kind: 'settlement', providerTxnId: 'pay_1' }
		});
	});
});

describe('readSponsorFeed', () => {
	const after = (seq: number) => ({ id: `evt_${seq}`, seq, type: 'payment.settled', data: {} });

	it('asks after the cursor it is given and answers the last sequence on the page', async () => {
		const { fetch, calls } = scripted([
			{ status: 200, json: { events: [after(7), after(8)], has_more: true } }
		]);

		const result = await readSponsorFeed({ apiKey: 'spk_test', fetch }, 6);

		expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/events?after=6');
		expect(calls[0]?.headers.get('authorization')).toBe('Bearer spk_test');
		expect(result).toMatchObject({ ok: true, value: { next: 8, more: true } });
	});

	it('answers the same cursor and no more for an empty page', async () => {
		const { fetch } = scripted([{ status: 200, json: { events: [], has_more: false } }]);

		const result = await readSponsorFeed({ apiKey: 'spk_test', fetch }, 6);

		expect(result).toMatchObject({ ok: true, value: { events: [], next: 6, more: false } });
	});

	it.each([
		[{ events: [after(3)], has_more: false }, 'a page whose last sequence is behind the cursor'],
		[{ events: [{ id: 'evt_x' }], has_more: false }, 'an event with no sequence'],
		[{ events: [], has_more: true }, 'an empty page that says more follow'],
		[{ events: [] }, 'a page with no has_more']
	])('refuses %s', async (body, _what) => {
		const { fetch } = scripted([{ status: 200, json: body }]);
		const result = await readSponsorFeed({ apiKey: 'spk_test', fetch }, 6);
		expect(result.ok ? null : result.reason).toBe('provider_error');
	});

	it('answers a refused key as not_configured, naming the variable', async () => {
		const { fetch } = scripted([{ status: 401, json: { code: 'key_invalid' } }]);
		const result = await readSponsorFeed({ apiKey: 'spk_bad', fetch }, 0);
		expect(result).toMatchObject({
			ok: false,
			reason: 'not_configured',
			detail: expect.stringContaining('SPONSOR_API_KEY')
		});
	});

	it('answers a call that never came back as unreachable', async () => {
		const fetch = (async () => {
			throw new TypeError('fetch failed');
		}) as typeof globalThis.fetch;
		const result = await readSponsorFeed({ apiKey: 'spk_test', fetch }, 0);
		expect(result.ok ? null : result.reason).toBe('unreachable');
	});
});

const BALANCE = {
	currency: 'USD',
	as_of: '2026-12-05T16:03:00.000Z',
	available_minor: 124038,
	pending_minor: 31240,
	savings_minor: 1840277,
	investments_minor: 4291530,
	next_payout: { date: '2026-12-09', amount_minor: 124038 },
	payout_minimum_minor: 5000,
	manage_url: 'https://better.giving/payouts'
};

describe('readSponsorBalance', () => {
	it('asks GET /balance with the key and reads the contract body', async () => {
		const { fetch, calls } = scripted([{ status: 200, json: BALANCE }]);

		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });

		expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/balance');
		expect(calls[0]?.method).toBe('GET');
		expect(calls[0]?.headers.get('authorization')).toBe('Bearer spk_test');
		expect(result).toEqual({
			ok: true,
			value: {
				currency: 'USD',
				asOf: new Date('2026-12-05T16:03:00.000Z'),
				availableMinor: 124038,
				pendingMinor: 31240,
				savingsMinor: 1840277,
				investmentsMinor: 4291530,
				nextPayout: { date: '2026-12-09', amountMinor: 124038 },
				payoutMinimumMinor: 5000,
				manageUrl: 'https://better.giving/payouts'
			}
		});
	});

	it('reads a null next payout', async () => {
		const { fetch } = scripted([{ status: 200, json: { ...BALANCE, next_payout: null } }]);
		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });
		expect(result).toMatchObject({ ok: true, value: { nextPayout: null } });
	});

	it('upper-cases the currency code the sponsor sends', async () => {
		const { fetch } = scripted([{ status: 200, json: { ...BALANCE, currency: 'eur' } }]);
		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });
		expect(result).toMatchObject({ ok: true, value: { currency: 'EUR' } });
	});

	it.each([
		['a refusal', { status: 500, json: { code: 'provider_error' } }, 'provider_error'],
		['a rejected key', { status: 401, json: { code: 'key_invalid' } }, 'not_configured'],
		[
			'a body with a figure missing',
			{ status: 200, json: { ...BALANCE, pending_minor: undefined } },
			'provider_error'
		],
		[
			'a fractional figure',
			{ status: 200, json: { ...BALANCE, available_minor: 12.5 } },
			'provider_error'
		],
		[
			'a negative figure',
			{ status: 200, json: { ...BALANCE, savings_minor: -1 } },
			'provider_error'
		],
		[
			'a figure sent as a string',
			{ status: 200, json: { ...BALANCE, available_minor: '124038' } },
			'provider_error'
		],
		[
			'an as_of that is no date',
			{ status: 200, json: { ...BALANCE, as_of: 'yesterday' } },
			'provider_error'
		],
		['an empty currency', { status: 200, json: { ...BALANCE, currency: '' } }, 'provider_error'],
		[
			'an empty manage_url',
			{ status: 200, json: { ...BALANCE, manage_url: '' } },
			'provider_error'
		],
		[
			'a next payout with no amount',
			{ status: 200, json: { ...BALANCE, next_payout: { date: '2026-12-09' } } },
			'provider_error'
		],
		[
			'a next payout with a fractional amount',
			{
				status: 200,
				json: { ...BALANCE, next_payout: { date: '2026-12-09', amount_minor: 10.5 } }
			},
			'provider_error'
		],
		[
			'a next payout date that is no date',
			{
				status: 200,
				json: { ...BALANCE, next_payout: { date: 'soon', amount_minor: 124038 } }
			},
			'provider_error'
		],
		['a body that is not an object', { status: 200, json: 'ok' }, 'provider_error']
	])('fails on %s', async (_what, reply, reason) => {
		const { fetch } = scripted([reply]);
		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });
		expect(result).toMatchObject({ ok: false, reason });
	});

	it('fails on a timeout, and asks fetch for one with a live abort signal', async () => {
		let signal: AbortSignal | null | undefined;
		const fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			signal = init?.signal;
			throw new DOMException('timed out', 'TimeoutError');
		}) as typeof globalThis.fetch;

		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });

		expect(result.ok ? null : result.reason).toBe('unreachable');
		expect(signal).toBeInstanceOf(AbortSignal);
		expect(signal?.aborted).toBe(false);
	});

	it('says no answer came back, without the write-only "whether it took effect" sentence', async () => {
		const fetch = (async () => {
			throw new TypeError('fetch   failed\n');
		}) as typeof globalThis.fetch;

		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });

		expect(result).toEqual({
			ok: false,
			reason: 'unreachable',
			detail: 'No answer came back from the sponsor. The transport said: fetch failed'
		});
	});

	describe('a sponsor that never answers', () => {
		// `AbortSignal.timeout` runs on a timer fake timers do not reach, so it is stood in for by one
		// that aborts on the faked clock after the same `ms` it is asked for.
		beforeEach(() => {
			vi.useFakeTimers();
			vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
				const controller = new AbortController();
				setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms);
				return controller.signal;
			});
		});
		afterEach(() => vi.useRealTimers());

		const hangs = (async (_input: RequestInfo | URL, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
			})) as typeof globalThis.fetch;

		it('is let go as unreachable at 5 seconds, not before', async () => {
			let settled = false;
			const read = readSponsorBalance({ apiKey: 'spk_test', fetch: hangs }).then((result) => {
				settled = true;
				return result;
			});

			await vi.advanceTimersByTimeAsync(4_999);
			expect(settled).toBe(false);

			await vi.advanceTimersByTimeAsync(1);
			expect(await read).toEqual({
				ok: false,
				reason: 'unreachable',
				detail: 'No answer came back from the sponsor. The transport said: timed out'
			});
		});
	});

	it('reads a fresh account, every figure zero and no payout due', async () => {
		const { fetch } = scripted([
			{
				status: 200,
				json: {
					...BALANCE,
					available_minor: 0,
					pending_minor: 0,
					savings_minor: 0,
					investments_minor: 0,
					next_payout: null
				}
			}
		]);

		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });

		expect(result).toMatchObject({
			ok: true,
			value: {
				availableMinor: 0,
				pendingMinor: 0,
				savingsMinor: 0,
				investmentsMinor: 0,
				nextPayout: null
			}
		});
	});

	it('reads a next payout of zero as a payout', async () => {
		const { fetch } = scripted([
			{ status: 200, json: { ...BALANCE, next_payout: { date: '2026-12-09', amount_minor: 0 } } }
		]);
		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });
		expect(result).toMatchObject({
			ok: true,
			value: { nextPayout: { date: '2026-12-09', amountMinor: 0 } }
		});
	});

	it('fails on a figure past the safe integers', async () => {
		const { fetch } = scripted([
			{ status: 200, json: { ...BALANCE, available_minor: Number.MAX_SAFE_INTEGER + 2 } }
		]);
		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });
		expect(result).toMatchObject({ ok: false, reason: 'provider_error' });
	});

	it('fails on a 200 whose body is not JSON, naming the shape it could not read', async () => {
		const fetch = (async () =>
			new Response('<html>maintenance</html>', { status: 200 })) as typeof globalThis.fetch;

		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });

		expect(result).toEqual({
			ok: false,
			reason: 'provider_error',
			detail: 'The sponsor answered with the balance in a shape this app cannot read.'
		});
	});

	it.each([
		['a 403', 403],
		['a 429', 429],
		['a 502', 502]
	])('fails, never ok, on %s with no body', async (_what, status) => {
		const { fetch } = scripted([{ status }]);
		const result = await readSponsorBalance({ apiKey: 'spk_test', fetch });
		expect(result.ok).toBe(false);
		expect(result.ok ? null : result.detail).toContain(`refused the call with ${status}`);
	});
});

describe('readSponsorBalanceCached', () => {
	beforeEach(() => forgetSponsorBalances());

	it('holds a good answer for a minute and asks again after it', async () => {
		const { fetch, calls } = scripted([
			{ status: 200, json: BALANCE },
			{ status: 200, json: { ...BALANCE, available_minor: 1 } }
		]);
		const credentials = { apiKey: 'spk_test', fetch };
		const start = new Date('2026-12-05T12:00:00Z');

		await readSponsorBalanceCached(credentials, start);
		const within = await readSponsorBalanceCached(credentials, new Date(start.getTime() + 59_999));
		expect(calls).toHaveLength(1);
		expect(within).toMatchObject({ ok: true, value: { availableMinor: 124038 } });

		const after = await readSponsorBalanceCached(credentials, new Date(start.getTime() + 60_000));
		expect(calls).toHaveLength(2);
		expect(after).toMatchObject({ ok: true, value: { availableMinor: 1 } });
	});

	it('never holds a failed read', async () => {
		const { fetch, calls } = scripted([{ status: 503 }, { status: 200, json: BALANCE }]);
		const credentials = { apiKey: 'spk_test', fetch };
		const at = new Date('2026-12-05T12:00:00Z');

		expect((await readSponsorBalanceCached(credentials, at)).ok).toBe(false);
		expect((await readSponsorBalanceCached(credentials, at)).ok).toBe(true);
		expect(calls).toHaveLength(2);
	});

	it('holds an answer per key and never serves one key another’s', async () => {
		const { fetch, calls } = scripted([
			{ status: 200, json: BALANCE },
			{ status: 200, json: { ...BALANCE, available_minor: 1 } }
		]);
		const at = new Date('2026-12-05T12:00:00Z');

		const first = await readSponsorBalanceCached({ apiKey: 'spk_one', fetch }, at);
		const second = await readSponsorBalanceCached({ apiKey: 'spk_two', fetch }, at);
		const firstAgain = await readSponsorBalanceCached({ apiKey: 'spk_one', fetch }, at);

		expect(calls.map((call) => call.headers.get('authorization'))).toEqual([
			'Bearer spk_one',
			'Bearer spk_two'
		]);
		expect(first).toMatchObject({ ok: true, value: { availableMinor: 124038 } });
		expect(second).toMatchObject({ ok: true, value: { availableMinor: 1 } });
		expect(firstAgain).toMatchObject({ ok: true, value: { availableMinor: 124038 } });
	});

	it('reads again when the clock is behind the held answer', async () => {
		const { fetch, calls } = scripted([
			{ status: 200, json: BALANCE },
			{ status: 200, json: { ...BALANCE, available_minor: 1 } }
		]);
		const credentials = { apiKey: 'spk_test', fetch };
		const start = new Date('2026-12-05T12:00:00Z');

		await readSponsorBalanceCached(credentials, start);
		const behind = await readSponsorBalanceCached(credentials, new Date(start.getTime() - 1_000));

		expect(calls).toHaveLength(2);
		expect(behind).toMatchObject({ ok: true, value: { availableMinor: 1 } });
	});

	it('answers the failure, not the expired answer, when the refresh after a minute fails, and asks again', async () => {
		const { fetch, calls } = scripted([
			{ status: 200, json: BALANCE },
			{ status: 503 },
			{ status: 200, json: { ...BALANCE, available_minor: 7 } }
		]);
		const credentials = { apiKey: 'spk_test', fetch };
		const start = new Date('2026-12-05T12:00:00Z');
		const later = (ms: number) => new Date(start.getTime() + ms);

		await readSponsorBalanceCached(credentials, start);
		const failed = await readSponsorBalanceCached(credentials, later(60_000));
		const retried = await readSponsorBalanceCached(credentials, later(60_001));

		expect(failed).toMatchObject({ ok: false, reason: 'provider_error' });
		expect(retried).toMatchObject({ ok: true, value: { availableMinor: 7 } });
		expect(calls).toHaveLength(3);
	});

	// today's behaviour, by design: two loads that both miss both read, and the later answer is held.
	it('lets two loads that both miss each make the read', async () => {
		const { fetch, calls } = scripted([
			{ status: 200, json: BALANCE },
			{ status: 200, json: { ...BALANCE, available_minor: 1 } }
		]);
		const credentials = { apiKey: 'spk_test', fetch };
		const at = new Date('2026-12-05T12:00:00Z');

		await Promise.all([
			readSponsorBalanceCached(credentials, at),
			readSponsorBalanceCached(credentials, at)
		]);

		expect(calls).toHaveLength(2);
	});
});
