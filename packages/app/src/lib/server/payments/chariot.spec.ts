import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChariotDirectory, createChariotProvider } from './chariot';
import { isRetryable, type IntentRequest, type PaymentProvider } from './provider';

afterEach(() => {
	vi.useRealTimers();
});

// the adapter, exercised through a recording `fetch`.
//
// `fetch` is where this adapter's transport bottoms out — no SDK sits between it and Chariot — so
// the request under assertion is the request Chariot would receive: an amount in the wrong unit, a
// session id that never left, a key sent under the wrong header all type-check and all show here.
//
// ./vitest.config.ts sets `unstubGlobals` and `restoreMocks`, so a stub installed here is taken back
// before the next test runs.

/** one request the adapter made, as the assertions need to read it. */
type Recorded = {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string;
};

/**
 * a `fetch` that answers from a script and remembers what it was asked.
 *
 * running out is an error rather than a default: a case that made one more call than it scripted is
 * a case whose subject did something it was not asked to.
 */
function recording(responses: readonly { status: number; json?: unknown }[]) {
	const remaining = [...responses];
	const calls: Recorded[] = [];

	vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
		const request = input instanceof Request ? input : new Request(String(input), init);
		calls.push({
			url: request.url,
			method: request.method,
			headers: Object.fromEntries(request.headers),
			body: await request.clone().text()
		});
		const next = remaining.shift();
		if (next === undefined) throw new Error(`unscripted request: ${request.method} ${request.url}`);
		return next.json === undefined
			? new Response(null, { status: next.status })
			: Response.json(next.json, {
					status: next.status,
					headers: next.status >= 400 ? { 'content-type': 'application/problem+json' } : {}
				});
	});

	return calls;
}

const CREDENTIALS = {
	apiKey: 'notarealchariotkey',
	apiUrl: 'https://sandboxapi.givechariot.com',
	webhookSecret: 'notarealsigningsecret'
};

const SESSION = 'cfe09e64-6a74-4dab-a565-361185a6f248';
const GRANT_ID = '1e60800e-849b-43d1-870e-57afc8d75473';

const GRANT = {
	id: GRANT_ID,
	workflowSessionId: SESSION,
	fundId: 'daf-id',
	amount: 5000,
	trackingId: 'L9E182VBGP',
	createdAt: '2024-10-17T12:38:06.999787Z',
	updatedAt: '2024-10-17T12:38:06.999787Z',
	status: 'Initiated',
	feeDetail: {
		total: 145,
		contributions: [{ name: 'Chariot', amount: 145, feeType: 'chariot' }]
	},
	metadata: { don_id: 'set-by-a-browser' }
};

/** a grant the organisation marked received, and that was cancelled after. */
const CANCELLED_AFTER_RECEIVED = {
	...GRANT,
	status: 'Canceled',
	updatedAt: '2024-11-02T09:00:00Z',
	statuses: [
		{ id: 's1', status: 'Initiated', createdAt: '2024-10-17T12:38:06.999787Z' },
		{ id: 's2', status: 'Completed', createdAt: '2024-10-21T03:05:45.833Z' },
		{ id: 's3', status: 'Canceled', createdAt: '2024-11-02T09:00:00Z' }
	]
};

const GRANT_REQUEST: IntentRequest = {
	amountMinor: 5000,
	currency: 'USD',
	method: 'daf',
	idempotencyKey: 'attempt-1',
	deploymentOrigin: 'https://donate.example.org',
	authorizedSessionId: SESSION
};

describe('createIntent — Create Grant', () => {
	// Chariot answers a repeat for a session it already holds a grant for with 200 and that grant,
	// so the same answer either way is what makes a retried call safe.
	it.each([201, 200])('answers the grant Chariot holds for the session on %i', async (status) => {
		const calls = recording([{ status, json: GRANT }]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result).toEqual({
			ok: true,
			value: { providerTxnId: GRANT_ID, paymentToken: GRANT_ID, reference: 'L9E182VBGP' }
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]?.method).toBe('POST');
		expect(calls[0]?.url).toBe('https://sandboxapi.givechariot.com/v1/grants');
		expect(calls[0]?.headers.authorization).toBe('Bearer notarealchariotkey');
		expect(JSON.parse(calls[0]?.body ?? '')).toStrictEqual({
			workflowSessionId: SESSION,
			amount: 5000
		});
	});

	// the spec leaves `trackingId` optional on the grant Create Grant answers.
	it('carries no reference on a created grant with no tracking id', async () => {
		const { trackingId: _, ...untracked } = GRANT;
		recording([{ status: 201, json: untracked }]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok && result.value.providerTxnId).toBe(GRANT_ID);
		expect(result.ok && 'reference' in result.value).toBe(false);
	});

	// funds take whole dollars only; a cent off one is this app's pricing gone wrong, and Chariot is
	// not the place to find that out.
	it('sends no amount that is not whole dollars', async () => {
		const calls = recording([]);

		const result = await createChariotProvider(CREDENTIALS).createIntent({
			...GRANT_REQUEST,
			amountMinor: 5050
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false ? result.detail : '').toContain('5050');
		expect(calls).toHaveLength(0);
	});

	// a form priced in another currency cannot be granted in it: funds grant USD.
	it('sends no grant in a currency other than USD', async () => {
		const calls = recording([]);

		const result = await createChariotProvider(CREDENTIALS).createIntent({
			...GRANT_REQUEST,
			currency: 'GBP'
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(calls).toHaveLength(0);
	});

	// whether a call nobody answered created the grant is unknown, and the same call settles it.
	it('answers a call that got no answer as unreachable', async () => {
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('network connection lost');
		});

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.reason).toBe('unreachable');
	});

	// the session is the grant's whole authority, so a request without one has nothing to create a
	// grant from.
	it('creates nothing without the donor’s session', async () => {
		const calls = recording([]);
		const { authorizedSessionId: _, ...withoutSession } = GRANT_REQUEST;

		const result = await createChariotProvider(CREDENTIALS).createIntent(withoutSession);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(calls).toHaveLength(0);
	});

	// past fifteen minutes the donor's authorization is gone and no retry brings it back: the donor
	// has to go through the fund's window again, which is a terminal reason with its own sentence.
	it('answers a session past its window as an expired authorization, and terminal', async () => {
		recording([
			{
				status: 410,
				json: {
					type: 'about:blank',
					title: 'Gone',
					status: 410,
					detail: 'grant intent expired'
				}
			}
		]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.reason).toBe('authorization_expired');
		expect(result.ok === false && isRetryable(result.reason)).toBe(false);
		expect(result.ok === false ? result.detail : '').toContain('15 minutes');
	});

	// a session Chariot never issued — forged, or from the other environment — is not an approval
	// that ran out, and nothing about it says the donor took too long.
	it('answers a session Chariot does not hold as not found rather than expired', async () => {
		recording([
			{ status: 404, json: { title: 'Not Found', status: 404, detail: 'no such session' } }
		]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.reason).toBe('not_found');
		expect(result.ok === false ? result.detail : '').not.toContain('15 minutes');
	});

	// the fund's own rules — its minimum, the donor's balance — come back as a 400, and Chariot's
	// sentence is the only place that says which.
	it('refuses an amount Chariot refused, carrying Chariot’s reason', async () => {
		recording([
			{
				status: 400,
				json: {
					type: 'about:blank',
					title: 'API Error',
					status: 400,
					detail: 'amount exceeds the fund balance'
				}
			}
		]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false ? result.detail : '').toContain('amount exceeds the fund balance');
	});

	// a donor may be shown this field, so it holds Chariot's `detail` alone: every documented error
	// in the 2026-04-01 spec has the fixed title `API Error`, which says nothing about this gift.
	it('hands Chariot’s refusal back as the processor’s own words, apart from the log sentence', async () => {
		recording([
			{
				status: 400,
				json: {
					type: 'about:blank',
					title: 'API Error',
					status: 400,
					detail: 'amount is below the fund minimum'
				}
			}
		]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.providerSaid).toBe('amount is below the fund minimum');
		expect(result.ok === false ? result.detail : '').toContain(
			'API Error: amount is below the fund minimum'
		);
	});

	// with nothing of Chariot's to quote, the donor is told the plain refusal rather than this app's
	// placeholder; the log sentence still says nothing was readable.
	it('carries no processor words when Chariot’s refusal had none to read', async () => {
		recording([{ status: 400, json: {} }]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && 'providerSaid' in result).toBe(false);
		expect(result.ok === false ? result.detail : '').toContain('nothing this app could read');
	});

	// the label alone says nothing about this gift, so there is nothing for a donor to read.
	it('carries no processor words when Chariot’s refusal had a title and no detail', async () => {
		recording([{ status: 400, json: { type: 'about:blank', title: 'API Error', status: 400 } }]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && 'providerSaid' in result).toBe(false);
		expect(result.ok === false ? result.detail : '').toContain('API Error');
	});

	// Chariot's sentence is somebody else's text, and the echo policy in packages/app/src/lib/redact.ts
	// has no exception for it: a key quoted back reaches a donor's screen and the log alike.
	it('strips a key-shaped value out of Chariot’s words before repeating them', async () => {
		const key = 'a3f9c2e81b7d4f60a3f9c2e81b7d4f60a3f9c2e81b7d4f60a3f9c2e81b7d4f60';
		const bearer = 'Bearer ck_live_9fQ2xR7tLm';
		recording([
			{
				status: 400,
				json: {
					type: 'about:blank',
					title: 'API Error',
					status: 400,
					detail: `amount is below the fund minimum for ${key} sent as ${bearer} on ${GRANT_ID} under program_01j8rs605a4gctmbm58d87mvsj`
				}
			}
		]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);
		const said = result.ok === false ? `${result.providerSaid} ${result.detail}` : '';

		expect(said).toContain('amount is below the fund minimum');
		expect(said).not.toContain(key.slice(0, 16));
		expect(said).not.toContain('9fQ2xR7tLm');
		expect(said).toContain(GRANT_ID);
		expect(said).toContain('program_01j8rs605a4gctmbm58d87mvsj');
		expect(result.ok === false && result.providerSaid).toContain('[redacted credential]');
	});

	// the cap falls in the middle of an emoji here; a cut between its two UTF-16 halves would leave
	// a lone surrogate on the donor's screen.
	it('bounds Chariot’s words without splitting a character in two', async () => {
		const before = `${'ab '.repeat(66)}a`;
		recording([
			{
				status: 400,
				json: {
					type: 'about:blank',
					title: 'API Error',
					status: 400,
					detail: `${before}\u{1F49A} and the rest of a long sentence`
				}
			}
		]);

		const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);
		const said = result.ok === false ? (result.providerSaid ?? '') : '';

		expect(said).toBe(`${before}…`);
	});

	// only a refusal of the donor's own gift carries words a donor may be shown: a 401 is about this
	// deployment's key, a 410 has its own sentence, and a 5xx is Chariot's operations.
	it.each([401, 403, 404, 410, 429, 500])(
		'carries no processor words on a %i, whose body is not the donor’s to read',
		async (status) => {
			recording([
				{
					status,
					json: {
						type: 'about:blank',
						title: 'API Error',
						status,
						detail: 'something Chariot said'
					}
				}
			]);

			const result = await createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);

			expect(result.ok).toBe(false);
			expect(result.ok === false && 'providerSaid' in result).toBe(false);
			expect(result.ok === false ? result.detail : '').toContain('something Chariot said');
		}
	);

	// a 409 is Chariot still working through the first request for the session. the donor is waiting
	// on the answer, so it is asked again inside the call rather than handed back to them.
	it('asks again while Chariot is still processing the session, then answers the grant', async () => {
		vi.useFakeTimers();
		const conflict = {
			status: 409,
			json: { title: 'Conflict', status: 409, detail: 'processing' }
		};
		const calls = recording([conflict, conflict, { status: 201, json: GRANT }]);

		const pending = createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);
		await vi.runAllTimersAsync();
		const result = await pending;

		expect(result.ok && result.value.providerTxnId).toBe(GRANT_ID);
		expect(calls).toHaveLength(3);
	});

	// asked a bounded number of times, then handed back as a call whose outcome is unknown — the grant
	// may be about to exist — and worth making again: Chariot's own idempotency on the session is what
	// makes that later call safe.
	it('gives up on a session still processing after a bounded wait, as an unknown outcome', async () => {
		vi.useFakeTimers();
		const conflict = {
			status: 409,
			json: { title: 'Conflict', status: 409, detail: 'processing' }
		};
		const calls = recording(Array.from({ length: 10 }, () => conflict));

		const pending = createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);
		await vi.runAllTimersAsync();
		const result = await pending;

		expect(result.ok === false && result.reason).toBe('unreachable');
		expect(result.ok === false && isRetryable(result.reason)).toBe(true);
		expect(result.ok === false && 'providerSaid' in result).toBe(false);
		expect(calls.length).toBeLessThan(10);
	});

	// the form stops waiting on the donor's behalf at 30 seconds (`PORT_TIMEOUT_MS` in
	// packages/form/src/checkout.machine.ts), so slow answers and the waits between them share one
	// deadline short of that, and a gift written after it still reaches the donor.
	it('answers inside the form’s wait however slowly Chariot says it is still processing', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('fetch', (_input: unknown, init?: RequestInit) => {
			return new Promise<Response>((resolve, reject) => {
				const timer = setTimeout(
					() => resolve(Response.json({ title: 'Conflict', status: 409 }, { status: 409 })),
					8_000
				);
				init?.signal?.addEventListener('abort', () => {
					clearTimeout(timer);
					reject(init.signal?.reason);
				});
			});
		});
		const started = Date.now();

		const pending = createChariotProvider(CREDENTIALS).createIntent(GRANT_REQUEST);
		await vi.runAllTimersAsync();
		const result = await pending;

		expect(Date.now() - started).toBeLessThanOrEqual(20_000);
		expect(result.ok === false && result.reason).toBe('unreachable');
	});
});

describe('readSettlement — Get Grant', () => {
	/**
	 * the vocabulary the API sends is `Initiated`, `Completed`, `Canceled` (a sandbox read,
	 * 2026-09-15); the lowercase spellings are the `2026-04-01` reference's, which the same words
	 * read the same under, and `Received` and `Cancelled` are the DAFpay transactions guide's words
	 * for the same two states. every other word — `awaiting_daf_submission`, a status nobody has
	 * documented — is a grant still on its way, and nothing may be acted on from that.
	 */
	it.each([
		['Initiated', 'pending'],
		['Completed', 'succeeded'],
		['Canceled', 'cancelled'],
		['completed', 'succeeded'],
		['canceled', 'cancelled'],
		['Received', 'succeeded'],
		['Cancelled', 'cancelled'],
		['initiated', 'pending'],
		['awaiting_daf_submission', 'pending'],
		['Paid', 'pending']
	])('reads a grant whose status is %s as %s', async (status, expected) => {
		const calls = recording([{ status: 200, json: { ...GRANT, status } }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok && result.value.status).toBe(expected);
		expect(calls[0]?.method).toBe('GET');
		expect(calls[0]?.url).toBe(`https://sandboxapi.givechariot.com/v1/grants/${GRANT_ID}`);
	});

	it('reads a grant with no status at all as still on its way', async () => {
		const { status: _, ...statusless } = GRANT;
		recording([{ status: 200, json: statusless }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok && result.value.status).toBe('pending');
	});

	/**
	 * the fee is every itemised contribution added up — Chariot's, the fund's and an application's —
	 * because each is money the organisation does not keep out of the grant. `total` is not read:
	 * the breakdown is the figure, and a total that disagreed with it would be the one to doubt.
	 */
	it('reads a received grant’s fee off its itemised contributions', async () => {
		recording([
			{
				status: 200,
				json: {
					...GRANT,
					status: 'Completed',
					feeDetail: {
						total: 1,
						contributions: [
							{ name: 'Chariot', amount: 145, feeType: 'chariot' },
							{ name: 'Fund', amount: 50, feeType: 'daf' }
						]
					},
					statuses: [
						{ id: 's1', status: 'Initiated', createdAt: '2024-10-17T12:38:06.999787Z' },
						{ id: 's2', status: 'Completed', createdAt: '2024-10-21T03:05:45.833Z' }
					]
				}
			}
		]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result).toStrictEqual({
			ok: true,
			value: {
				providerTxnId: GRANT_ID,
				status: 'succeeded',
				method: 'daf',
				amountMinor: 5000,
				currency: 'USD',
				feeMinor: 195,
				metadata: {},
				reference: 'L9E182VBGP',
				occurredAt: new Date('2024-10-21T03:05:45.833Z'),
				arrival: null
			}
		});
	});

	// what a browser wrote on the grant in Chariot's window is never read back as this app's own:
	// the gift a grant belongs to is the row the server bound it to.
	it('carries none of the grant’s browser-set metadata', async () => {
		recording([{ status: 200, json: { ...GRANT, status: 'Completed' } }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok && result.value.metadata).toStrictEqual({});
	});

	// a cancelled grant carries no fee detail at all (sandbox), and a grant on its way has only an
	// estimate — neither is money that moved.
	it.each(['Canceled', 'Initiated'])('reads no fee on a grant that is %s', async (status) => {
		recording([{ status: 200, json: { ...GRANT, status } }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok && result.value.feeMinor).toBeNull();
	});

	// the tracking id is on a grant from the moment it is created (sandbox), so a gift still on its
	// way already has the id the organisation will match the fund's payment by.
	it.each(['Initiated', 'Completed'])(
		'reads a %s grant’s tracking id as its reference',
		async (status) => {
			recording([{ status: 200, json: { ...GRANT, status } }]);

			const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

			expect(result.ok && result.value.reference).toBe('L9E182VBGP');
		}
	);

	// the reference leaves `trackingId` optional: a grant without one still settles, and says nothing.
	it('carries no reference on a grant with no tracking id', async () => {
		const { trackingId: _, ...untracked } = GRANT;
		recording([{ status: 200, json: { ...untracked, status: 'Completed' } }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok && result.value.status).toBe('succeeded');
		expect(result.ok && 'reference' in result.value).toBe(false);
	});

	// the grant was marked received and cancelled after: the gift it settled, as of its receipt, and
	// the whole of it refunded, as of its cancellation — one answer whether or not the gift has
	// settled here yet.
	it('reads a grant cancelled after it was received as settled then refunded', async () => {
		recording([{ status: 200, json: CANCELLED_AFTER_RECEIVED }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result).toStrictEqual({
			ok: true,
			value: {
				providerTxnId: GRANT_ID,
				status: 'succeeded',
				method: 'daf',
				amountMinor: 5000,
				currency: 'USD',
				feeMinor: 145,
				metadata: {},
				reference: 'L9E182VBGP',
				occurredAt: new Date('2024-10-21T03:05:45.833Z'),
				arrival: null,
				alsoRefunded: {
					providerReversalId: `${GRANT_ID}:canceled`,
					occurredAt: new Date('2024-11-02T09:00:00Z')
				}
			}
		});
	});

	// a grant cancelled before anyone marked it received settled no gift, so there is nothing to refund.
	it.each([
		['with no status history', { ...GRANT, status: 'Canceled' }],
		[
			'whose history never reads received',
			{
				...CANCELLED_AFTER_RECEIVED,
				statuses: CANCELLED_AFTER_RECEIVED.statuses.filter((entry) => entry.status !== 'Completed')
			}
		]
	])('reads a grant cancelled %s as cancelled, carrying no refund', async (_case, grant) => {
		recording([{ status: 200, json: grant }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok && result.value.status).toBe('cancelled');
		expect(result.ok && 'alsoRefunded' in result.value).toBe(false);
	});

	it('answers a grant the account does not hold as not found', async () => {
		recording([{ status: 404, json: { title: 'Not Found', status: 404, detail: 'no grant' } }]);

		const result = await createChariotProvider(CREDENTIALS).readSettlement(GRANT_ID);

		expect(result.ok === false && result.reason).toBe('not_found');
	});
});

describe('verifyEvent — the signed delivery', () => {
	const T = '2024-01-19T18:48:56Z';
	const BODY = JSON.stringify({
		id: 'event_123abc',
		created_at: '2024-01-19T18:48:56.37Z',
		category: 'grant.updated',
		associated_object_type: 'grant',
		associated_object_id: GRANT_ID
	});

	/** the signature Chariot computes, by node's own HMAC rather than the adapter's WebCrypto. */
	function sign(timestamp: string, body: string, secret = CREDENTIALS.webhookSecret): string {
		return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
	}

	function delivery(header: string | undefined, body = BODY) {
		return {
			body,
			headers: header === undefined ? {} : { 'chariot-webhook-signature': header }
		};
	}

	// whatever the grant now is — on its way, received, cancelled, cancelled after it was received —
	// the settlement read says, so nothing is asked of Chariot here.
	it('answers a grant update as a settlement naming the grant, asking Chariot nothing', async () => {
		const calls = recording([]);

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v1=${sign(T, BODY)}`)
		);

		expect(result).toStrictEqual({
			ok: true,
			value: {
				id: 'event_123abc',
				kind: 'settlement',
				type: 'grant.updated',
				occurredAt: new Date('2024-01-19T18:48:56.37Z'),
				providerTxnId: GRANT_ID
			}
		});
		expect(calls).toEqual([]);
	});

	// the 2026-04-01 reference requires no field on an Event.
	it('dates a grant update that carries no created_at by its arrival', async () => {
		vi.useFakeTimers({ now: new Date('2026-09-24T10:00:00Z') });
		const { created_at: _, ...undated } = JSON.parse(BODY);
		const body = JSON.stringify(undated);
		recording([]);

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v1=${sign(T, body)}`, body)
		);

		expect(result).toStrictEqual({
			ok: true,
			value: {
				id: 'event_123abc',
				kind: 'settlement',
				type: 'grant.updated',
				occurredAt: new Date('2026-09-24T10:00:00Z'),
				providerTxnId: GRANT_ID
			}
		});
	});

	it('refuses a delivery signed with another secret', async () => {
		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v1=${sign(T, BODY, 'someone-elses-secret')}`)
		);

		expect(result.ok === false && result.reason).toBe('bad_signature');
	});

	it('refuses a body that is not the one signed', async () => {
		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v1=${sign(T, BODY)}`, BODY.replace('grant.updated', 'grant.created'))
		);

		expect(result.ok === false && result.reason).toBe('bad_signature');
	});

	it('refuses a delivery carrying no signature header', async () => {
		const result = await createChariotProvider(CREDENTIALS).verifyEvent(delivery(undefined));

		expect(result.ok === false && result.reason).toBe('bad_signature');
	});

	// several `v1` values is what a secret mid-rotation looks like, and any one of them matching is
	// Chariot vouching for the body.
	it('accepts a delivery where any one of several v1 signatures matches', async () => {
		const header = `t=${T},v1=${sign(T, BODY, 'an-old-secret')},v1=${sign(T, BODY)}`;
		recording([]);

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(delivery(header));

		expect(result.ok).toBe(true);
	});

	it('passes over a v1 value that is not a signature at all', async () => {
		const header = `t=${T},v1=abc,v1=${sign(T, BODY)}`;
		recording([]);

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(delivery(header));

		expect(result.ok).toBe(true);
	});

	// a scheme other than v1 is ignored, so a correct signature under it verifies nothing — which is
	// what keeps a downgrade from being a way in.
	it('verifies nothing against a signature under a scheme other than v1', async () => {
		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v0=${sign(T, BODY)}`)
		);

		expect(result.ok === false && result.reason).toBe('bad_signature');
	});

	// the timestamp is ISO-8601; a unix-seconds one is not a header Chariot sends, however it was
	// signed.
	it('refuses a timestamp that is not an ISO-8601 time', async () => {
		const unix = '1705690136';

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${unix},v1=${sign(unix, BODY)}`)
		);

		expect(result.ok === false && result.reason).toBe('bad_signature');
	});

	// held open rather than lost: the deployment is short a value, and Chariot's redelivery window is
	// where an operator sets it.
	it('refuses retryably where the deployment holds no signing secret', async () => {
		const result = await createChariotProvider({ ...CREDENTIALS, webhookSecret: null }).verifyEvent(
			delivery(`t=${T},v1=${sign(T, BODY)}`)
		);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false ? result.detail : '').toContain('CHARIOT_WEBHOOK_SECRET');
	});

	it('answers a verified delivery about anything but a grant as ignored', async () => {
		const body = JSON.stringify({
			id: 'event_456',
			created_at: '2024-01-19T18:48:56Z',
			category: 'unintegrated_grant.updated',
			associated_object_type: 'unintegrated_grant',
			associated_object_id: 'ug_1'
		});

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v1=${sign(T, body)}`, body)
		);

		expect(result.ok && result.value.kind).toBe('ignored');
	});

	// every `EventCategory` in `specs/2026-04-01.yaml` (https://github.com/chariot-giving/chariot-openapi),
	// with the object each is about. none names a refund or a dispute: a grant received and then
	// cancelled reaches the books through the settlement read (`readSettlement` above), and a returned
	// deposit is not read here at all (./chariot.ts's header).
	it.each([
		['grant.created', 'grant', 'ignored'],
		['grant.updated', 'grant', 'settlement'],
		['unintegrated_grant.created', 'unintegrated_grant', 'ignored'],
		['unintegrated_grant.updated', 'unintegrated_grant', 'ignored'],
		['donor_account.created', 'donor_account', 'ignored'],
		['donor_account.updated', 'donor_account', 'ignored'],
		['authorization_token.created', 'authorization_token', 'ignored'],
		['authorization_token.updated', 'authorization_token', 'ignored'],
		['grant_request.created', 'grant_request', 'ignored'],
		['grant_request.updated', 'grant_request', 'ignored'],
		['disbursement.created', 'disbursement', 'ignored'],
		['disbursement.updated', 'disbursement', 'ignored'],
		['inbound_transfer.created', 'inbound_transfer', 'ignored'],
		['inbound_transfer.updated', 'inbound_transfer', 'ignored'],
		['donation.created', 'donation', 'ignored'],
		['donation.updated', 'donation', 'ignored'],
		['deposit.created', 'deposit', 'ignored'],
		['deposit.updated', 'deposit', 'ignored'],
		['verification_request.created', 'verification_request', 'ignored'],
		['verification_request.updated', 'verification_request', 'ignored']
	])('reads a documented %s delivery about a %s as %s', async (category, objectType, kind) => {
		const calls = recording([]);
		const body = JSON.stringify({
			id: 'event_789',
			created_at: '2024-01-19T18:48:56Z',
			category,
			associated_object_type: objectType,
			associated_object_id: 'object_1'
		});

		const result = await createChariotProvider(CREDENTIALS).verifyEvent(
			delivery(`t=${T},v1=${sign(T, body)}`, body)
		);

		expect(result.ok && result.value.kind).toBe(kind);
		expect(calls).toHaveLength(0);
	});
});

describe('what the account is approved for', () => {
	/**
	 * Chariot publishes no approval to read, so the answer is the one a key that works can give: the
	 * account takes grants. the call is the cheapest read the key authorises, which is what turns a
	 * key the account at the address does not accept into a refusal naming both values.
	 */
	it('reports the daf rail active where the key reads the account', async () => {
		const calls = recording([{ status: 200, json: { results: [] } }]);

		const result = await createChariotProvider(CREDENTIALS).readAccountChargeability();

		expect(result).toStrictEqual({
			ok: true,
			value: { chargesEnabled: true, rails: { daf: 'active' } }
		});
		expect(calls[0]?.url).toBe('https://sandboxapi.givechariot.com/v1/grants?pageLimit=1');
	});

	it('refuses as unconfigured where the address does not accept the key', async () => {
		recording([{ status: 401, json: { title: 'Unauthorized', status: 401, detail: 'bad key' } }]);

		const result = await createChariotProvider(CREDENTIALS).readAccountChargeability();

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false ? result.detail : '').toContain('API key');
		expect(result.ok === false ? result.detail : '').toContain('Chariot API address');
		expect(result.ok === false ? result.detail : '').not.toContain('CHARIOT_API_KEY');
		expect(result.ok === false ? result.detail : '').not.toContain('CHARIOT_API_URL');
	});

	it('reports the daf rail switched on, asking nothing', async () => {
		const calls = recording([]);

		const result = await createChariotProvider(CREDENTIALS).readRailSwitchboard();

		expect(result).toStrictEqual({ ok: true, value: { daf: { offered: true, switchedOn: true } } });
		expect(calls).toHaveLength(0);
	});
});

describe('readReversal — a received grant cancelled', () => {
	const NOTICE = {
		id: 'event_123abc',
		kind: 'reversal',
		type: 'grant.updated',
		providerNoticeId: GRANT_ID,
		occurredAt: new Date('2024-11-02T09:00:01Z')
	} as const;

	// Chariot mints no id for the cancellation, so the refund's is derived from the grant's, and is
	// never the grant's: the gift's own payment row holds that one.
	it('reads the whole of what the grant settled back as a refund, under an id of its own', async () => {
		const calls = recording([{ status: 200, json: CANCELLED_AFTER_RECEIVED }]);

		const result = await createChariotProvider(CREDENTIALS).readReversal(NOTICE);

		expect(result).toStrictEqual({
			ok: true,
			value: {
				kind: 'refund',
				reversedTxnId: GRANT_ID,
				providerReversalId: `${GRANT_ID}:canceled`,
				occurredAt: new Date('2024-11-02T09:00:00Z'),
				reversedMetadata: {},
				amountMinor: null,
				currency: 'USD',
				feeReturnedMinor: null
			}
		});
		expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
			`GET https://sandboxapi.givechariot.com/v1/grants/${GRANT_ID}`
		]);
	});

	// read fresh, the grant is what counts, and a grant read received again has taken nothing back
	// since the delivery that named it.
	it.each([
		['received again', { ...CANCELLED_AFTER_RECEIVED, status: 'Completed' }],
		['cancelled and never received', { ...GRANT, status: 'Canceled' }]
	])('reads a grant now %s as nothing moved', async (_case, grant) => {
		recording([{ status: 200, json: grant }]);

		const result = await createChariotProvider(CREDENTIALS).readReversal(NOTICE);

		expect(result).toStrictEqual({
			ok: true,
			value: { kind: 'nothing_moved', providerReversalId: `${GRANT_ID}:canceled` }
		});
	});

	it('answers a grant Chariot does not return as not found', async () => {
		recording([{ status: 404, json: { title: 'Not Found', status: 404, detail: 'no grant' } }]);

		const result = await createChariotProvider(CREDENTIALS).readReversal(NOTICE);

		expect(result.ok === false && result.reason).toBe('not_found');
	});
});

describe('the arms a one-time grant has nothing behind', () => {
	it.each([
		['readRecurringGiftProvision', (p: PaymentProvider) => p.readRecurringGiftProvision()],
		['prepareRecurringGifts', (p: PaymentProvider) => p.prepareRecurringGifts()],
		['listWalletDomains', (p: PaymentProvider) => p.listWalletDomains()]
	])('refuses %s as unsupported, asking Chariot nothing', async (_name, arm) => {
		const calls = recording([]);

		const result = await arm(createChariotProvider(CREDENTIALS));

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(calls).toHaveLength(0);
	});
});

describe('the event subscription', () => {
	const HERE = 'https://give.example.org/api/chariot/webhook';

	function subscription(id: string, overrides: Record<string, unknown> = {}) {
		return {
			id,
			url: HERE,
			category: 'grant.updated',
			status: 'active',
			created_at: '2026-10-20T12:00:00Z',
			...overrides
		};
	}

	it('lists every live subscription on the account, every page, against the one category acted on', async () => {
		const calls = recording([
			{
				status: 200,
				json: {
					results: [subscription('sub-1'), subscription('sub-gone', { status: 'deleted' })],
					nextPageToken: 'page-2'
				}
			},
			{
				status: 200,
				json: { results: [subscription('sub-2', { status: 'requires_attention' })] }
			}
		]);

		const listed = await createChariotProvider(CREDENTIALS).listWebhookEndpoints();

		expect(listed).toEqual({
			ok: true,
			value: {
				requiredEventTypes: ['grant.updated'],
				endpoints: [
					{
						id: 'sub-1',
						url: HERE,
						enabled: true,
						eventTypes: ['grant.updated'],
						apiVersion: null,
						verificationStamp: null
					},
					{
						id: 'sub-2',
						url: HERE,
						enabled: false,
						eventTypes: ['grant.updated'],
						apiVersion: null,
						verificationStamp: null
					}
				]
			}
		});
		expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
			'GET https://sandboxapi.givechariot.com/v1/event_subscriptions?limit=100',
			'GET https://sandboxapi.givechariot.com/v1/event_subscriptions?limit=100&cursor=page-2'
		]);
	});

	/**
	 * the secret Chariot signs with is the one this app sent: no call hands one back, so the line the
	 * setup prints is only worth pasting if the subscription was made with it under the member the
	 * reference names — an unknown member is ignored for a random secret nobody holds.
	 */
	it('subscribes the address with a secret it mints, which then verifies a delivery signed with it', async () => {
		const calls = recording([
			{
				status: 200,
				json: { results: [subscription('sub-elsewhere', { url: 'https://other.example/x' })] }
			},
			{ status: 201, json: subscription('sub-new') }
		]);

		const registered = await createChariotProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		if (!registered.ok) throw new Error(registered.detail);
		const secret = registered.value.verificationValue;
		expect(secret).toMatch(/^[0-9a-f]{64}$/);
		expect(registered.value.endpoint).toMatchObject({ id: 'sub-new', url: HERE, enabled: true });
		const made = calls[1];
		expect(`${made?.method} ${made?.url}`).toBe(
			'POST https://sandboxapi.givechariot.com/v1/event_subscriptions'
		);
		expect(JSON.parse(made?.body ?? '')).toEqual({
			url: HERE,
			category: 'grant.updated',
			signing_secret: secret
		});

		const t = '2026-10-20T12:00:00Z';
		const body = JSON.stringify({ id: 'event_1', category: 'grant.updated' });
		const signature = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
		const verified = await createChariotProvider({
			...CREDENTIALS,
			webhookSecret: secret
		}).verifyEvent({ body, headers: { 'chariot-webhook-signature': `t=${t},v1=${signature}` } });
		expect(verified.ok).toBe(true);
	});

	it('mints a different secret on every subscription', async () => {
		recording([
			{ status: 200, json: { results: [] } },
			{ status: 201, json: subscription('sub-a') },
			{ status: 200, json: { results: [] } },
			{ status: 201, json: subscription('sub-b') }
		]);
		const provider = createChariotProvider(CREDENTIALS);

		const first = await provider.registerWebhookEndpoint(HERE);
		const second = await provider.registerWebhookEndpoint(HERE);

		expect(first.ok && second.ok && first.value.verificationValue).not.toBe(
			second.ok && second.value.verificationValue
		);
	});

	// the sandbox answers a create wrapped in `event_subscription`, where the reference shows the bare
	// subscription.
	it('reads a created subscription wrapped the way the sandbox answers', async () => {
		recording([
			{ status: 200, json: { results: [] } },
			{ status: 200, json: { event_subscription: subscription('sub-wrapped') } }
		]);

		const registered = await createChariotProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		expect(registered.ok && registered.value.endpoint.id).toBe('sub-wrapped');
	});

	it('subscribes nothing where the account already holds a subscription at the address', async () => {
		const calls = recording([{ status: 200, json: { results: [subscription('sub-here')] } }]);

		const registered = await createChariotProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		expect(registered).toMatchObject({ ok: false, reason: 'invalid_request' });
		expect(registered.ok ? '' : registered.detail).toContain('sub-here');
		expect(calls).toHaveLength(1);
	});

	it('carries no minted secret in a refusal', async () => {
		const calls = recording([
			{ status: 200, json: { results: [] } },
			{
				status: 400,
				json: { type: 'about:blank', title: 'API Error', status: 400, detail: 'bad url' }
			}
		]);

		const registered = await createChariotProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		const sent = JSON.parse(calls[1]?.body ?? '{}').signing_secret;
		expect(registered).toMatchObject({ ok: false, reason: 'invalid_request' });
		expect(JSON.stringify(registered)).not.toContain(sent);
	});

	/**
	 * created before the old one is marked deleted, so the account is never without a subscription
	 * here: the old secret goes on verifying until the run ends, and the new one is in the answer.
	 */
	it('replaces a subscription by creating the new one first, then marking the old one deleted', async () => {
		const calls = recording([
			{ status: 201, json: subscription('sub-new') },
			{ status: 200, json: subscription('sub-old', { status: 'deleted' }) }
		]);

		const replaced = await createChariotProvider(CREDENTIALS).replaceWebhookEndpoint(
			'sub-old',
			HERE
		);

		expect(replaced.ok && replaced.value.endpoint.id).toBe('sub-new');
		expect(calls.map((call) => `${call.method} ${call.url} ${call.body}`)).toEqual([
			expect.stringMatching(/^POST .*\/v1\/event_subscriptions \{/),
			'PATCH https://sandboxapi.givechariot.com/v1/event_subscriptions/sub-old {"status":"deleted"}'
		]);
	});

	it('leaves the old subscription alone where the new one was not created', async () => {
		const calls = recording([{ status: 500, json: { title: 'API Error', detail: 'down' } }]);

		const replaced = await createChariotProvider(CREDENTIALS).replaceWebhookEndpoint(
			'sub-old',
			HERE
		);

		expect(replaced).toMatchObject({ ok: false, reason: 'provider_error' });
		expect(calls).toHaveLength(1);
	});

	// a new secret handed back while the old subscription still delivers here would be a line that
	// verifies half of what arrives, so the new one is taken back down and the old secret stands.
	it('takes the new subscription back down where the old one could not be marked deleted', async () => {
		const calls = recording([
			{ status: 201, json: subscription('sub-new') },
			{ status: 500, json: { title: 'API Error', detail: 'down' } },
			{ status: 200, json: subscription('sub-new', { status: 'deleted' }) }
		]);

		const replaced = await createChariotProvider(CREDENTIALS).replaceWebhookEndpoint(
			'sub-old',
			HERE
		);

		expect(replaced).toMatchObject({ ok: false });
		expect(replaced.ok ? '' : replaced.detail).toMatch(/CHARIOT_WEBHOOK_SECRET.*still/);
		expect(calls.at(-1)).toMatchObject({
			method: 'PATCH',
			url: 'https://sandboxapi.givechariot.com/v1/event_subscriptions/sub-new',
			body: '{"status":"deleted"}'
		});
	});
});

describe('the organisation’s Connect', () => {
	const HOPE = {
		id: 'org_01jpjenf5q6cawy43yxfcrxhct',
		ein: '123456789',
		name: 'Hope Foundation',
		daf_eligible: true,
		city: 'Kigali',
		state: 'KG'
	};

	it('looks the EIN up in Chariot’s directory, keeping only the rows that carry it', async () => {
		const calls = recording([
			{
				status: 200,
				json: { results: [HOPE, { ...HOPE, id: 'org_near', ein: '123456780' }] }
			}
		]);

		const found = await createChariotDirectory(CREDENTIALS).findOrganisations('123456789');

		expect(found).toEqual({
			ok: true,
			value: [
				{
					id: HOPE.id,
					name: 'Hope Foundation',
					city: 'Kigali',
					state: 'KG',
					dafEligible: true
				}
			]
		});
		expect(calls[0]).toMatchObject({
			method: 'GET',
			url: 'https://sandboxapi.givechariot.com/v1/organizations/search?q=123456789',
			headers: { authorization: 'Bearer notarealchariotkey' }
		});
	});

	it('reads an organisation Chariot marks ineligible for fund gifts as ineligible', async () => {
		recording([{ status: 200, json: { results: [{ ...HOPE, daf_eligible: false }] } }]);

		const found = await createChariotDirectory(CREDENTIALS).findOrganisations('123456789');

		expect(found).toMatchObject({ ok: true, value: [{ dafEligible: false }] });
	});

	it('makes the Connect for the organisation with the contact it is given', async () => {
		const calls = recording([{ status: 201, json: { id: 'test_connect-1', active: true } }]);

		const connected = await createChariotDirectory(CREDENTIALS).connect(
			HOPE.id,
			'alerts@example.org'
		);

		expect(connected).toEqual({
			ok: true,
			value: { id: 'test_connect-1', active: true, existing: false }
		});
		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: 'https://sandboxapi.givechariot.com/v1/connects'
		});
		expect(JSON.parse(calls[0]?.body ?? '')).toEqual({
			organization_id: HOPE.id,
			contact: { email: 'alerts@example.org' }
		});
	});

	/** Create Connect answers 200 with the organisation's own where it already has one. */
	it('reads a Connect the organisation already had as existing, and one Chariot has not switched on as inactive', async () => {
		recording([{ status: 200, json: { id: 'test_connect-1', active: false } }]);

		const connected = await createChariotDirectory(CREDENTIALS).connect(
			HOPE.id,
			'alerts@example.org'
		);

		expect(connected).toEqual({
			ok: true,
			value: { id: 'test_connect-1', active: false, existing: true }
		});
	});

	it('refuses a Connect Chariot refused, naming the key where the address turned it down', async () => {
		recording([{ status: 401, json: { title: 'API Error', detail: 'unauthorized' } }]);

		const connected = await createChariotDirectory(CREDENTIALS).connect(
			HOPE.id,
			'alerts@example.org'
		);

		expect(connected).toMatchObject({ ok: false, reason: 'not_configured' });
		expect(connected.ok ? '' : connected.detail).toContain('API key');
		expect(connected.ok ? '' : connected.detail).not.toContain('CHARIOT_API_KEY');
	});
});
