// the deployment's own write, and the sentences a refused one puts on a card.
//
// `POST /api/v1/forms/:id/donations` is the one call a press spends, and the element spends it
// through ./runtime.ts. the words below are what a donor reads when their gift did not start.
//
// the config read is not here: `GET /api/v1/forms/:id/config` is ./runtime.ts's. the read of a gift
// paid to an address is here, made from the donor's browser while the address screen stands.
//
// this module imports no element, no payment SDK and no DOM global — `fetch`, `Response` and the
// helpers below are the whole of it.

import type { CheckoutPorts, PledgePorts } from '../ports';
import {
	APPROVAL_STATES,
	type ApprovalState,
	type ApprovalStatus,
	type DonationStatus,
	type EmployerAnswer,
	type EmployerRequest,
	type EstimateAnswer,
	type PledgeToldAnswer,
	type Quote,
	type QuoteRequest,
	type StockPledgeRequest,
	type TickerMatch
} from '../v1';
import { LOADER_PATH } from './loader';

/** the write one press makes. `v1` is permanent, so this path is too. */
export function quoteUrl(origin: string, formId: string): string {
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/donations`;
}

/**
 * a stop a card can render.
 *
 * `message` is the sentence and `fix` names what to change. both are read by `describe` in
 * ../element.ts and by `toFailure` in ../checkout.machine.ts, which duck-type exactly this shape —
 * a rejection carrying neither becomes "This donation form could not be loaded." and strands
 * whoever is looking at it.
 */
export class EmbedFailure extends Error {
	readonly fix: string;
	/**
	 * the `error` an api refusal carried (`API_ERROR_CODES` in ../v1.ts), where it carried one.
	 *
	 * read by `errorCode` in ../checkout.machine.ts for the refusal whose screen the words cannot
	 * pick, and by nothing else.
	 */
	readonly code?: string;
	/**
	 * the request left and no answer came back, so the endpoint may have acted on it.
	 *
	 * read by `wentUnanswered` in ../checkout.machine.ts, which keeps a fund's approval for a resend
	 * where this is set, since the grant may already exist.
	 */
	readonly unanswered?: true;
	/** the least gift the coin takes, where a `below_minimum` refusal named it (`ApiError` in ../v1.ts). */
	readonly minAmountMinor?: number;
	/** the box a pledge's refusal named (`ApiError.field` in ../v1.ts), read by `errorField` in ../checkout.machine.ts. */
	readonly field?: string;

	constructor(
		message: string,
		fix: string,
		code?: string,
		unanswered?: true,
		minAmountMinor?: number,
		field?: string
	) {
		super(message);
		this.name = 'EmbedFailure';
		this.fix = fix;
		if (code !== undefined) this.code = code;
		if (unanswered !== undefined) this.unanswered = unanswered;
		if (minAmountMinor !== undefined) this.minAmountMinor = minAmountMinor;
		if (field !== undefined) this.field = field;
	}
}

/**
 * how much of an api's own sentence is carried onto the card.
 *
 * the api is this deployment and its words are trusted to be words — ../views.ts builds every one
 * of these with `createTextNode`, so there is no markup path — but a misconfigured deployment can
 * still answer with a body of arbitrary length, and the card has a donor in front of it.
 */
const MAX_API_SENTENCE = 400;

export function clamp(sentence: string): string {
	return sentence.length <= MAX_API_SENTENCE
		? sentence
		: `${sentence.slice(0, MAX_API_SENTENCE - 1)}…`;
}

/** the `error` code an api error carries, where it carries one. */
function apiCode(body: unknown): string | undefined {
	if (typeof body !== 'object' || body === null) return undefined;
	const { error } = body as { error?: unknown };
	return typeof error === 'string' && error.length > 0 ? error : undefined;
}

/** the floor a `below_minimum` refusal named, where it is a whole count of minor units. */
function apiMinAmountMinor(body: unknown): number | undefined {
	if (typeof body !== 'object' || body === null) return undefined;
	const { minAmountMinor } = body as { minAmountMinor?: unknown };
	return Number.isSafeInteger(minAmountMinor) && (minAmountMinor as number) >= 0
		? (minAmountMinor as number)
		: undefined;
}

/** the box a pledge's refusal names, where it names one. */
function apiField(body: unknown): string | undefined {
	if (typeof body !== 'object' || body === null) return undefined;
	const { field } = body as { field?: unknown };
	return typeof field === 'string' && field.length > 0 ? field : undefined;
}

/** the sentence and the fix an api error carries, where it carries them. */
export function apiWords(body: unknown): { message: string; fix?: string } | null {
	if (typeof body !== 'object' || body === null) return null;
	const named = body as { message?: unknown; fix?: unknown };
	if (typeof named.message !== 'string' || named.message.length === 0) return null;
	return typeof named.fix === 'string' && named.fix.length > 0
		? { message: clamp(named.message), fix: clamp(named.fix) }
		: { message: clamp(named.message) };
}

/**
 * a body that parsed, distinguished from one that did not.
 *
 * `null` is a valid json document, so a bare `unknown` cannot tell "the deployment answered null"
 * from "the deployment answered html" — and those two want different sentences on the card.
 */
export type Parsed = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

export async function readJson(response: Response): Promise<Parsed> {
	try {
		return { ok: true, value: await response.json() };
	} catch {
		return { ok: false };
	}
}

/**
 * what a donor is told when a press did not become a quote.
 *
 * it states that nothing was charged, and that is the sentence rather than a tidier one because
 * this port runs before anything is confirmed: every failure here is an attempt that never reached
 * a card, and a donor who is not told so will reasonably assume it did and try again somewhere else.
 */
const UNCHARGED = 'This donation could not be started, and nothing was charged.';

/**
 * the port one press spends: `POST /api/v1/forms/:id/donations`.
 *
 * it returns the parsed body and nothing more, exactly as `createLoadConfig` in ./runtime.ts
 * does. what is required of a quote is checked by `quoteIsUsable` in ../fee.ts before any screen
 * states a number from it, because this response is untrusted JSON reaching code that runs on a
 * stranger's page — and a second, weaker check here would be a second place for the two to
 * disagree.
 *
 * not aborted by a signal, unlike the config read. this call mints a payment intent at the
 * processor, so a caller that walked away from the answer would leave one behind with nothing
 * holding the token it returned; the machine owns the timeout for it instead
 * (`CheckoutPorts.quote` in ../ports.ts).
 *
 * `credentials: 'omit'` for the reason the read has it: this surface is unauthenticated by design,
 * so sending a cookie would be sending a credential to an endpoint with nothing to do with one.
 *
 * a pledge's save is the same write with a pledge's body, so this one function is both the `quote`
 * port and `save` on `PledgePorts` (../ports.ts).
 */
export function createQuote(
	origin: string | null
): (request: QuoteRequest | StockPledgeRequest) => Promise<Quote> {
	return async (request) => {
		if (origin === null) {
			throw new EmbedFailure(
				UNCHARGED,
				`The embedded runtime could not tell which deployment it was served from, so it has nowhere to send this gift. Load it through ${LOADER_PATH} on the deployment that hosts the form.`
			);
		}
		const url = quoteUrl(origin, request.formId);

		let response: Response;
		try {
			response = await fetch(url, {
				method: 'POST',
				credentials: 'omit',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(request)
			});
		} catch {
			throw new EmbedFailure(
				UNCHARGED,
				`POST ${url} could not be reached from this page. The form is embedded on another origin, so check that this deployment serves that route and answers this page's origin with an Access-Control-Allow-Origin header — a request refused by the browser reports no status here.`,
				undefined,
				true
			);
		}

		if (!response.ok) {
			const parsed = await readJson(response);
			const words = parsed.ok ? apiWords(parsed.value) : null;
			throw new EmbedFailure(
				words?.message ?? UNCHARGED,
				words?.fix ?? `POST ${url} answered ${response.status}.`,
				parsed.ok ? apiCode(parsed.value) : undefined,
				undefined,
				parsed.ok ? apiMinAmountMinor(parsed.value) : undefined,
				parsed.ok ? apiField(parsed.value) : undefined
			);
		}

		const parsed = await readJson(response);
		if (!parsed.ok) {
			throw new EmbedFailure(
				UNCHARGED,
				`POST ${url} answered ${response.status} with a body that is not JSON.`
			);
		}
		return parsed.value as Quote;
	};
}

/** where a pledge's donor says they have asked for the transfer. `v1` is permanent, so this path is too. */
export function toldUrl(origin: string, formId: string, pledgeId: string): string {
	return `${statusUrl(origin, formId, pledgeId)}/told`;
}

/**
 * the port a pending pledge's primary presses: `POST /api/v1/forms/:id/donations/:pledgeId/told`.
 *
 * no body, and none is worded: the flow answers a failure with one of two notices of its own on the
 * pending screen (`pendingNotice` in ../views.ts), so a sentence here would be one no donor is shown.
 * a refusal still carries the endpoint's code, as `createQuote`'s does: `pledge_not_found` is what
 * makes the next press save the pledge again before it tells (`pledgeIsLost` in ../checkout.machine.ts).
 * `credentials: 'omit'` for `createQuote`'s reason.
 */
export function createPledgeTold(origin: string | null): PledgePorts['told'] {
	return async ({ formId, pledgeId }) => {
		if (origin === null) {
			throw new Error('the embedded runtime could not tell which deployment it was served from');
		}
		const url = toldUrl(origin, formId, pledgeId);
		const response = await fetch(url, {
			method: 'POST',
			credentials: 'omit',
			headers: { accept: 'application/json' }
		});
		if (!response.ok) {
			const refused = await readJson(response);
			const answered = `POST ${url} answered ${response.status}.`;
			throw new EmbedFailure(answered, answered, refused.ok ? apiCode(refused.value) : undefined);
		}
		const parsed = await readJson(response);
		const answer = parsed.ok ? (parsed.value as Partial<PledgeToldAnswer> | null) : null;
		if (answer?.ok !== true)
			throw new Error(`POST ${url} answered a body that is not { "ok": true }`);
	};
}

/** where a gift paid to an address stands. `v1` is permanent, so this path is too. */
export function statusUrl(origin: string, formId: string, donationId: string): string {
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/donations/${encodeURIComponent(donationId)}`;
}

/**
 * the port the address screen reads on a timer: `GET /api/v1/forms/:id/donations/:donationId`.
 *
 * every way it can fail is a rejection and none of them is worded, because none reaches a donor:
 * the flow answers a rejection by reading again (`awaitingDeposit` in ../checkout.machine.ts), and a
 * sentence here would be a refusal nobody is shown. the body is handed back unread for `createQuote`'s
 * reason — the machine is what decides whether it names a state.
 *
 * `credentials: 'omit'` for `createQuote`'s reason.
 */
export function createStatusRead(origin: string | null): CheckoutPorts['status'] {
	return async ({ formId, paymentToken }) => {
		if (origin === null) {
			throw new Error('the embedded runtime could not tell which deployment it was served from');
		}
		const url = statusUrl(origin, formId, paymentToken);
		const response = await fetch(url, {
			credentials: 'omit',
			headers: { accept: 'application/json' }
		});
		if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
		const parsed = await readJson(response);
		if (!parsed.ok) throw new Error(`GET ${url} answered a body that is not JSON`);
		return parsed.value as DonationStatus;
	};
}

/** where a closed PayPal window is read back. `v1` is permanent, so this path is too. */
export function approvalUrl(origin: string, formId: string, paymentToken: string): string {
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/approvals/${encodeURIComponent(paymentToken)}`;
}

/**
 * how long one approval read may take, which is time a donor who closed PayPal's window spends in
 * front of a spinner, and a subscription may be read more than once (`SUBSCRIPTION_READS` in
 * ./paypal.ts). the machine puts no deadline of its own on a confirmation (`CheckoutPorts.confirm` in
 * ../ports.ts).
 */
const APPROVAL_DEADLINE_MS = 15_000;

/**
 * whether the donor approved a gift in PayPal's window:
 * `GET /api/v1/forms/:id/approvals/:paymentToken`.
 *
 * every way it can fail is a rejection, a state outside `APPROVAL_STATES` included, because the
 * form offers another payment on `unapproved` and `declined` and on nothing else
 * (`outcomeOfClosing` in ./paypal.ts). `credentials: 'omit'` for `createQuote`'s reason.
 */
export function createApprovalRead(
	origin: string | null
): (input: { readonly formId: string; readonly paymentToken: string }) => Promise<ApprovalState> {
	return async ({ formId, paymentToken }) => {
		if (origin === null) {
			throw new Error('the embedded runtime could not tell which deployment it was served from');
		}
		const url = approvalUrl(origin, formId, paymentToken);
		const response = await fetch(url, {
			credentials: 'omit',
			headers: { accept: 'application/json' },
			signal: AbortSignal.timeout(APPROVAL_DEADLINE_MS)
		});
		if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
		const parsed = await readJson(response);
		const answer = parsed.ok ? (parsed.value as Partial<ApprovalStatus> | null) : null;
		const state = APPROVAL_STATES.find((known) => known === answer?.state);
		if (state === undefined) throw new Error(`GET ${url} answered a body that names no state`);
		return state;
	};
}

/** where a coin amount is priced. `v1` is permanent, so this path is too. */
export function estimateUrl(origin: string, formId: string, coin: string, amount: string): string {
	const query = new URLSearchParams({ coin, amount });
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/estimate?${query}`;
}

/**
 * the port the first step prices a coin amount through: `GET /api/v1/forms/:id/estimate`.
 *
 * the estimate when the answer carries a whole count of minor units, `null` when it carries `null` or
 * anything else; a refusal or an unreachable deployment rejects, and the flow states no estimate for
 * either (`readEstimate` in ../checkout.machine.ts). aborted by the flow's signal when a newer amount
 * replaces this one. `credentials: 'omit'` for `createQuote`'s reason.
 */
export function createEstimateRead(origin: string | null): NonNullable<CheckoutPorts['estimate']> {
	return async ({ formId, coin, amount }, signal) => {
		if (origin === null) {
			throw new Error('the embedded runtime could not tell which deployment it was served from');
		}
		const url = estimateUrl(origin, formId, coin, amount);
		const response = await fetch(url, {
			credentials: 'omit',
			headers: { accept: 'application/json' },
			signal
		});
		if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
		const parsed = await readJson(response);
		const answer = parsed.ok ? (parsed.value as Partial<EstimateAnswer> | null) : null;
		const minor = answer?.estimateMinor;
		return Number.isSafeInteger(minor) ? (minor as number) : null;
	};
}

/** where the Stocks group searches tickers. `v1` is permanent, so this path is too. */
export function tickersUrl(origin: string, formId: string, query: string): string {
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/tickers?${new URLSearchParams({ q: query })}`;
}

/**
 * the search the unit panel's Stocks group makes: `GET /api/v1/forms/:id/tickers?q=`, for
 * `TickerSearchPorts.search` in ../ticker-search.ts.
 *
 * the rows that are `{ symbol, name, priceMinor }`, in the deployment's order (`tickerMatchOf`); an
 * answer that is no list, a refusal and an unreachable deployment all reject, which the group states
 * as the search failing.
 * `credentials: 'omit'` for `createQuote`'s reason.
 */
export function createTickerRead(
	origin: string | null,
	formId: string
): (query: string, signal: AbortSignal) => Promise<TickerMatch[]> {
	return async (query, signal) => {
		if (origin === null) {
			throw new Error('the embedded runtime could not tell which deployment it was served from');
		}
		const url = tickersUrl(origin, formId, query);
		const response = await fetch(url, {
			credentials: 'omit',
			headers: { accept: 'application/json' },
			signal
		});
		if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
		const parsed = await readJson(response);
		if (!parsed.ok || !Array.isArray(parsed.value)) {
			throw new Error(`GET ${url} answered a body that is not a list`);
		}
		return parsed.value.flatMap((row) => {
			const match = tickerMatchOf(row);
			return match === null ? [] : [match];
		});
	};
}

/** a row as a ticker, its price `null` where it is no whole count of cents above zero. */
function tickerMatchOf(row: unknown): TickerMatch | null {
	if (typeof row !== 'object' || row === null) return null;
	const { symbol, name, priceMinor } = row as {
		symbol?: unknown;
		name?: unknown;
		priceMinor?: unknown;
	};
	if (typeof symbol !== 'string' || symbol === '') return null;
	if (typeof name !== 'string' && name !== null) return null;
	const price =
		typeof priceMinor === 'number' && Number.isSafeInteger(priceMinor) && priceMinor > 0
			? priceMinor
			: null;
	return { symbol, name, priceMinor: price };
}

/** where the thank-you names a gift's employer. `v1` is permanent, so this path is too. */
export function employerUrl(origin: string, formId: string, giftToken: string): string {
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/gifts/${encodeURIComponent(giftToken)}/employer`;
}

/**
 * the port the thank-you's employer ask sends: `POST /api/v1/forms/:id/gifts/:token/employer`.
 *
 * every way it fails is a rejection and none is worded, because the flow answers each with the same
 * sentence over the open ask (`sending` in ../checkout.machine.ts). a rejection names the address and
 * the status and never the employer, which is free text the donor typed for the deployment alone.
 *
 * aborted by the flow's signal, unlike the quote: this write spends nothing, so the request ends once
 * the flow stops waiting for it. the abort stops this side reading the answer and promises nothing
 * about the deployment, which may finish a write it has already taken and save and mail regardless.
 *
 * `credentials: 'omit'` for `createQuote`'s reason.
 */
export function createEmployerWrite(origin: string | null): NonNullable<CheckoutPorts['employer']> {
	return async ({ formId, giftToken, employer }, signal) => {
		if (origin === null) {
			throw new Error('the embedded runtime could not tell which deployment it was served from');
		}
		const url = employerUrl(origin, formId, giftToken);
		const body: EmployerRequest = { employer };
		const response = await fetch(url, {
			method: 'POST',
			credentials: 'omit',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(body),
			signal
		});
		if (!response.ok) throw new Error(`POST ${url} answered ${response.status}`);
		const parsed = await readJson(response);
		const answer = parsed.ok ? (parsed.value as Partial<EmployerAnswer> | null) : null;
		if (answer?.ok !== true)
			throw new Error(`POST ${url} answered a body that is not { "ok": true }`);
	};
}
