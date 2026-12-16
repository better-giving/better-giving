import {
	PAYMENT_METHODS as SETTLED_RAILS,
	PAYMENT_STATUSES,
	type PaymentStatus
} from '../db/schema';
import type { PayoutReturned, PayoutSettled } from '../ledger/payouts';
import { coinsOf } from '../sponsor/readiness';
import {
	DONATION_METADATA_KEY,
	FEE_COVERED_METADATA_KEY,
	GIFT_MINOR_METADATA_KEY,
	INTERVAL_METADATA_KEY,
	RECURRING_GIFT_STATES,
	type Arrival,
	type DeliveredAttempt,
	type DepositInstructions,
	type Intent,
	type IntentRequest,
	type PayableCoin,
	type PaymentEvent,
	type PaymentFailure,
	type PaymentFailureReason,
	type PaymentProvider,
	type PaymentResult,
	type ReadinessBody,
	type RecurringEvent,
	type RecurringGift,
	type RecurringGiftEnd,
	type RecurringGiftNotice,
	type RecurringGiftProvision,
	type RecurringGiftRequest,
	type RecurringGiftStanding,
	type RecurringGiftState,
	type ReversalEvent,
	type ReversalRead,
	type SettledRail,
	type Settlement,
	type SponsorFeed,
	type SponsoredGift,
	type WebhookDelivery
} from './provider';

// the sponsor adapter: a hosted charity site whose gifts the fiscal sponsor takes as donee and
// merchant, through the sponsor's partner API at `SPONSOR_API_URL`.
//
// every call is `fetch` — the one this module is handed, so ./sponsor.spec.ts drives it with no
// network — and the events signature is WebCrypto's HMAC, so ./sole-importer.spec.ts has nothing to
// guard here.
//
// **it answers the one-off payment (a coin deposit included), the repeating gift, the payment and
// reversal reads and the events, and refuses everything else** as `unsupported`: the account and rail
// reads (the sponsor's readiness is stored from its events and read from the database, never asked
// per request), the webhook endpoint arms (events are delivered on `/api/sponsor/events`, signed
// with `SPONSOR_EVENTS_SECRET` on self-hosted installs or authenticated by the host binding on
// hosted sites, so there is no endpoint to register), the wallet arms, and the coin estimate, which
// the sponsor has no route for.
// the repeating-gift provision reads and the coin list answer from `GET /readiness`, for a caller
// that is not a page view.

/** the sponsor's partner API. */
export const SPONSOR_API_URL = 'https://better.giving/api/partner/v1';

/**
 * a donor is waiting on the answer: `TIMEOUT_MS` in ./paypal.ts argues the figure. the member list's
 * background send waits no longer than that either (../sponsor/members-send.ts).
 */
export const TIMEOUT_MS = 12_000;

/**
 * what an outbound call to the sponsor's partner API needs:
 * - `apiKey` as a string: self-hosted HTTPS with `Authorization: Bearer <apiKey>`.
 * - `apiKey: null`: host-authenticated binding (no `Authorization` header sent).
 */
export type SponsorCallCredentials = {
	/** `SPONSOR_API_KEY`, sent as a bearer token, never logged, never echoed; `null` over a host binding. */
	readonly apiKey: string | null;
	readonly fetch: typeof globalThis.fetch;
	/** stable cache key for `readSponsorBalanceCached` when `apiKey` is `null`. */
	readonly cacheKey?: string | undefined;
};

/** what the adapter needs to talk to the sponsor and verify inbound events. */
export type SponsorCredentials = SponsorCallCredentials & {
	/** `SPONSOR_EVENTS_SECRET`, the `whsec_` secret the sponsor signs this site's events with; `null` over a host binding. */
	readonly eventsSecret: string | null;
	/** `true` only when the current inbound request arrived over the host's authenticated sponsor-event channel. */
	readonly eventAuthenticated?: boolean | undefined;
};

type Answer = { readonly status: number; readonly body: unknown; readonly hasApiKey: boolean };

/** one call to the sponsor's partner API: the answer as it came, or why none did. */
async function callSponsor(
	credentials: SponsorCallCredentials,
	method: 'GET' | 'POST' | 'PUT',
	path: string,
	options: { readonly body?: unknown; readonly idempotencyKey?: string } = {}
): Promise<Answer | PaymentFailure> {
	let response: Response;
	try {
		response = await credentials.fetch(`${SPONSOR_API_URL}${path}`, {
			method,
			headers: {
				...(credentials.apiKey === null ? {} : { authorization: `Bearer ${credentials.apiKey}` }),
				accept: 'application/json',
				...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
				...(options.idempotencyKey === undefined
					? {}
					: { 'idempotency-key': options.idempotencyKey })
			},
			body: options.body === undefined ? null : JSON.stringify(options.body),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (error) {
		return unreachable(error);
	}
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		body = null;
	}
	return { status: response.status, body, hasApiKey: credentials.apiKey !== null };
}

/** one member of the list the sponsor keeps, by the permissions their role grants. */
export type SponsoredMember = { readonly email: string; readonly money: boolean };

/**
 * `PUT /members`: the site's whole member list — joined members and live invitations — at `version`,
 * which replaces the sponsor's copy while the sponsor holds no higher one. the body is exactly
 * `{ version, members: [{ email, money }] }`: never a role, and a later permission is another field
 * beside `money`. `idempotencyKey` names the version, so a retry of one list is one write.
 *
 * the answer carries no personal data. a failure is the port's (`refusal`): 401 is `not_configured`
 * and 422 `invalid_request`, which the caller treats as refused; so is any other 4xx but a 404 or a
 * 429, and a 5xx or a fault is a failure to try again.
 */
export async function putSponsorMembers(
	credentials: SponsorCallCredentials,
	snapshot: { readonly version: number; readonly members: readonly SponsoredMember[] }
): Promise<PaymentResult<null>> {
	const answer = await callSponsor(credentials, 'PUT', '/members', {
		body: {
			version: snapshot.version,
			members: snapshot.members.map(({ email, money }) => ({ email, money }))
		},
		idempotencyKey: `members-${snapshot.version}`
	});
	if ('ok' in answer) return answer;
	return answer.status === 200 ? { ok: true, value: null } : refusal(answer);
}

/** keep only the status and local reason. a response or transport error may repeat the address. */
export async function putNotificationAddress(
	credentials: SponsorCallCredentials,
	{ version, email }: { readonly version: number; readonly email: string | null }
): Promise<PaymentResult<null>> {
	const answer = await callSponsor(credentials, 'PUT', '/notification-address', {
		body: { version, email },
		idempotencyKey: `notification-address-${version}`
	});
	if ('ok' in answer) return { ok: false, reason: answer.reason, detail: answer.reason };
	if (answer.status === 200) return { ok: true, value: null };
	const reason = reasonOfStatus(answer.status);
	return { ok: false, reason, detail: `${answer.status} ${reason}` };
}

export function createSponsorProvider(credentials: SponsorCredentials): PaymentProvider {
	const call = (
		method: 'GET' | 'POST',
		path: string,
		options?: { readonly body?: unknown; readonly idempotencyKey?: string }
	) => callSponsor(credentials, method, path, options);

	return {
		processor: 'sponsor',

		async createIntent(request: IntentRequest): Promise<PaymentResult<Intent>> {
			const sponsored = request.sponsored;
			if (sponsored === undefined) {
				return {
					ok: false,
					reason: 'invalid_request',
					detail: 'A payment through the sponsor was asked for with no gift to tell it of.'
				};
			}
			const answer = await call('POST', '/payments', {
				body: paymentBody(request, sponsored),
				// the gift id, so a retried press resolves to the payment the first one made.
				idempotencyKey: sponsored.giftId
			});
			if ('ok' in answer) return answer;
			if (answer.status !== 200 && answer.status !== 201) return refusal(answer);
			const id = stringField(answer.body, 'id');
			const token = stringField(field(answer.body, 'client'), 'token');
			if (id === null || token === null) return unreadable('the payment it created');
			const reference = stringField(answer.body, 'reference');
			if (request.method !== 'crypto') {
				return {
					ok: true,
					value: {
						providerTxnId: id,
						paymentToken: token,
						...(reference === null ? {} : { reference })
					}
				};
			}
			// a gift paid to an address: the sponsor's token is the payment's id, and a waiting screen
			// reads the gift's standing by the donation id instead (`Intent.paymentToken`). a deposit the
			// form would refuse is one the donor must never be shown, so it is unreadable here.
			const deposit = depositOf(field(answer.body, 'deposit'));
			if (deposit === null) return unreadable('a crypto payment with no deposit a donor can pay');
			return {
				ok: true,
				value: {
					providerTxnId: id,
					paymentToken: sponsored.giftId,
					...(reference === null ? {} : { reference }),
					deposit
				}
			};
		},

		async verifyEvent(delivery: WebhookDelivery): Promise<PaymentResult<PaymentEvent>> {
			const verified =
				credentials.eventsSecret !== null
					? await verifies(credentials.eventsSecret, delivery, Date.now())
					: credentials.eventAuthenticated === true
						? verifiesTrustedHeaders(delivery, Date.now())
						: 'The delivery did not arrive over the host’s sponsor-event channel.';
			if (verified !== null) return { ok: false, reason: 'bad_signature', detail: verified };
			return sponsorEvent(parseJson(delivery.body));
		},

		/** `GET /payments/{id}`, a pure read: the sponsor completes its own captures. */
		async readSettlement(providerTxnId: string): Promise<PaymentResult<Settlement>> {
			const answer = await call('GET', `/payments/${encodeURIComponent(providerTxnId)}`);
			if ('ok' in answer) return answer;
			if (answer.status !== 200) return refusal(answer);
			const settlement = settlementOf(answer.body);
			return settlement === null
				? unreadable(`payment ${providerTxnId}`)
				: { ok: true, value: settlement };
		},

		/**
		 * the sponsor sets repeating gifts up on its own side, so there is nothing to create: this reads
		 * `GET /readiness` and answers `created: false` where it states a cadence for some way to give.
		 */
		async prepareRecurringGifts(): Promise<PaymentResult<RecurringGiftProvision>> {
			const standing = await recurringStanding(call);
			if (!standing.ok) return standing;
			return standing.value === 'ready'
				? { ok: true, value: { created: false } }
				: unsupported(NO_REPEATING_GIFTS);
		},

		/** `GET /readiness`: `ready` where it states a cadence for some way to give, else `absent`. */
		readRecurringGiftProvision: () => recurringStanding(call),

		/**
		 * `POST /recurring`: the one-off payment's body plus `interval` and `donor_page_url`. the donor's
		 * browser confirms the first collection with `client.token`; the plan is written by that
		 * collection (`recurring.charged`), not by this call.
		 */
		async createRecurringGift(
			request: RecurringGiftRequest
		): Promise<PaymentResult<RecurringGift>> {
			const sponsored = request.sponsored;
			if (sponsored === undefined) {
				return {
					ok: false,
					reason: 'invalid_request',
					detail: 'A repeating gift through the sponsor was asked for with no gift to tell it of.'
				};
			}
			const answer = await call('POST', '/recurring', {
				body: {
					...paymentBody(
						{
							currency: request.currency,
							method: request.method,
							deploymentOrigin: new URL(request.donorPageUrl).origin
						},
						sponsored
					),
					interval: request.interval,
					donor_page_url: request.donorPageUrl
				},
				// the gift id, so a retried press resolves to the recurring gift the first one made.
				idempotencyKey: sponsored.giftId
			});
			if ('ok' in answer) return answer;
			if (answer.status !== 200 && answer.status !== 201) return refusal(answer);
			const id = stringField(answer.body, 'id');
			const customerId = stringField(answer.body, 'customer_id');
			const token = stringField(field(answer.body, 'client'), 'token');
			const startedAt = dateOf(stringField(answer.body, 'started_at'));
			if (id === null || customerId === null || token === null || startedAt === null) {
				return unreadable('the recurring gift it created');
			}
			return {
				ok: true,
				value: {
					providerGiftId: id,
					providerCustomerId: customerId,
					state: giftStateOf(stringField(answer.body, 'state')),
					paymentToken: token,
					startedAt
				}
			};
		},

		/** `POST /recurring/{id}/cancel`, which the sponsor answers the same way each time it is repeated. */
		async cancelRecurringGift(providerGiftId: string): Promise<PaymentResult<RecurringGiftEnd>> {
			const answer = await call('POST', `/recurring/${encodeURIComponent(providerGiftId)}/cancel`, {
				// the gift's own id, so a repeat of one cancel is one cancel.
				idempotencyKey: `cancel-${providerGiftId}`
			});
			if ('ok' in answer) return answer;
			if (answer.status !== 200) return refusal(answer);
			const endedAt = dateOf(stringField(answer.body, 'ended_at'));
			if (endedAt === null) return unreadable(`the end of recurring gift ${providerGiftId}`);
			return { ok: true, value: { providerGiftId, endedAt } };
		},

		/** `GET /recurring/{id}`, for the commitment a `recurring.*` event names. */
		async readRecurringGift(event: RecurringEvent): Promise<PaymentResult<RecurringGiftNotice>> {
			const answer = await call('GET', `/recurring/${encodeURIComponent(event.providerNoticeId)}`);
			if ('ok' in answer) return answer;
			if (answer.status !== 200) return refusal(answer);
			const notice = noticeOf(answer.body, event);
			return notice === null
				? unreadable(`recurring gift ${event.providerNoticeId}`)
				: { ok: true, value: notice };
		},

		/** `GET /reversals/{id}`, for the reversal a refund or dispute event names. */
		async readReversal(event: ReversalEvent): Promise<PaymentResult<ReversalRead>> {
			const answer = await call('GET', `/reversals/${encodeURIComponent(event.providerNoticeId)}`);
			if ('ok' in answer) return answer;
			if (answer.status !== 200) return refusal(answer);
			const reversal = reversalOf(answer.body);
			return reversal === null
				? unreadable(`reversal ${event.providerNoticeId}`)
				: { ok: true, value: reversal };
		},
		readAccountChargeability: async () => unsupported(NO_ACCOUNT_READ),
		readRailSwitchboard: async () => unsupported(NO_ACCOUNT_READ),
		listWebhookEndpoints: async () => unsupported(NO_ENDPOINT),
		registerWebhookEndpoint: async () => unsupported(NO_ENDPOINT),
		resubscribeWebhookEndpoint: async () => unsupported(NO_ENDPOINT),
		replaceWebhookEndpoint: async () => unsupported(NO_ENDPOINT),
		listWalletDomains: async () => unsupported(NO_WALLETS),
		registerWalletDomain: async () => unsupported(NO_WALLETS),
		/** `GET /readiness`'s `coins`, for a caller that is not a page view: a form is served the stored list. */
		async listPayableCoins(): Promise<PaymentResult<readonly PayableCoin[]>> {
			const read = await readReadiness(call);
			if (!read.ok) return read;
			const coins = coinsOf(field(read.value, 'coins'));
			return coins === null
				? unreadable('a readiness with no coin list')
				: { ok: true, value: coins };
		},
		estimateCoinValue: async () => unsupported(NO_ESTIMATE)
	};
}

const NO_REPEATING_GIFTS =
	'The sponsor states no cadence a gift here could repeat on, and sets repeating gifts up on its own side.';
const NO_ACCOUNT_READ =
	'The sponsor’s readiness is not read per request by this release, so it has no account read.';
const NO_ENDPOINT =
	'The sponsor posts this site’s events to an address provisioning set, so there is no endpoint to register or read.';
const NO_WALLETS = 'This release asks the sponsor nothing about wallet hosts.';
const NO_ESTIMATE = 'The sponsor has no route that prices an amount of a coin.';

type Call = (
	method: 'GET' | 'POST',
	path: string,
	options?: { readonly body?: unknown; readonly idempotencyKey?: string }
) => Promise<Answer | PaymentFailure>;

/** `GET /readiness`, the body as it came. */
async function readReadiness(call: Call): Promise<PaymentResult<unknown>> {
	const answer = await call('GET', '/readiness');
	if ('ok' in answer) return answer;
	if (answer.status !== 200) return refusal(answer);
	return objectOf(answer.body) === null
		? unreadable('the readiness')
		: { ok: true, value: answer.body };
}

/**
 * whether the sponsor states a repeating cadence for any way to give: `ready` then, `absent`
 * otherwise. the sponsor, not this site, holds what repeating gifts are charged against.
 */
async function recurringStanding(call: Call): Promise<PaymentResult<RecurringGiftStanding>> {
	const read = await readReadiness(call);
	if (!read.ok) return read;
	const table = objectOf(field(read.value, 'intervals'));
	const stated = Object.values(table ?? {}).some(
		(cadences) => Array.isArray(cadences) && cadences.some((cadence) => isRepeating(cadence))
	);
	return { ok: true, value: stated ? 'ready' : 'absent' };
}

function isRepeating(cadence: unknown): boolean {
	return cadence === 'monthly' || cadence === 'yearly';
}

/**
 * a read gift's state for a notice: the sponsor's word where it is one of the four, and otherwise
 * `lapsed` with the word said back, so a gift in a state this app does not know is never kept
 * collecting and an operator is told (`RecurringGiftNotice.stateSaid`).
 */
function noticeState(state: string | null): {
	readonly state: RecurringGiftState;
	readonly stateSaid?: string;
} {
	return (RECURRING_GIFT_STATES as readonly (string | null)[]).includes(state)
		? { state: state as RecurringGiftState }
		: { state: 'lapsed', stateSaid: state ?? 'none' };
}

function giftStateOf(state: string | null): RecurringGiftState {
	return (RECURRING_GIFT_STATES as readonly (string | null)[]).includes(state)
		? (state as RecurringGiftState)
		: 'pending';
}

/**
 * `GET /events?after=<seq>`, this site's events in commit order — the pull's read, where a
 * delivery was missed (`SPONSOR_EVENTS_SECRET` signs what arrives, and this read is what its key
 * authenticates instead). the envelopes are handed over unread: the caller reads each through
 * `sponsorEvent`. an empty page that says more follow is `unreadable`, as is one whose sequence
 * numbers do not follow `after`, since a feed that answers either is one this app cannot page
 * through.
 */
export async function readSponsorFeed(
	credentials: SponsorCallCredentials,
	after: number
): Promise<PaymentResult<SponsorFeed>> {
	let response: Response;
	try {
		response = await credentials.fetch(`${SPONSOR_API_URL}/events?after=${after}`, {
			method: 'GET',
			headers: {
				...(credentials.apiKey === null ? {} : { authorization: `Bearer ${credentials.apiKey}` }),
				accept: 'application/json'
			},
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (error) {
		return unreachable(error);
	}
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		body = null;
	}
	if (response.status !== 200) {
		return refusal({ status: response.status, body, hasApiKey: credentials.apiKey !== null });
	}
	const events = field(body, 'events');
	const more = field(body, 'has_more');
	if (!Array.isArray(events) || typeof more !== 'boolean') {
		return unreadable(`the events after ${after}`);
	}
	if (events.length === 0) {
		return more
			? unreadable(`an empty page of events after ${after} that says more follow`)
			: { ok: true, value: { events, next: after, more: false } };
	}
	const sequences = events.map((envelope) => field(envelope, 'seq'));
	const last = sequences[events.length - 1];
	if (!sequences.every((seq) => isSeq(seq)) || !isSeq(last) || last < after) {
		return unreadable(`a page of events after ${after} whose sequence numbers do not follow it`);
	}
	return { ok: true, value: { events, next: last, more } };
}

/** the sponsor's *Balance* (`GET /balance`): what the dashboard's balance card states. */
export type SponsorBalance = {
	/** the code every figure below is minor units of. */
	readonly currency: string;
	readonly asOf: Date;
	/** what the next payout would pay. */
	readonly availableMinor: number;
	/** grants not yet settled. */
	readonly pendingMinor: number;
	readonly savingsMinor: number;
	readonly investmentsMinor: number;
	/** `null` where nothing is due: below the minimum, or no payout method. */
	readonly nextPayout: { readonly date: string; readonly amountMinor: number } | null;
	readonly payoutMinimumMinor: number;
	/** the nonprofit's payouts page on the sponsor's site. */
	readonly manageUrl: string;
};

/** a dashboard is waiting on the answer, so the wait is shorter than a donor's (`TIMEOUT_MS`). */
const BALANCE_TIMEOUT_MS = 5_000;

/**
 * `GET /balance`, one read, not cached: the body validated into a `SponsorBalance`, and anything
 * else (a timeout, a refusal, a body that is not the contract's) as a failure the caller states as
 * "balance unavailable".
 */
export async function readSponsorBalance(
	credentials: SponsorCallCredentials
): Promise<PaymentResult<SponsorBalance>> {
	let response: Response;
	try {
		response = await credentials.fetch(`${SPONSOR_API_URL}/balance`, {
			method: 'GET',
			headers: {
				...(credentials.apiKey === null ? {} : { authorization: `Bearer ${credentials.apiKey}` }),
				accept: 'application/json'
			},
			signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS)
		});
	} catch (error) {
		// inline, not `unreachable()`: its "whether it took effect" sentence is a write's, and a
		// read changes nothing.
		return {
			ok: false,
			reason: 'unreachable',
			detail: `No answer came back from the sponsor. The transport said: ${messageOf(error)}`
		};
	}
	let body: unknown = null;
	try {
		body = await response.json();
	} catch {
		body = null;
	}
	if (response.status !== 200) {
		return refusal({ status: response.status, body, hasApiKey: credentials.apiKey !== null });
	}
	const balance = balanceOf(body);
	return balance === null ? unreadable('the balance') : { ok: true, value: balance };
}

function balanceOf(body: unknown): SponsorBalance | null {
	const currency = stringField(body, 'currency');
	const asOf = dateOf(stringField(body, 'as_of'));
	const manageUrl = stringField(body, 'manage_url');
	const available = field(body, 'available_minor');
	const pending = field(body, 'pending_minor');
	const savings = field(body, 'savings_minor');
	const investments = field(body, 'investments_minor');
	const minimum = field(body, 'payout_minimum_minor');
	if (
		currency === null ||
		asOf === null ||
		manageUrl === null ||
		!isMinor(available) ||
		!isMinor(pending) ||
		!isMinor(savings) ||
		!isMinor(investments) ||
		!isMinor(minimum)
	) {
		return null;
	}
	const due = field(body, 'next_payout') ?? null;
	let nextPayout: SponsorBalance['nextPayout'] = null;
	if (due !== null) {
		const date = stringField(due, 'date');
		const amount = field(due, 'amount_minor');
		if (date === null || dateOf(date) === null || !isMinor(amount)) return null;
		nextPayout = { date, amountMinor: amount };
	}
	return {
		currency: currency.toUpperCase(),
		asOf,
		availableMinor: available,
		pendingMinor: pending,
		savingsMinor: savings,
		investmentsMinor: investments,
		nextPayout,
		payoutMinimumMinor: minimum,
		manageUrl
	};
}

/**
 * how long a good balance answer stands (./sponsor.spec.ts: "holds a good answer for a minute and
 * asks again after it").
 */
const BALANCE_TTL_MS = 60_000;

/**
 * the answers `readSponsorBalanceCached` holds, by the key that asked. an answer and never a client
 * built from configuration, so a module-scope map is not the singleton AGENTS.md → Runtime bans;
 * it is in process because the app runs as one process (AGENTS.md → Storage).
 */
const balances = new Map<string, { readonly at: number; readonly value: SponsorBalance }>();

/** forgets every held answer, for a spec that starts from an empty cache. */
export function forgetSponsorBalances(): void {
	balances.clear();
}

/**
 * `readSponsorBalance`, with a good answer held for a minute. a failed read is never held, so the
 * next load asks again.
 */
export async function readSponsorBalanceCached(
	credentials: SponsorCallCredentials,
	now: Date
): Promise<PaymentResult<SponsorBalance>> {
	const trimmedCacheKey = credentials.cacheKey?.trim();
	const key =
		credentials.apiKey !== null
			? `key:${credentials.apiKey}`
			: trimmedCacheKey !== undefined && trimmedCacheKey !== ''
				? `binding:${trimmedCacheKey}`
				: null;
	const at = now.getTime();
	if (key !== null) {
		const held = balances.get(key);
		if (held !== undefined) {
			if (at - held.at < BALANCE_TTL_MS && at >= held.at) {
				return { ok: true, value: held.value };
			}
			balances.delete(key);
		}
	}
	const read = await readSponsorBalance(credentials);
	if (read.ok && key !== null) {
		for (const [entryKey, entry] of balances) {
			if (at - entry.at >= BALANCE_TTL_MS || at < entry.at) balances.delete(entryKey);
		}
		balances.set(key, { at, value: read.value });
	}
	return read;
}

function isSeq(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** how far a delivery's `webhook-timestamp` may be from this server's clock, either way. */
const TOLERANCE_MS = 5 * 60_000;

/**
 * checks the `webhook-id` and `webhook-timestamp` headers on a delivery already authenticated by
 * the host's sponsor-event channel (no HMAC signature is sent on a hosted service binding).
 */
function verifiesTrustedHeaders(delivery: WebhookDelivery, now: number): string | null {
	const id = delivery.headers['webhook-id'];
	const timestamp = delivery.headers['webhook-timestamp'];
	if (id === undefined || id.trim() === '' || timestamp === undefined) {
		return 'The delivery carried no `webhook-id` or `webhook-timestamp` header.';
	}
	if (!/^\d+$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > TOLERANCE_MS) {
		return 'The delivery’s `webhook-timestamp` is more than five minutes from this server’s clock.';
	}
	return null;
}

/**
 * whether a delivery is signed with this site's events secret, under Standard Webhooks
 * (https://www.standardwebhooks.com): `webhook-signature` holds space-separated `v1,<base64>`
 * entries, any of which may match — the sponsor sends two while it rotates the secret — each an
 * HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>` keyed with the base64 after `whsec_`.
 *
 * `null` where it verifies, and otherwise the sentence why not. `crypto.subtle.verify` makes the
 * comparison, which is constant-time.
 */
async function verifies(
	secret: string,
	delivery: WebhookDelivery,
	now: number
): Promise<string | null> {
	const id = delivery.headers['webhook-id'];
	const timestamp = delivery.headers['webhook-timestamp'];
	const signatures = delivery.headers['webhook-signature'];
	if (id === undefined || timestamp === undefined || signatures === undefined) {
		return 'The delivery carried no `webhook-id`, `webhook-timestamp` or `webhook-signature` header.';
	}
	if (!/^\d+$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > TOLERANCE_MS) {
		return 'The delivery’s `webhook-timestamp` is more than five minutes from this server’s clock.';
	}
	const keyBytes = base64Bytes(secret.startsWith('whsec_') ? secret.slice(6) : secret);
	if (keyBytes === null) {
		return '`SPONSOR_EVENTS_SECRET` is not a `whsec_` secret; ask the sponsor for this site’s.';
	}
	const key = await crypto.subtle.importKey(
		'raw',
		keyBytes,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['verify']
	);
	const signed = new TextEncoder().encode(`${id}.${timestamp}.${delivery.body}`);
	for (const entry of signatures.split(' ')) {
		const [version, encoded] = entry.split(',');
		if (version !== 'v1' || encoded === undefined) continue;
		const signature = base64Bytes(encoded);
		if (signature === null) continue;
		if (await crypto.subtle.verify('HMAC', key, signature, signed)) return null;
	}
	return 'No signature on the delivery was made with `SPONSOR_EVENTS_SECRET`.';
}

function base64Bytes(text: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
	try {
		return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
	} catch {
		return null;
	}
}

/**
 * a sponsor event envelope `{ id, seq, type, created_at, data }` read into the port's event, for a
 * body this app already trusts: a delivery `verifyEvent` verified, or a page of the sponsor's
 * `GET /events`, which the key authenticates.
 */
export function sponsorEvent(envelope: unknown): PaymentResult<PaymentEvent> {
	const id = stringField(envelope, 'id');
	const type = stringField(envelope, 'type');
	const occurredAt = dateOf(stringField(envelope, 'created_at'));
	if (id === null || type === null || occurredAt === null) return notAnEvent('its envelope');
	const data = field(envelope, 'data');
	const delivered = { id, type, occurredAt };

	if (type === 'payment.settled') {
		const providerTxnId = stringField(data, 'id');
		if (providerTxnId === null) return notAnEvent('a payment with no id');
		return { ok: true, value: { ...delivered, kind: 'settlement', providerTxnId } };
	}
	if (REVERSAL_TYPES.has(type)) {
		const providerNoticeId = stringField(data, 'id');
		if (providerNoticeId === null) return notAnEvent('a reversal with no id');
		return { ok: true, value: { ...delivered, kind: 'reversal', providerNoticeId } };
	}
	if (type === 'payout.settled') {
		const body = payoutSettledOf(data);
		if (body === null) return notAnEvent('a payout');
		return { ok: true, value: { ...delivered, kind: 'payout', payout: { kind: 'settled', body } } };
	}
	if (type === 'payout.returned') {
		const body = payoutReturnedOf(data);
		if (body === null) return notAnEvent('a payout return');
		return {
			ok: true,
			value: { ...delivered, kind: 'payout', payout: { kind: 'returned', body } }
		};
	}
	if (type === 'availability.changed') {
		const readiness = readinessOf(data);
		if (readiness !== null) {
			return { ok: true, value: { ...delivered, kind: 'availability', readiness } };
		}
		// ignored rather than refused: a refusal holds the pull's cursor here every hour
		// (../payouts/pull.ts), stopping every payment and payout behind it, and the sponsor's next
		// revision replaces this one whole.
		console.error('the sponsor’s readiness body could not be read, so it is ignored:', id);
		return { ok: true, value: { ...delivered, kind: 'ignored' } };
	}
	if (RECURRING_TYPES.has(type)) {
		// a collection's event carries the commitment and the payment; the others carry the commitment.
		const providerNoticeId = stringField(
			type === 'recurring.charged' ? field(data, 'recurring') : data,
			'id'
		);
		if (providerNoticeId === null) return notAnEvent('a recurring gift with no id');
		if (type === 'recurring.charged') {
			const providerTxnId = stringField(field(data, 'payment'), 'id');
			if (providerTxnId === null) return notAnEvent('a recurring collection with no payment id');
			return {
				ok: true,
				value: { ...delivered, kind: 'recurring', providerNoticeId, providerTxnId }
			};
		}
		if (type === 'recurring.failed') {
			const attempt = failedAttemptOf(field(data, 'failed_attempt'));
			return {
				ok: true,
				value: {
					...delivered,
					kind: 'recurring',
					providerNoticeId,
					...(attempt === null ? {} : { delivered: attempt })
				}
			};
		}
		return { ok: true, value: { ...delivered, kind: 'recurring', providerNoticeId } };
	}
	if (type === 'payment.failed' || type === 'payment.expired') {
		// a coin deposit nobody paid is the one failed payment a donor is left waiting on: its address
		// is watched until it expires, and only a read that finds it `cancelled` or `failed` ends the
		// wait. any other rail's failure is a payment the donor was told of in the browser.
		const providerTxnId = stringField(data, 'id');
		if (stringField(data, 'method') === 'crypto' && providerTxnId !== null) {
			return { ok: true, value: { ...delivered, kind: 'settlement', providerTxnId } };
		}
	}
	// any other failed or expired payment moved no money: nothing here acts on it, nor on a type the
	// contract adds later.
	return { ok: true, value: { ...delivered, kind: 'ignored' } };
}

/** the events about a repeating gift: one collection, a failed one, and the gift ending. */
const RECURRING_TYPES: ReadonlySet<string> = new Set([
	'recurring.charged',
	'recurring.failed',
	'recurring.ended'
]);

/**
 * a `failed_attempt` as the delivery states it: the attempt's count, when it fails next and what it
 * asked for. `amount` is the minor figure the attempt asked for, whether the sponsor states it as that
 * or as the four parts a payment states, of which the site's share is the gift and its cover. null
 * where the delivery states none, which reads the failure as the commitment's own standing.
 */
function failedAttemptOf(value: unknown): DeliveredAttempt | null {
	const attemptCount = field(value, 'attempt_count');
	const currency = stringField(value, 'currency');
	const asked = field(value, 'amount');
	const amountMinor = isMinor(asked)
		? asked
		: isMinor(field(asked, 'gift')) && isMinor(field(asked, 'gift_fee_cover'))
			? (field(asked, 'gift') as number) + (field(asked, 'gift_fee_cover') as number)
			: null;
	if (!isMinor(attemptCount) || attemptCount < 1 || currency === null || amountMinor === null) {
		return null;
	}
	const failedAt = dateOf(stringField(value, 'failed_at'));
	return {
		attemptCount,
		nextRetryAt: dateOf(stringField(value, 'next_retry_at')),
		amountMinor,
		currency: currency.toUpperCase(),
		...(failedAt === null ? {} : { failedAt })
	};
}

/**
 * a sponsor *Recurring gift* as ../donations/collect.ts reads one. the metadata is rebuilt from
 * `gift_id`, `interval` and the parts, under the keys `commitmentMetadata` in ./provider.ts writes,
 * because the sponsor stores none of this app's and the first collection writes its plan from them.
 * `event` says which of the two things the delivery was about, and the collection it names.
 */
function noticeOf(body: unknown, event: RecurringEvent): RecurringGiftNotice | null {
	const id = stringField(body, 'id');
	const customerId = stringField(body, 'customer_id');
	const giftId = stringField(body, 'gift_id');
	const amount = field(body, 'amount');
	const gift = field(amount, 'gift');
	const giftFeeCover = field(amount, 'gift_fee_cover');
	if (id === null || customerId === null || giftId === null) return null;
	if (!isMinor(gift) || !isMinor(giftFeeCover)) return null;
	const stated = stringField(body, 'interval');
	const interval = stated === 'monthly' || stated === 'yearly' ? stated : null;
	const attempt = event.type === 'recurring.failed' ? event.delivered : undefined;
	return {
		about:
			event.type === 'recurring.charged' || attempt !== undefined ? 'collection' : 'commitment',
		providerGiftId: id,
		providerCustomerId: customerId,
		...noticeState(stringField(body, 'state')),
		interval,
		metadata: {
			[DONATION_METADATA_KEY]: giftId,
			...(interval === null ? {} : { [INTERVAL_METADATA_KEY]: interval }),
			[GIFT_MINOR_METADATA_KEY]: String(gift),
			[FEE_COVERED_METADATA_KEY]: giftFeeCover > 0 ? 'true' : 'false'
		},
		nextChargeAt: dateOf(stringField(body, 'next_charge_at')),
		providerTxnId: event.providerTxnId ?? null,
		endedAt: dateOf(stringField(body, 'ended_at')),
		...(attempt === undefined
			? {}
			: { failedAttempt: { attemptKey: event.id, failedAt: event.occurredAt, ...attempt } })
	};
}

/**
 * a sponsor *Payment* as the settlement path reads one.
 *
 * the amount is `gift + gift_fee_cover`: the contribution and its cover are the sponsor's and never
 * enter this site's figures. the metadata is rebuilt from `gift_id` and the parts, under the keys
 * ../donations/settle.ts reads, because the sponsor stores none of this app's. `fee` is left null:
 * the sponsor reports it for information, and the site posts none.
 */
function settlementOf(payment: unknown): Settlement | null {
	const id = stringField(payment, 'id');
	const giftId = stringField(payment, 'gift_id');
	const status = stringField(payment, 'status');
	const currency = stringField(payment, 'currency');
	const occurredAt = dateOf(stringField(payment, 'occurred_at'));
	const amount = field(payment, 'amount');
	const gift = field(amount, 'gift');
	const giftFeeCover = field(amount, 'gift_fee_cover');
	// a coin gift settles at what arrived, and the sponsor restates the four parts in proportion to
	// it, so the parts above are the arrival's and `amountMinor` is their gift and its cover
	// (../donations/settle.ts restates the recorded gift to it). a payment that carries no
	// `arrival` has none to state: a coin gift not yet paid, or a rail that is not crypto.
	const arrival = arrivalOf(field(payment, 'arrival'));
	// a deposit sent again arrives as a payment of its own naming the first. the gift id is unique
	// per site, so it has none of its own: it reads back with no gift, and can never be taken for the
	// first one's (`Settlement.metadata`).
	const repeat = arrival !== 'unreadable' && arrival !== null && arrival.repeatOf !== null;
	// a collection under a repeating gift names the commitment's gift too, but is written by
	// `recurring.charged` (../donations/collect.ts) and never by a settlement: unnamed, so
	// ../donations/settle.ts answers it quietly if it is ever delivered as one.
	const collected = stringField(payment, 'recurring_id') !== null;
	if (
		id === null ||
		(giftId === null && !repeat) ||
		arrival === 'unreadable' ||
		status === null ||
		!isStatus(status) ||
		currency === null ||
		occurredAt === null ||
		!isMinor(gift) ||
		!isMinor(giftFeeCover)
	) {
		return null;
	}
	const reference = stringField(payment, 'reference');
	const refunded = field(payment, 'also_refunded');
	const reversalId = stringField(refunded, 'reversal_id');
	const refundedAt = dateOf(stringField(refunded, 'occurred_at'));
	return {
		providerTxnId: id,
		status,
		method: settledRail(stringField(payment, 'method')),
		amountMinor: gift + giftFeeCover,
		currency: currency.toUpperCase(),
		feeMinor: null,
		metadata:
			repeat || collected || giftId === null
				? {}
				: {
						[DONATION_METADATA_KEY]: giftId,
						[GIFT_MINOR_METADATA_KEY]: String(gift),
						[FEE_COVERED_METADATA_KEY]: giftFeeCover > 0 ? 'true' : 'false'
					},
		...(reference === null ? {} : { reference }),
		occurredAt,
		arrival,
		...(status === 'succeeded' && reversalId !== null && refundedAt !== null
			? { alsoRefunded: { providerReversalId: reversalId, occurredAt: refundedAt } }
			: {})
	};
}

/**
 * a sponsor *Reversal* as ../donations/reverse.ts reads one.
 *
 * the money is `gift + gift_fee_cover`, as `settlementOf` reads a payment's, so a reversal of the
 * contribution and its cover alone moves nothing here. the sponsor states no dispute fee and links no
 * dashboard: it bears the one and answers the other itself.
 */
function reversalOf(body: unknown): ReversalRead | null {
	const providerReversalId = stringField(body, 'id');
	const reversedTxnId = stringField(body, 'payment_id');
	const giftId = stringField(body, 'gift_id');
	const kind = stringField(body, 'kind');
	const currency = stringField(body, 'currency');
	const occurredAt = dateOf(stringField(body, 'occurred_at'));
	const amount = field(body, 'amount');
	const gift = field(amount, 'gift');
	const giftFeeCover = field(amount, 'gift_fee_cover');
	if (providerReversalId === null) return null;
	if (kind === 'nothing_moved') return { kind, providerReversalId };
	if (
		reversedTxnId === null ||
		giftId === null ||
		currency === null ||
		occurredAt === null ||
		!isMinor(gift) ||
		!isMinor(giftFeeCover)
	) {
		return null;
	}
	const facts = {
		reversedTxnId,
		providerReversalId,
		occurredAt,
		reversedMetadata: { [DONATION_METADATA_KEY]: giftId }
	};
	const amountMinor = gift + giftFeeCover;
	if (
		amountMinor === 0 &&
		(kind === 'refund' || kind === 'dispute_opened' || kind === 'dispute_lost')
	) {
		return { kind: 'nothing_moved', providerReversalId };
	}
	const money = { amountMinor, currency: currency.toUpperCase() };
	const dispute = { feeMinor: null, reason: stringField(body, 'reason'), dashboardUrl: null };
	switch (kind) {
		case 'refund':
			return { ...facts, ...money, kind, feeReturnedMinor: null };
		case 'refund_failed':
			return { ...facts, kind };
		case 'dispute_opened':
			return {
				...facts,
				...money,
				...dispute,
				kind,
				respondBy: dateOf(stringField(body, 'respond_by'))
			};
		case 'dispute_won':
			return { ...facts, kind, feeReturnedMinor: null, feeKeptMinor: null };
		case 'dispute_lost':
			return { ...facts, ...money, ...dispute, kind };
		default:
			return null;
	}
}

function isStatus(word: string): word is PaymentStatus {
	return (PAYMENT_STATUSES as readonly string[]).includes(word);
}

/** the sponsor's method in the `payment.method` column's vocabulary; a wallet settles as a card. */
function settledRail(method: string | null): SettledRail | null {
	if (method === 'apple_pay' || method === 'google_pay') return 'card';
	return SETTLED_RAILS.find((rail) => rail === method) ?? null;
}

/** the event types whose `data` is a reversal, read by its id. */
const REVERSAL_TYPES: ReadonlySet<string> = new Set([
	'payment.refunded',
	'payment.refund_failed',
	'payment.disputed',
	'payment.dispute_closed'
]);

function payoutSettledOf(data: unknown): PayoutSettled | null {
	const payoutId = stringField(data, 'payout_id');
	const amount = field(data, 'amount');
	const currency = stringField(data, 'currency');
	const settledAt = stringField(data, 'settled_at');
	const paymentIds = field(data, 'payment_ids') ?? [];
	if (payoutId === null || !isMinor(amount) || currency === null || dateOf(settledAt) === null) {
		return null;
	}
	if (!Array.isArray(paymentIds) || !paymentIds.every((one) => typeof one === 'string'))
		return null;
	return {
		payout_id: payoutId,
		amount,
		currency,
		settled_at: settledAt as string,
		payment_ids: paymentIds
	};
}

function payoutReturnedOf(data: unknown): PayoutReturned | null {
	const returnId = stringField(data, 'return_id');
	const payoutId = stringField(data, 'payout_id');
	const amount = field(data, 'amount');
	const currency = stringField(data, 'currency');
	const returnedAt = stringField(data, 'returned_at');
	if (
		returnId === null ||
		payoutId === null ||
		!isMinor(amount) ||
		currency === null ||
		dateOf(returnedAt) === null
	) {
		return null;
	}
	return {
		return_id: returnId,
		payout_id: payoutId,
		amount,
		currency,
		returned_at: returnedAt as string
	};
}

/**
 * the part of a readiness body this site stores: a whole `revision` and a `sponsor` object, which
 * every body carries, the `contribution` object or null, the `clients` list or null, and the `rails`,
 * `intervals` and `fee_rules` objects or null, and the `coins` list or null. the values are kept as
 * they arrived; ../sponsor/readiness.ts judges the sponsor before it stores one, and every field when
 * it reads them back. a field that is not a list or an object, or that the body leaves out, is
 * stored as none ("not stated"). a site serving on the sponsor with no `clients` serves no form
 * (`renderableConfig` in ../forms/published-config.ts), with no `rails` offers no rail the sponsor
 * settles, with no `intervals` offers one-time gifts only, with no `fee_rules` prices at the rates a
 * deployment prices by without a sponsor, and with no `coins` offers no crypto.
 */
function readinessOf(data: unknown): ReadinessBody | null {
	const revision = field(data, 'revision');
	const sponsor = objectOf(field(data, 'sponsor'));
	const contribution = field(data, 'contribution') ?? null;
	const whole = typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0;
	if (!whole || sponsor === null) return null;
	const clients = field(data, 'clients');
	const coins = field(data, 'coins');
	const body = {
		revision,
		sponsor,
		clients: Array.isArray(clients) ? clients : null,
		rails: objectOf(field(data, 'rails')),
		intervals: objectOf(field(data, 'intervals')),
		feeRules: objectOf(field(data, 'fee_rules')),
		coins: Array.isArray(coins) ? coins : null
	};
	if (contribution === null) return { ...body, contribution: null };
	const stated = objectOf(contribution);
	return stated === null ? null : { ...body, contribution: stated };
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function isMinor(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function notAnEvent(what: string): PaymentFailure {
	return {
		ok: false,
		reason: 'invalid_request',
		detail: `The sponsor’s event carried ${what} in a shape this app cannot read.`
	};
}

/** a coin amount as `CoinAmount` in ./provider.ts spells it, or null where the text is no positive decimal. */
function coinAmountOf(value: unknown): string | null {
	if (typeof value !== 'string' || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)) return null;
	const trimmed = value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
	return trimmed === '0' ? null : trimmed;
}

/**
 * the sponsor's `deposit`, or null where a donor cannot be told to pay it: no address, coin, network
 * or amount, or no `valid_until`, which every form refuses a deposit without (`depositIsUsable` in
 * packages/form/src/fee.ts). `memo` is null or text.
 */
function depositOf(deposit: unknown): DepositInstructions | null {
	const address = stringField(deposit, 'address');
	const coin = stringField(deposit, 'coin');
	const network = stringField(deposit, 'network');
	const coinAmount = coinAmountOf(field(deposit, 'coin_amount'));
	const validUntil = dateOf(stringField(deposit, 'valid_until'));
	const memo = field(deposit, 'memo') ?? null;
	if (address === null || coin === null || network === null || coinAmount === null) return null;
	if (validUntil === null || (memo !== null && typeof memo !== 'string')) return null;
	if (memo !== null && memo.trim() === '') return null;
	const giftCoinAmount = coinAmountOf(field(deposit, 'gift_coin_amount'));
	return {
		address,
		memo,
		coin,
		network,
		coinAmount,
		...(giftCoinAmount === null ? {} : { giftCoinAmount }),
		validUntil
	};
}

/**
 * a *Payment*'s `arrival`: null where the payment states none, and `unreadable` where it states one this
 * app cannot read, which is a payment to read again rather than one to settle as if nothing arrived.
 * `repeat_of` is the first payment's id on a deposit sent again, else null.
 */
function arrivalOf(value: unknown): Arrival | null | 'unreadable' {
	if (value === undefined || value === null) return null;
	const coin = stringField(value, 'coin');
	const coinAmount = coinAmountOf(field(value, 'coin_amount'));
	const valuedBy = field(value, 'valued_by');
	const repeatOf = field(value, 'repeat_of') ?? null;
	if (coin === null || coinAmount === null) return 'unreadable';
	if (valuedBy !== 'arrival_rate' && valuedBy !== 'processor_estimate') return 'unreadable';
	if (repeatOf !== null && (typeof repeatOf !== 'string' || repeatOf === '')) return 'unreadable';
	return { coin, coinAmount, valuedBy, repeatOf };
}

/** `POST /payments`'s body: the request's figures in the sponsor's spelling. */
function paymentBody(
	request: Pick<
		IntentRequest,
		'currency' | 'method' | 'coin' | 'deploymentOrigin' | 'authorizedSessionId'
	>,
	sponsored: SponsoredGift
): Record<string, unknown> {
	const { amount, donor, tribute } = sponsored;
	return {
		gift_id: sponsored.giftId,
		amount: {
			gift: amount.gift,
			gift_fee_cover: amount.giftFeeCover,
			contribution: amount.contribution,
			contribution_fee_cover: amount.contributionFeeCover
		},
		currency: request.currency,
		method: request.method,
		...(request.coin === undefined ? {} : { coin: request.coin }),
		contribution_offered: sponsored.contributionOffered,
		deployment_origin: request.deploymentOrigin,
		...(sponsored.pageOrigin === undefined ? {} : { page_origin: sponsored.pageOrigin }),
		...(sponsored.donorIp === undefined ? {} : { donor_ip: sponsored.donorIp }),
		donor: {
			email: donor.email,
			...(donor.firstName === undefined ? {} : { first_name: donor.firstName }),
			...(donor.lastName === undefined ? {} : { last_name: donor.lastName })
		},
		...(tribute === undefined
			? {}
			: {
					tribute: {
						kind: tribute.kind,
						honoree: tribute.honoree,
						...(tribute.notify === undefined ? {} : { notify: tribute.notify })
					}
				}),
		form: sponsored.form,
		...(sponsored.campaign === undefined ? {} : { campaign: sponsored.campaign }),
		...(sponsored.program === undefined ? {} : { program: sponsored.program }),
		...(request.authorizedSessionId === undefined
			? {}
			: { authorized_session_id: request.authorizedSessionId })
	};
}

/**
 * the sponsor's problem `code` to the port's reason, one row per row of the contract's Errors table.
 * `idempotency_conflict` is a key reused against another body, which is this app's own bug.
 */
const REASON_OF_CODE: Readonly<Record<string, PaymentFailureReason>> = Object.freeze({
	key_invalid: 'not_configured',
	invalid_request: 'invalid_request',
	not_found: 'not_found',
	idempotency_conflict: 'internal_error',
	fee_not_ready: 'fee_not_ready',
	authorization_expired: 'authorization_expired',
	unsupported: 'unsupported',
	coin_not_accepted: 'coin_not_accepted',
	below_minimum: 'below_minimum',
	above_maximum: 'above_maximum',
	rate_limited: 'rate_limited',
	provider_error: 'provider_error'
});

/** a non-2xx answer, by its `code`, and by its status where the code is none this app knows. */
function refusal(answer: Answer): PaymentFailure {
	const code = stringField(answer.body, 'code');
	const title = stringField(answer.body, 'title');
	const detail =
		`The sponsor refused the call with ${answer.status}` +
		`${code === null ? '' : ` \`${code}\``}${title === null ? '' : `: ${title.slice(0, 200)}`}.`;
	const reason =
		(code === null ? undefined : REASON_OF_CODE[code]) ?? reasonOfStatus(answer.status);
	if (reason === 'not_configured') {
		return {
			ok: false,
			reason,
			detail: answer.hasApiKey
				? `${detail} \`SPONSOR_API_KEY\` is not a key the sponsor accepts; ask the sponsor for this site’s key.`
				: `${detail} The sponsor did not accept this site’s connection; ask the sponsor to check it.`
		};
	}
	const minimum = field(answer.body, 'minimum_minor');
	if (reason === 'below_minimum' && Number.isSafeInteger(minimum) && (minimum as number) > 0) {
		return { ok: false, reason, detail, minimumMinor: minimum as number };
	}
	return { ok: false, reason, detail };
}

function reasonOfStatus(status: number): PaymentFailureReason {
	if (status === 401 || status === 403) return 'not_configured';
	if (status === 404) return 'not_found';
	if (status === 429) return 'rate_limited';
	if (status >= 400 && status < 500) return 'invalid_request';
	return 'provider_error';
}

function unreachable(error: unknown): PaymentFailure {
	return {
		ok: false,
		reason: 'unreachable',
		detail:
			'No answer came back from the sponsor, so whether this call took effect is unknown. The ' +
			`identical call made again is what settles it. The transport said: ${messageOf(error)}`
	};
}

function unreadable(what: string): PaymentFailure {
	return {
		ok: false,
		reason: 'provider_error',
		detail: `The sponsor answered with ${what} in a shape this app cannot read.`
	};
}

function unsupported(detail: string): PaymentFailure {
	return { ok: false, reason: 'unsupported', detail };
}

/** a thrown value, described without becoming a second throw site (`messageOf` in ./paypal.ts). */
function messageOf(error: unknown): string {
	try {
		const said = error instanceof Error ? error.message : String(error);
		return said.replace(/\s+/g, ' ').trim().slice(0, 200);
	} catch {
		return 'an error that could not be described';
	}
}

function field(value: unknown, key: string): unknown {
	return typeof value === 'object' && value !== null
		? (value as Record<string, unknown>)[key]
		: undefined;
}

function stringField(value: unknown, key: string): string | null {
	const found = field(value, key);
	return typeof found === 'string' && found !== '' ? found : null;
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

function dateOf(text: string | null): Date | null {
	if (text === null) return null;
	const at = new Date(text);
	return Number.isNaN(at.getTime()) ? null : at;
}
