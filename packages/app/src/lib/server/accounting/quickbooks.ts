import { PICKER_LABELS } from '../../accounting/picker-labels';
import { majorText } from '../../forms/amounts';
import {
	failed,
	isHoldingRole,
	type AccountingFailure,
	type AccountingProvider,
	type AccountRole,
	type AccountingResult,
	type CompanyIdentity,
	type ConnectionSnapshot,
	type ConnectionStore,
	type CorrectionRecord,
	type Donor,
	type GiftRecord,
	type LedgerAccount,
	type RefusalWords,
	type RemoteRecord,
	type ReversalRecord,
	type SendAttempt,
	type TokenPair,
	type TokenSave
} from './provider';

// the QuickBooks Online adapter: this deployment's books, posted into one company's.
//
// every call is `fetch` against Intuit's REST API with a bearer token. no Intuit package is
// installed and none may be — ./sole-importer.spec.ts keeps `intuit-oauth` and `node-quickbooks`
// out of the tree and this module is the one exemption, the same arrangement
// ../payments/nowpayments.ts stands in for NOWPayments.
//
// the wire this module speaks is its whole contract with Intuit, read from the Accounting API
// reference and the OAuth endpoints Intuit's own discovery document publishes
// (https://developer.api.intuit.com/.well-known/openid_configuration). nothing here has been run
// against a live company; the sandbox is a separate host and a separate company, chosen by which
// base url a deployment is built with.
//
// ---------------------------------------------------------------------------
// which record a gift becomes: a JournalEntry, and never a Deposit or a sales receipt.
//
// a gift, a correction and a reversal are each a **JournalEntry**. the gift's money is not in the
// bank when it is sent — it sits with the processor until a payout this app never hears about — so
// its asset side is the holding account the operator picked for that processor (`HOLDING_ROLES` in
// ./provider.ts), an Other Current Asset. a Deposit cannot carry that: its `DepositToAccountRef` is
// the bank account the money was paid into, and a gift deposited there is a deposit the bank feed
// never shows. a sales receipt's lines name an Item rather than an account, and an item carries its
// own income account, so the income and fee picks would decide nothing and the fee would have no
// line at all. a journal entry's lines each name an account and may name the donor as the line's
// customer, which is the whole of what a gift needs: the gift at face value credited to income, the
// processor's cut debited to fees, and the difference debited to the holding. that is the movement
// ../donations/entries.ts posts here, the fee's sibling folded in.
//
// a refund or a dispute is a journal entry of its own, dated the day the money left, taking the
// gift's lines back out against its donor — never a void of the gift's entry, which would
// take the gift out of the period it was given in. what puts one back is the same entry mirrored.
//
// ---------------------------------------------------------------------------
// what is not built, because nothing sends it.
//
// no webhook listener and no change-data-capture read: this deployment writes its books into a
// company and reads nothing back out of one, so there is no edit made in QuickBooks for anything
// here to hear about. no update and no void arm either — `quickbooks_sync.remote_id` marks a row
// finished and it is never sent again (../db/schema.ts), so a record already in the company's books
// is a bookkeeper's to change. no batch endpoint: the delivery sends one queued entry at a time.
// each of those is an arm to add the day something asks for it, not a branch to leave unexercised.

// the production host is stated where the console reads it too, and re-exported here because this
// is the module everything in this app asks for it by.
export { QUICKBOOKS_PRODUCTION_URL } from '@better-giving/operator/console/quickbooks';

/**
 * the sandbox Accounting API, whose companies and tokens are not the production ones.
 *
 * a realm, an account and a token exist in one host or the other.
 */
export const QUICKBOOKS_SANDBOX_URL = 'https://sandbox-quickbooks.api.intuit.com';

/**
 * where a browser is sent to authorise, and where the two token calls go.
 *
 * one pair for both hosts, deliberately: Intuit's OAuth service is not split by environment the way
 * the Accounting API is — which host a token can be spent against is decided by the app's keys,
 * not by the endpoint it came from.
 */
export const INTUIT_AUTHORIZE_URL = 'https://appcenter.intuit.com/connect/oauth2';
export const INTUIT_TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
export const INTUIT_REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';

/**
 * the scope an accounting connection asks for, and the only one this app asks for.
 *
 * `openid` and its siblings would make this a sign-in, which is a different grant held by a
 * different seat — a QuickBooks company is an integration this organisation connects, never an
 * identity anybody signs in with.
 */
export const INTUIT_ACCOUNTING_SCOPE = 'com.intuit.quickbooks.accounting';

/**
 * the minor version every call names.
 *
 * Intuit serves a request that names none, or names a retired one, as the floor — where a field
 * added since simply does not come back, with nothing in the answer saying so. 75 is the newest
 * published (https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api/minor-versions),
 * and it is pinned rather than left off for exactly that reason.
 */
export const QUICKBOOKS_MINOR_VERSION = '75';

/** how long a call is given before it is treated as an answer that never came. */
const TIMEOUT_MS = 20_000;

/**
 * how far ahead of its stated expiry an access token is refreshed.
 *
 * the token is spent on a call that takes time to make, so a token that lapses in the next few
 * seconds is a call that arrives refused. refreshing early costs one token; not refreshing costs a
 * queued entry an attempt.
 */
const EXPIRY_SKEW_MS = 60_000;

/**
 * how many entities one page of a query asks for.
 *
 * Intuit returns at most 1000 whatever is asked for, and 100 where nothing is — so a read without
 * this is quietly the first hundred rows, which is a duplicate posted the day a company takes more
 * than that many of anything in one day.
 */
const QUERY_PAGE = 1000;

/**
 * the mark every record this app creates carries in its `PrivateNote`.
 *
 * it is how a post whose answer never arrived is found rather than made twice, and it is a prefix
 * rather than the whole note so the entry's own memo can sit under it where a bookkeeper reads it.
 */
const KEY_PREFIX = 'better-giving';

/**
 * what Intuit calls a display name another name-list record already holds.
 *
 * the one fault this adapter recovers from rather than reports, because the name being taken says
 * nothing about the gift.
 */
const DUPLICATE_NAME_FAULT = '6240';

/**
 * what Intuit calls a company whose trial or subscription ended, was cancelled, or hit a billing
 * problem: a `ValidationFault`, "Invalid Company Status", sent as a fault body with a 400, that
 * refuses every write to the books alike. the code is the fixture in
 * https://github.com/intuit/QuickBooks-V3-Java-SDK/blob/develop/ipp-v3-java-devkit/src/test/java/com/intuit/ipp/serialization/JSONSerializerTest.java,
 * and the 400 is
 * https://github.com/intuit/QuickBooks-V3-DotNET-SDK/blob/master/IPPDotNetDevKitCSV3/Code/Intuit.Ipp.Core/RestCalls/FaultHandler.cs.
 */
const COMPANY_STATUS_FAULT = '6190';

/**
 * the faults a record dated on or before the company's closing date is refused with: closed
 * outright, and closed behind a password.
 */
const CLOSED_PERIOD_FAULTS = ['6200', '6210'];

/** what an operator is told of a refusal several calls answer with. */
const TURNED_DOWN = 'QuickBooks turned this connection down.';
const ITS_SIDE = 'QuickBooks had a problem on its side.';
const THROTTLED = 'QuickBooks is limiting how fast entries can be sent.';
const ASK_SUPPORT = 'Ask QuickBooks support about this error.';

/** how much of a sentence Intuit wrote is kept. */
const PROVIDER_QUOTE_MAX = 200;

/** what the adapter needs before any company is named. */
export type QuickbooksCredentials = {
	/** the app's client id, from Intuit's developer portal. server-only. */
	readonly clientId: string;
	/** the app's client secret. server-only, sent only to Intuit's token endpoints, never logged. */
	readonly clientSecret: string;
	/** {@link QUICKBOOKS_PRODUCTION_URL} or {@link QUICKBOOKS_SANDBOX_URL}. */
	readonly apiBaseUrl: string;
};

/**
 * where a browser is sent to connect a company.
 *
 * reached through `authorizeUrl` on the port rather than called directly: ./sole-importer.spec.ts
 * refuses an Intuit address anywhere else, and the scope and the response type are this module's
 * facts rather than a route's.
 *
 * `state` is the caller's to mint and to check on the way back: the callback verifies it before it
 * exchanges anything, and the company id it reads off the redirect is what the connection is
 * written with.
 */
function consentUrl(input: {
	readonly clientId: string;
	readonly redirectUri: string;
	readonly state: string;
}): string {
	const query = new URLSearchParams({
		client_id: input.clientId,
		response_type: 'code',
		scope: INTUIT_ACCOUNTING_SCOPE,
		redirect_uri: input.redirectUri,
		state: input.state
	});
	return `${INTUIT_AUTHORIZE_URL}?${query}`;
}

/**
 * an answer Intuit gave, read as far as its status and its JSON, with the values the request that
 * drew it sent — which are what its refusal is redacted of (see {@link sentValues}).
 */
type Answer = { readonly status: number; readonly body: unknown; readonly sent: readonly string[] };

/**
 * what currencies a company will take, off its own preferences.
 *
 * `homeCurrency` is what Intuit reads a transaction naming no currency as being in
 * (https://developer.intuit.com/app/developer/qbo/docs/learn/learn-quickbooks-online-basics), and
 * `multicurrency` is the switch only a person can throw, inside QuickBooks — the API cannot, because
 * turning it on cannot be undone.
 */
type CurrencyPosture = {
	readonly homeCurrency: string | null;
	readonly multicurrency: boolean;
};

/** a request body, in the one of Intuit's two content types the call takes. */
type Payload = { readonly json: unknown } | { readonly text: string };

function contentTypeOf(body: Payload): string {
	return 'text' in body ? 'application/text' : 'application/json';
}

function bodyTextOf(body: Payload): string {
	return 'text' in body ? body.text : JSON.stringify(body.json);
}

/** the JSON keys whose string values are this app's own structure rather than anything typed. */
const STRUCTURAL_KEYS: ReadonlySet<string> = new Set([
	'value',
	'TxnDate',
	'DetailType',
	'PostingType',
	'Type'
]);

/**
 * the values a request sent that a refusal may not repeat, longest first.
 *
 * Intuit's `Message` can quote what it was sent, and a donor's name and email ride in the customer
 * create, the journal lines and the query statements alike. every string the body carries is one,
 * bar the structural ones — ids, dates and Intuit's own enums — so a field added to a payload is
 * redacted until it is named here; a statement gives its quoted literals, unescaped as
 * {@link escaped} wrote them, and a multi-line note gives each line, since a memo is quoted alone.
 * `donorValues` join them whole, for a body that carries the donor only inside a longer string.
 */
function sentValues(body: Payload | undefined, donorValues: readonly string[]): string[] {
	const found: string[] = [...donorValues];
	if (body !== undefined && 'text' in body) {
		for (const [, literal = ''] of body.text.matchAll(/'((?:\\.|[^'\\])*)'/g)) {
			found.push(literal.replaceAll(/\\(.)/g, '$1'));
		}
	} else if (body !== undefined) {
		const walk = (node: unknown, key: string | null): void => {
			if (typeof node === 'string') {
				if (key === null || !STRUCTURAL_KEYS.has(key)) found.push(node, ...node.split('\n'));
			} else if (Array.isArray(node)) {
				for (const item of node) walk(item, key);
			} else if (node !== null && typeof node === 'object') {
				for (const [inner, value] of Object.entries(node)) walk(value, inner);
			}
		};
		walk(body.json, null);
	}
	return [...new Set(found.filter((value) => value.trim() !== ''))].sort(
		(a, b) => b.length - a.length
	);
}

export function createQuickbooksProvider(
	credentials: QuickbooksCredentials,
	store: ConnectionStore
): AccountingProvider {
	const basic = `Basic ${btoa(`${credentials.clientId}:${credentials.clientSecret}`)}`;

	/**
	 * one call to Intuit's token endpoint — the exchange and the refresh are the same request with
	 * a different grant, so they are one function rather than two that can drift.
	 *
	 * form-encoded with the app's keys in the `Authorization` header, which is what Intuit's own
	 * client sends (intuit/oauth-jsclient, `_tokenRequestHeaders`).
	 */
	async function tokenGrant(form: Record<string, string>): Promise<AccountingResult<TokenPair>> {
		let response: Response;
		try {
			response = await fetch(INTUIT_TOKEN_URL, {
				method: 'POST',
				headers: {
					authorization: basic,
					'content-type': 'application/x-www-form-urlencoded',
					accept: 'application/json'
				},
				body: new URLSearchParams(form).toString(),
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
		} catch (error) {
			return unreachable(error);
		}

		const body = await readJson(response);
		if (response.ok) return tokenPairOf(body);
		if (response.status === 429) {
			return refused(failed('rate_limited', THROTTLED), response, body);
		}
		if (response.status >= 500) {
			return refused(failed('provider_error', ITS_SIDE), response, body);
		}
		// a 4xx here is the credential itself: a code already spent, a refresh token retired or
		// rotated past, or keys the app no longer holds. none of them is answered differently by
		// asking again, and an attempt spent on one is an attempt not spent on the next gift.
		return refused(
			failed('reconnect_needed', TURNED_DOWN, { message: quoted(body) }),
			response,
			body
		);
	}

	/**
	 * the refresh this provider makes, at most once, whatever asks for it.
	 *
	 * the latch bounds one request and no more than that: a provider is built per request
	 * (CLAUDE.md -> Runtime), so it keeps a request whose gift and whose console read both want a
	 * token from paying Intuit for two — and it says nothing at all about the run in the next
	 * invocation. what makes two callers renewing at once safe is {@link persist}'s compare-and-set.
	 *
	 * a failed refresh is latched too: every arm behind it gets the same refusal rather than
	 * presenting a dead token again.
	 */
	let refreshing: Promise<AccountingResult<TokenPair>> | null = null;
	function refresh(refreshToken: string): Promise<AccountingResult<TokenPair>> {
		refreshing ??= tokenGrant({
			grant_type: 'refresh_token',
			refresh_token: refreshToken
		}).then(async (issued) => (issued.ok ? persist(refreshToken, issued.value) : issued));
		return refreshing;
	}

	/**
	 * the pair Intuit just issued, stored — or the pair whoever renewed first stored.
	 *
	 * written before the token is spent, and by the only writer this adapter has: a pair obtained
	 * and dropped is the connection lost once the old one stops renewing. the write is against
	 * `presented`, so the caller that lost the race writes nothing and reads the winner's
	 * credential instead of overwriting it. its own pair is still live, since Intuit renews a
	 * rotated-away token for 24 hours, but the row keeps one credential and the winner's landed
	 * first.
	 *
	 * a write that could not be made at all leaves the connection standing: Intuit keeps
	 * `presented` renewable for 24 hours after issuing a new pair
	 * (https://developer.intuit.com/app/developer/qbo/docs/develop/sdks-and-samples-collections/nodejs/oauth-nodejs-client),
	 * so the next run renews with the stored token and stores what that issues. it is a refusal
	 * rather than a throw because every caller of this port reads `ok` — a console read promises a
	 * 200 whatever the books answer, and the delivery reads the reason to decide what stops
	 * (./deliver.ts).
	 */
	async function persist(
		presented: string,
		issued: TokenPair
	): Promise<AccountingResult<TokenPair>> {
		let save: TokenSave;
		try {
			save = await store.saveTokens(presented, issued);
		} catch (error) {
			console.error('a renewed QuickBooks credential could not be stored:', faultName(error));
			return failed('credential_unsaved', 'The QuickBooks sign-in couldn’t be renewed.');
		}
		if (save === 'stored') return { ok: true, value: issued };

		const stored = await store.read();
		if (stored === null) {
			return failed('not_connected', 'No QuickBooks company is connected.');
		}
		return { ok: true, value: stored };
	}

	/** the connection to spend, with an access token that has not lapsed. */
	async function authorized(): Promise<
		AccountingResult<{ connection: ConnectionSnapshot; accessToken: string }>
	> {
		const connection = await store.read();
		if (connection === null) {
			return failed('not_connected', 'No QuickBooks company is connected.');
		}
		if (connection.accessTokenExpiresAt.getTime() - EXPIRY_SKEW_MS > Date.now()) {
			return { ok: true, value: { connection, accessToken: connection.accessToken } };
		}
		const issued = await refresh(connection.refreshToken);
		if (!issued.ok) return issued;
		return { ok: true, value: { connection, accessToken: issued.value.accessToken } };
	}

	/**
	 * one Accounting API call, answered with Intuit's status and body, or with a refusal.
	 *
	 * always a POST: the two creates are posts by nature and the query endpoint is one by choice,
	 * so that no donor is named in a url (see {@link ask}).
	 *
	 * `donorValues` are what the caller knows of the donor beyond what the body spells whole — a
	 * journal line carries the name inside a sentence — and are struck from a refusal with the rest.
	 *
	 * every refusal is logged here, one the caller recovers from included: a token renewed after a
	 * 401 ({@link answerFor}), a name already taken ({@link customerNamed}).
	 */
	async function send(
		accessToken: string,
		path: string,
		params: Record<string, string>,
		body?: Payload,
		donorValues: readonly string[] = []
	): Promise<Answer | AccountingFailure> {
		const query = new URLSearchParams({ ...params, minorversion: QUICKBOOKS_MINOR_VERSION });
		let response: Response;
		try {
			response = await fetch(`${credentials.apiBaseUrl}${path}?${query}`, {
				method: 'POST',
				headers: {
					authorization: `Bearer ${accessToken}`,
					accept: 'application/json',
					...(body === undefined ? {} : { 'content-type': contentTypeOf(body) })
				},
				body: body === undefined ? null : bodyTextOf(body),
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
		} catch (error) {
			return unreachable(error);
		}
		const answer: Answer = {
			status: response.status,
			body: await readJson(response),
			sent: sentValues(body, donorValues)
		};
		if (!response.ok) refused(classify(answer), response, answer.body);
		return answer;
	}

	/**
	 * a call, with the one refresh a rejected token is worth.
	 *
	 * an access token can lapse before the expiry this app holds for it — revoked from inside
	 * QuickBooks, or the company disconnected there — so a 401 is answered by refreshing once and
	 * making the call again. still refused after that, the credential is dead and no number of
	 * attempts revives it.
	 */
	async function answerFor(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		path: string,
		params: Record<string, string> = {},
		body?: Payload,
		donorValues: readonly string[] = []
	): Promise<Answer | AccountingFailure> {
		const answer = await send(auth.accessToken, path, params, body, donorValues);
		if ('ok' in answer || answer.status !== 401) return answer;

		const issued = await refresh(auth.connection.refreshToken);
		if (!issued.ok) return issued;
		return send(issued.value.accessToken, path, params, body, donorValues);
	}

	/** the same call, with Intuit's refusal already read as one of the port's reasons. */
	async function request(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		path: string,
		params: Record<string, string> = {},
		body?: Payload
	): Promise<AccountingResult<unknown>> {
		return answered(await answerFor(auth, path, params, body));
	}

	/**
	 * one record created in the company, under the request id {@link requestIdFor} derives.
	 *
	 * Intuit answers a request id it has already seen with the response it gave the first time and
	 * creates nothing
	 * (https://help.developer.intuit.com/s/article/What-is-RequestId-and-its-usage), so a post
	 * whose reply never arrived, sent again while Intuit still holds the id, lands once.
	 */
	async function create(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		entity: 'customer' | 'journalentry' | 'account',
		keyed: Keyed,
		json: unknown,
		donorValues: readonly string[] = []
	): Promise<Answer | AccountingFailure> {
		return answerFor(
			auth,
			`/v3/company/${auth.connection.companyId}/${entity}`,
			{ requestid: await requestIdFor(keyed, json) },
			{ json },
			donorValues
		);
	}

	/**
	 * the query endpoint, which is how every read this adapter makes is made.
	 *
	 * the statement rides in the request body rather than in the `query` parameter the same endpoint
	 * also takes, because a donor's name and email are what several of these statements match on and
	 * a URL is written into Intuit's access log and every intermediary's. Intuit's own content type
	 * for it is `application/text`
	 * (https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api/data-queries).
	 */
	async function ask(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		statement: string
	): Promise<AccountingResult<unknown>> {
		return request(auth, `/v3/company/${auth.connection.companyId}/query`, {}, { text: statement });
	}

	/** every page of a query, so a read is never quietly the first hundred rows. */
	async function askAll(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		statement: string,
		entity: string
	): Promise<AccountingResult<unknown[]>> {
		const rows: unknown[] = [];
		for (let start = 1; ; start += QUERY_PAGE) {
			const answered = await ask(
				auth,
				`${statement} STARTPOSITION ${start} MAXRESULTS ${QUERY_PAGE}`
			);
			if (!answered.ok) return answered;
			const page = queryRows(answered.value, entity);
			rows.push(...page);
			if (page.length < QUERY_PAGE) return { ok: true, value: rows };
		}
	}

	/**
	 * the record this app already created for `key`, or null.
	 *
	 * the fallback behind {@link create}'s request id: Intuit keeps a request id for a period it does
	 * not publish, so a retry after it has lapsed is a fresh create. every record carries the entry
	 * group's id in its `PrivateNote` and a retry looks for it before creating anything — what this
	 * answers is the post whose reply never arrived, or whose run died before it wrote it down.
	 *
	 * it is a paginated scan of every record the company dated that day, and reads are what Intuit
	 * meters this app on, so it is paid by the attempts that can find something and by no others.
	 *
	 * bounded by the transaction's own date, which is the one field both a query can filter on and
	 * this app knows before the record exists. `PrivateNote` is not filterable, so the match is made
	 * here rather than by Intuit.
	 */
	async function alreadyPosted(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		attempt: SendAttempt,
		entities: readonly PostedEntity[],
		key: string,
		txnDate: string
	): Promise<AccountingResult<string | null>> {
		// the claim counts an attempt before anything is sent (./deliver.ts), so a first attempt is
		// a row nothing has ever sent and there is nothing to find.
		if (attempt === 'first') return { ok: true, value: null };
		const mark = keyMark(key);
		for (const entity of entities) {
			const statement = `select * from ${entity} where TxnDate = '${txnDate}'`;
			const rows = await askAll(auth, statement, entity);
			if (!rows.ok) return rows;
			for (const row of rows.value) {
				if (stringField(row, 'PrivateNote')?.startsWith(mark) === true) {
					const id = stringField(row, 'Id');
					if (id !== null) return { ok: true, value: id };
				}
			}
		}
		return { ok: true, value: null };
	}

	/**
	 * the one customer query, asked with whatever predicate the ladder reached.
	 *
	 * active only, and said out loud rather than left to Intuit's default: what this lookup is for
	 * is a customer to post a gift against, and an archived one is not that. the name a lookup does
	 * not find is not a name that is free — {@link customerNamed} is what answers that.
	 */
	async function findCustomer(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		predicate: string
	): Promise<AccountingResult<string | null>> {
		const answered = await ask(auth, `select * from Customer where ${predicate} and Active = true`);
		if (!answered.ok) return answered;
		const [found] = queryRows(answered.value, 'Customer');
		return { ok: true, value: stringField(found, 'Id') };
	}

	/**
	 * one customer created, its id — or `null` where the company already holds that name.
	 *
	 * `null` rather than a refusal because a taken name is something to recover from rather than a
	 * gift given up on: `DisplayName` is unique across every customer, vendor and employee a
	 * company holds, so a donor who is also a supplier, or one somebody archived, has a name that
	 * is taken by something this app can never post a gift against. Intuit answers that one case
	 * with fault 6240
	 * (https://developer.intuit.com/app/developer/qbo/docs/develop/troubleshooting/handling-common-errors),
	 * and every other fault is read the way every other call's is.
	 */
	async function customerNamed(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		keyed: Keyed,
		displayName: string,
		email: string | null
	): Promise<AccountingResult<string | null>> {
		const answer = await create(auth, 'customer', keyed, {
			DisplayName: displayName,
			...(email === null ? {} : { PrimaryEmailAddr: { Address: email } })
		});
		if ('ok' in answer) return answer;
		if (answer.status < 200 || answer.status >= 300) {
			return faultCoded(answer.body, DUPLICATE_NAME_FAULT) !== undefined
				? { ok: true, value: null }
				: classify(answer);
		}
		const id = stringField(field(answer.body, 'Customer'), 'Id');
		return id === null
			? failed('provider_error', 'QuickBooks created the customer but gave no ID for it.')
			: { ok: true, value: id };
	}

	/**
	 * the donor's customer in the company's books: found by email, then by name, then created.
	 *
	 * the name lookup is made even where the donor left an email and the email lookup found
	 * nothing, and that is not belt and braces: it is the donor who gave before under a name
	 * somebody typed into QuickBooks without one.
	 *
	 * where the name is taken, the donor is given one of their own — Intuit's own remedy for a
	 * collision across the three name lists — and it is looked for before it is created, because a
	 * donor with no email finds their way back to it on no other reading. where both names are
	 * taken the refusal names neither, because its detail reaches `quickbooks_sync.last_error` and the
	 * QuickBooks page.
	 */
	async function customerFor(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		keyed: Keyed,
		donor: Donor
	): Promise<AccountingResult<string>> {
		const displayName = quickbooksDisplayName(donor.displayName);

		if (donor.email !== null) {
			const byEmail = await findCustomer(auth, `PrimaryEmailAddr = '${escaped(donor.email)}'`);
			if (!byEmail.ok) return byEmail;
			if (byEmail.value !== null) return { ok: true, value: byEmail.value };
		}

		const byName = await findCustomer(auth, `DisplayName = '${escaped(displayName)}'`);
		if (!byName.ok) return byName;
		if (byName.value !== null) return { ok: true, value: byName.value };

		const created = await customerNamed(auth, keyed, displayName, donor.email);
		if (!created.ok) return created;
		if (created.value !== null) return { ok: true, value: created.value };

		const ownName = donorDisplayName(displayName);
		const byOwnName = await findCustomer(auth, `DisplayName = '${escaped(ownName)}'`);
		if (!byOwnName.ok) return byOwnName;
		if (byOwnName.value !== null) return { ok: true, value: byOwnName.value };

		const own = await customerNamed(auth, keyed, ownName, donor.email);
		if (!own.ok) return own;
		return own.value === null
			? failed('invalid_record', 'Another record in QuickBooks already has the donor’s name.', {
					fix: 'Rename that record in QuickBooks.'
				})
			: { ok: true, value: own.value };
	}

	/**
	 * the currency the company keeps its books in, and whether it keeps any others.
	 *
	 * read once per provider rather than per gift: a delivery run sends a batch of them through one
	 * provider, reads are what Intuit meters this app on, and a company's home currency does not
	 * move between two gifts. only an answer is held — a read that failed is made again, because
	 * the reasons it fails with are the ones a later call answers differently.
	 */
	let posture: CurrencyPosture | null = null;
	async function currencyPosture(auth: {
		connection: ConnectionSnapshot;
		accessToken: string;
	}): Promise<AccountingResult<CurrencyPosture>> {
		if (posture !== null) return { ok: true, value: posture };
		const answered = await ask(auth, 'select * from Preferences');
		if (!answered.ok) return answered;
		const [preferences] = queryRows(answered.value, 'Preferences');
		const prefs = field(preferences, 'CurrencyPrefs');
		posture = {
			homeCurrency: stringField(field(prefs, 'HomeCurrency'), 'value'),
			multicurrency: field(prefs, 'MultiCurrencyEnabled') === true
		};
		return { ok: true, value: posture };
	}

	/**
	 * the currency a record goes over in, or a refusal naming it.
	 *
	 * a company with multicurrency switched off holds exactly one currency, and Intuit reads a
	 * transaction that names no other as being in it — so a gift taken in another currency posted
	 * there is the right number under the wrong three letters, which every figure downstream reads
	 * as correct. multicurrency on, the company decides: the currency is sent and Intuit refuses one
	 * the company has not set up, in its own words.
	 *
	 * a company whose preferences name no home currency is left to Intuit the same way, because a
	 * refusal built on a field that did not arrive is a gift stopped over this app's own reading.
	 */
	async function acceptedCurrency(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		currency: string
	): Promise<AccountingResult<string>> {
		const held = await currencyPosture(auth);
		if (!held.ok) return held;
		const { homeCurrency, multicurrency } = held.value;
		if (multicurrency || homeCurrency === null || homeCurrency === currency) {
			return { ok: true, value: currency };
		}
		return failed(
			'invalid_record',
			`QuickBooks is set to ${homeCurrency} only, so it can’t take gifts in ${currency}.`,
			{ fix: 'Turn on multicurrency in QuickBooks, or enter those gifts there by hand.' }
		);
	}

	/**
	 * the customer a reversal is posted against: the one the record it answers names, so a refund
	 * sits under the same customer as its gift in every per-customer report whatever the donor's
	 * contact has become since. one metered read, against the one to four the ladder spends.
	 *
	 * the ladder only where that record is not in the company's books as this app posted it — deleted,
	 * or another record under that id — or names no customer.
	 */
	async function customerAnswering(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		keyed: Keyed,
		reversal: ReversalRecord
	): Promise<AccountingResult<string>> {
		const answered = await ask(
			auth,
			`select * from JournalEntry where Id = '${escaped(reversal.answers.remoteId)}'`
		);
		if (!answered.ok) return answered;
		const [entry] = queryRows(answered.value, 'JournalEntry');
		if (stringField(entry, 'PrivateNote')?.startsWith(keyMark(reversal.answers.key)) === true) {
			const named = customerOnLines(field(entry, 'Line'));
			if (named !== null) return { ok: true, value: named };
		}
		return customerFor(auth, keyed, reversal.donor);
	}

	/**
	 * a journal entry of named sides, against the customer `reversal` answers where one is given.
	 */
	async function sendJournal(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		record: CorrectionRecord,
		reversal: ReversalRecord | null,
		attempt: SendAttempt,
		revision: string
	): Promise<AccountingResult<string>> {
		const keyed: Keyed = { key: record.key, revision };
		const accounts = chosenAccounts(
			auth.connection,
			record.lines.map((line) => line.role)
		);
		if (!accounts.ok) return accounts;

		const named = record.lines.map((line) => accounts.value[line.role]);
		if (new Set(named).size === 1) {
			// two of this app's accounts can map to one of the company's — the deductible and the
			// non-deductible funds are both `income`, and an operator may pick one account for two
			// roles. an entry naming the same account on both sides balances and moves nothing, and
			// it reads as a correction or a refund recorded.
			return failed(
				'invalid_record',
				'The money would move out of and back into the same QuickBooks account.',
				{ fix: 'Record it in QuickBooks by hand, if you keep separate accounts for it there.' }
			);
		}

		const currency = await acceptedCurrency(auth, record.currency);
		if (!currency.ok) return currency;

		const txnDate = transactionDate(record.occurredAt);
		const posted = await alreadyPosted(auth, attempt, ['JournalEntry'], record.key, txnDate);
		if (!posted.ok) return posted;
		if (posted.value !== null) return { ok: true, value: posted.value };

		let customer: LineEntity | undefined;
		if (reversal !== null) {
			const customerId = await customerAnswering(auth, keyed, reversal);
			if (!customerId.ok) return customerId;
			customer = { Type: 'Customer', EntityRef: { value: customerId.value } };
		}

		return createdRecord(
			answered(
				await create(
					auth,
					'journalentry',
					keyed,
					{
						TxnDate: txnDate,
						CurrencyRef: { value: currency.value },
						PrivateNote: privateNote(record.key, record.memo),
						Line: record.lines.map((line) =>
							journalLine(
								line.posting,
								line.amountMinor,
								record.currency,
								accounts.value[line.role],
								record.memo,
								line.role === 'fee' ? undefined : customer
							)
						)
					},
					reversal === null ? [] : donorValuesOf(reversal.donor)
				)
			)
		);
	}

	/**
	 * a record posted to the company connected as the call reads it, answered with the company it
	 * addressed — on a refusal too, since a call that went out may have reached those books.
	 */
	async function addressed(
		post: (auth: {
			connection: ConnectionSnapshot;
			accessToken: string;
		}) => Promise<AccountingResult<string>>
	): Promise<AccountingResult<RemoteRecord>> {
		const auth = await authorized();
		if (!auth.ok) return auth;
		const { companyId } = auth.value.connection;
		const result = await post(auth.value);
		return result.ok
			? { ok: true, value: { remoteId: result.value, companyId } }
			: { ...result, companyId };
	}

	/** {@link AccountingProvider.sendGift}, against the company `auth` names: the id it posted. */
	async function giftJournal(
		auth: { connection: ConnectionSnapshot; accessToken: string },
		gift: GiftRecord,
		attempt: SendAttempt,
		revision: string
	): Promise<AccountingResult<string>> {
		const keyed: Keyed = { key: gift.key, revision };
		const roles: AccountRole[] = ['income', gift.holding];
		if (gift.feeMinor > 0) roles.push('fee');
		const accounts = chosenAccounts(auth.connection, roles);
		if (!accounts.ok) return accounts;

		const currency = await acceptedCurrency(auth, gift.currency);
		if (!currency.ok) return currency;

		const txnDate = transactionDate(gift.occurredAt);
		const posted = await alreadyPosted(auth, attempt, GIFT_ENTITIES, gift.key, txnDate);
		if (!posted.ok) return posted;
		if (posted.value !== null) return { ok: true, value: posted.value };

		const customerId = await customerFor(auth, keyed, gift.donor);
		if (!customerId.ok) return customerId;

		const donor: LineEntity = { Type: 'Customer', EntityRef: { value: customerId.value } };
		const described = `Donation from ${gift.donor.displayName}`;
		const line = (
			posting: Posting,
			amountMinor: number,
			role: AccountRole,
			words: string,
			entity?: LineEntity
		) => journalLine(posting, amountMinor, gift.currency, accounts.value[role], words, entity);

		// what the holding gains is the gift less what the processor withheld; a cut as large as
		// the gift leaves it nothing, and one larger takes from it.
		const heldMinor = gift.incomeMinor - gift.feeMinor;
		const lines: unknown[] = [];
		if (heldMinor !== 0) {
			const posting = heldMinor > 0 ? 'debit' : 'credit';
			lines.push(line(posting, Math.abs(heldMinor), gift.holding, described, donor));
		}
		if (gift.feeMinor > 0) lines.push(line('debit', gift.feeMinor, 'fee', 'Processing fee'));
		lines.push(line('credit', gift.incomeMinor, 'income', described, donor));

		return createdRecord(
			answered(
				await create(
					auth,
					'journalentry',
					keyed,
					{
						TxnDate: txnDate,
						CurrencyRef: { value: currency.value },
						PrivateNote: privateNote(gift.key, gift.memo),
						Line: lines
					},
					donorValuesOf(gift.donor)
				)
			)
		);
	}

	return {
		async authorizeUrl(input: {
			readonly redirectUri: string;
			readonly state: string;
		}): Promise<AccountingResult<string>> {
			return { ok: true, value: consentUrl({ clientId: credentials.clientId, ...input }) };
		},

		async exchangeCode(input: {
			readonly code: string;
			readonly redirectUri: string;
		}): Promise<AccountingResult<TokenPair>> {
			return tokenGrant({
				grant_type: 'authorization_code',
				code: input.code,
				redirect_uri: input.redirectUri
			});
		},

		async readCompany(): Promise<AccountingResult<CompanyIdentity>> {
			const auth = await authorized();
			if (!auth.ok) return auth;

			const answered = await ask(auth.value, 'select * from CompanyInfo');
			if (!answered.ok) return answered;

			const [info] = queryRows(answered.value, 'CompanyInfo');
			const companyName = stringField(info, 'CompanyName');
			if (companyName === null) {
				return failed(
					'provider_error',
					'QuickBooks didn’t say which company this connection is for.'
				);
			}
			return { ok: true, value: { companyId: auth.value.connection.companyId, companyName } };
		},

		/**
		 * the gift as one journal entry: its face value credited to income, what the processor kept
		 * debited to fees, and the rest debited to the account the money is held in.
		 *
		 * it is the same two entry groups the books hold (../donations/entries.ts), read as the one
		 * transaction they are — which is why ../accounting/outbox.ts queues the gift and not its fee.
		 */
		async sendGift(
			gift: GiftRecord,
			attempt: SendAttempt,
			revision: string
		): Promise<AccountingResult<RemoteRecord>> {
			return addressed((auth) => giftJournal(auth, gift, attempt, revision));
		},

		/**
		 * a correcting entry as one journal entry, each side in the account its role maps to.
		 *
		 * a journal entry is the one shape that takes both sides explicitly, which is what a
		 * correction is: ../books/correct.ts builds it as one figure moved between two accounts, and
		 * the debit and the credit are named here rather than signed.
		 */
		async sendCorrection(
			correction: CorrectionRecord,
			attempt: SendAttempt,
			revision: string
		): Promise<AccountingResult<RemoteRecord>> {
			return addressed((auth) => sendJournal(auth, correction, null, attempt, revision));
		},

		/**
		 * a reversal as one journal entry, the same shape as a correction, with the donor named on
		 * its income and holding lines as a gift's are — the customer the record it answers names.
		 */
		async sendReversal(
			reversal: ReversalRecord,
			attempt: SendAttempt,
			revision: string
		): Promise<AccountingResult<RemoteRecord>> {
			return addressed((auth) => sendJournal(auth, reversal, reversal, attempt, revision));
		},

		async listAccounts(): Promise<AccountingResult<readonly LedgerAccount[]>> {
			const auth = await authorized();
			if (!auth.ok) return auth;

			const rows = await askAll(auth.value, 'select * from Account', 'Account');
			if (!rows.ok) return rows;

			const accounts: LedgerAccount[] = [];
			for (const row of rows.value) {
				// an inactive account cannot be posted to, so offering one is offering a choice that
				// refuses every gift afterwards.
				if (field(row, 'Active') === false) continue;
				const account = ledgerAccountOf(row);
				if (account !== null) accounts.push(account);
			}
			return { ok: true, value: accounts };
		},

		/**
		 * an Other Current Asset, the type a holding takes (./quickbooks-accounts.ts).
		 *
		 * keyed on the company and the name, so two connects filling one company at once are answered
		 * with the one account Intuit made for the first. a name the chart already holds — `Name` is
		 * unique across a company's accounts — is refused in Intuit's words, and the role is left for
		 * the operator to pick.
		 */
		async createHoldingAccount(name: string): Promise<AccountingResult<LedgerAccount>> {
			const auth = await authorized();
			if (!auth.ok) return auth;
			const created = answered(
				await create(
					auth.value,
					'account',
					{ key: 'holding-account', revision: auth.value.connection.companyId },
					{ Name: name, AccountType: 'Other Current Asset', AccountSubType: 'OtherCurrentAssets' }
				)
			);
			if (!created.ok) return created;
			const account = ledgerAccountOf(field(created.value, 'Account'));
			return account === null
				? failed('provider_error', 'QuickBooks created the account but gave no ID for it.')
				: { ok: true, value: account };
		},

		async revokeTokens(): Promise<AccountingResult<null>> {
			const connection = await store.read();
			if (connection === null) {
				return failed('not_connected', 'No QuickBooks company is connected.');
			}

			let response: Response;
			try {
				response = await fetch(INTUIT_REVOKE_URL, {
					method: 'POST',
					headers: {
						authorization: basic,
						'content-type': 'application/json',
						accept: 'application/json'
					},
					// the refresh token, because revoking it takes the access token with it.
					body: JSON.stringify({ token: connection.refreshToken }),
					signal: AbortSignal.timeout(TIMEOUT_MS)
				});
			} catch (error) {
				return unreachable(error);
			}

			if (response.ok) return { ok: true, value: null };
			const body = await readJson(response);
			if (response.status === 429) {
				return refused(failed('rate_limited', THROTTLED), response, body);
			}
			if (response.status >= 500) {
				return refused(failed('provider_error', ITS_SIDE), response, body);
			}
			// a credential Intuit will not revoke is one it no longer recognises, which is the state
			// the revoke was for. the caller deletes the stored row either way.
			return refused(
				failed('reconnect_needed', TURNED_DOWN, { message: quoted(body) }),
				response,
				body
			);
		}
	};
}

/**
 * the accounts a record's roles name, or the refusal naming the roles nobody has picked.
 *
 * an unpicked role is an ordinary state rather than a fault: the connection is made on one screen
 * and the accounts on another. income or fees unpicked is every record waiting, and the delivery
 * stops its run on it rather than spending attempts against a screen nobody has opened. a holding
 * unpicked is one party's records waiting — a processor this organisation may never take a gift
 * through — so it has a reason of its own, and the delivery holds that row and goes on to the next
 * (./deliver.ts).
 */
function chosenAccounts(
	connection: ConnectionSnapshot,
	roles: readonly AccountRole[]
): AccountingResult<Readonly<Record<AccountRole, string>>> {
	const missing = [...new Set(roles)].filter((role) => connection.accounts[role] === null);
	if (missing.length > 0) {
		const one = missing.length === 1;
		return failed(
			missing.every(isHoldingRole) ? 'holding_not_chosen' : 'accounts_not_chosen',
			`No account is chosen for ${missing.map((role) => PICKER_LABELS[role]).join(' or ')}.`,
			{ fix: one ? 'Choose one under Accounts.' : 'Choose one for each under Accounts.' }
		);
	}
	// a record reads only the roles it asked for, and every one of those is set.
	return { ok: true, value: connection.accounts as Readonly<Record<AccountRole, string>> };
}

/**
 * the entities a gift may already have landed as.
 *
 * `Deposit` is for a row queued while gifts were posted as deposits: its first answer may never
 * have arrived, and the journal entry it is sent as now carries another body and so another request
 * id, which Intuit would take as a new gift.
 */
const GIFT_ENTITIES = ['JournalEntry', 'Deposit'] as const;

type PostedEntity = (typeof GIFT_ENTITIES)[number];

type Posting = 'debit' | 'credit';

/** the donor a line is posted against. */
type LineEntity = { readonly Type: 'Customer'; readonly EntityRef: { readonly value: string } };

/** one side of a journal entry, in the ledger's own direction and the currency's decimal. */
function journalLine(
	posting: Posting,
	amountMinor: number,
	currency: string,
	accountId: string,
	description: string | null,
	entity?: LineEntity
) {
	return {
		DetailType: 'JournalEntryLineDetail',
		Amount: Number(majorText(amountMinor, currency)),
		...(description === null ? {} : { Description: description }),
		JournalEntryLineDetail: {
			PostingType: posting === 'debit' ? 'Debit' : 'Credit',
			AccountRef: { value: accountId },
			...(entity === undefined ? {} : { Entity: entity })
		}
	};
}

/**
 * every spelling of the donor a refusal may quote alone: the name as this app holds it and as
 * QuickBooks takes it, their own "(donor)" name, and the email.
 */
function donorValuesOf(donor: Donor): string[] {
	const displayName = quickbooksDisplayName(donor.displayName);
	return [
		donor.displayName,
		displayName,
		donorDisplayName(displayName),
		...(donor.email === null ? [] : [donor.email])
	];
}

/** the customer the first line naming one is posted against, or null where no line names one. */
function customerOnLines(lines: unknown): string | null {
	if (!Array.isArray(lines)) return null;
	for (const line of lines) {
		const entity = field(field(line, 'JournalEntryLineDetail'), 'Entity');
		if (stringField(entity, 'Type') !== 'Customer') continue;
		const id = stringField(field(entity, 'EntityRef'), 'value');
		if (id !== null) return id;
	}
	return null;
}

/** the id QuickBooks gave the journal entry it just created. */
function createdRecord(result: AccountingResult<unknown>): AccountingResult<string> {
	if (!result.ok) return result;
	const remoteId = stringField(field(result.value, 'JournalEntry'), 'Id');
	return remoteId === null
		? failed('provider_error', 'QuickBooks created the entry but gave no ID for it.')
		: { ok: true, value: remoteId };
}

/**
 * business time as QuickBooks dates a transaction: a plain UTC day.
 *
 * the ledger stores unix ms and reads them as UTC everywhere (`readRaisedByMonth` in
 * ../ledger/queries.ts), so this is the same day every figure in this app is bucketed under. a
 * company whose own books run in another time zone will see a gift made late in the UTC day dated
 * a day ahead of theirs, which is the one thing a plain date cannot carry both ways.
 */
function transactionDate(occurredAt: Date): string {
	return occurredAt.toISOString().slice(0, 10);
}

/** an Accounting API answer, or the refusal it was, as one of the port's results. */
function answered(answer: Answer | AccountingFailure): AccountingResult<unknown> {
	if ('ok' in answer) return answer;
	if (answer.status >= 200 && answer.status < 300) return { ok: true, value: answer.body };
	return classify(answer);
}

/** the record a create is for, and the queue row's revision as the send's claim read it. */
type Keyed = { readonly key: string; readonly revision: string };

/**
 * the request id a create is posted under: the entry group's key, then a digest of the queue row's
 * revision and what is sent.
 *
 * the key alone would be one id per gift, and Intuit replays the first answer to an id whatever it
 * was and for a period it does not publish — so a gift refused, and retried once somebody fixed the
 * cause, would be refused again by the replay. the body moves the id when the fix was here (another
 * account picked); the revision moves it when the fix was inside QuickBooks (books reopened, an
 * account made active), because every row-level refusal moves it. a call that never answered, a
 * stopped run and a run that died leave it where it was, so their retry repeats the id and Intuit
 * answers it as it did the first time. 36 + 1 + 12 fits the 50 characters Intuit allows outside a
 * batch.
 */
async function requestIdFor(keyed: Keyed, json: unknown): Promise<string> {
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(`${keyed.revision}\n${JSON.stringify(json)}`)
	);
	const hex = Array.from(new Uint8Array(digest).slice(0, 6), (byte) =>
		byte.toString(16).padStart(2, '0')
	).join('');
	return `${keyed.key}-${hex}`;
}

/** what marks a record as this app's, and which entry group it is. */
function keyMark(key: string): string {
	return `${KEY_PREFIX} ${key}`;
}

/** the note every record carries: the key that makes a retry land once, then the entry's memo. */
function privateNote(key: string, memo: string | null): string {
	return memo === null ? keyMark(key) : `${keyMark(key)}\n${memo}`;
}

/**
 * a donor's name as QuickBooks will take it.
 *
 * a `DisplayName` may hold no colon, tab or newline, and this app's `contact.display_name` is free
 * text an operator or a donor typed. the same spelling has to be used for the lookup and for the
 * create, or every repeat gift from one donor mints another customer — which is the whole reason it
 * is a function rather than two expressions.
 */
function quickbooksDisplayName(displayName: string): string {
	return displayName
		.replaceAll(/[:\t\r\n]+/g, ' ')
		.replaceAll(/\s+/g, ' ')
		.trim();
}

/**
 * the name a donor is given where the company already holds theirs.
 *
 * Intuit's own remedy for a name held across two of the three name lists is a scheme that tells
 * them apart, and this is that scheme with one word in it. it is derived rather than stored, so the
 * gift after this one finds the same customer by asking for the same name.
 */
function donorDisplayName(displayName: string): string {
	return `${displayName} (donor)`;
}

/**
 * a value inside a query's string literal.
 *
 * Intuit's query language escapes with a backslash
 * (https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api/data-queries),
 * and the value here is a donor's own name or address: unescaped, an apostrophe ends the literal
 * mid-name and the read comes back refused — for exactly the donors a lookup by name exists for.
 */
function escaped(value: string): string {
	return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

/**
 * the rows a query answered with, under the entity's own key.
 *
 * an empty `QueryResponse` is what a query matching nothing returns — no key at all rather than an
 * empty array — so every caller reads the absence as none rather than as a fault.
 */
function queryRows(body: unknown, entity: string): unknown[] {
	const response = field(body, 'QueryResponse');
	const rows = field(response, entity);
	return Array.isArray(rows) ? rows : [];
}

/**
 * what a status Intuit answered with means for the entry that was being sent.
 *
 * the split that matters is retryable against terminal: a throttle and a fault of Intuit's own are
 * worth the same call later, and a payload Intuit refuses is refused identically every time until
 * the data or the mapping changes. a 401 is a call's final answer only where the refresh above did
 * not fix it; the first one is read here for the line `send` logs and nothing else.
 */
function classify(answer: Answer): AccountingFailure {
	const companyFault = faultCoded(answer.body, COMPANY_STATUS_FAULT);
	const closedPeriod = faultCoded(answer.body, ...CLOSED_PERIOD_FAULTS);
	const said = faultWords(answer, companyFault ?? closedPeriod ?? faults(answer.body)[0]);
	if (answer.status === 429) return failed('rate_limited', THROTTLED);
	if (answer.status >= 500) return failed('provider_error', ITS_SIDE, said);
	if (answer.status === 401) return failed('reconnect_needed', TURNED_DOWN, said);
	// the whole run stops on it like a dead credential, but the repair is at Intuit rather than a
	// reconnect: the connected user's role, or the company's subscription.
	if (answer.status === 403) {
		return failed(
			'reconnect_needed',
			'The person who connected QuickBooks isn’t allowed to add entries, or the subscription doesn’t include it.',
			{
				...said,
				fix: 'Give them permission in QuickBooks, connect as someone who has it, or change the subscription.'
			}
		);
	}
	if (answer.status === 404) {
		return failed('not_found', 'QuickBooks can’t find a record this entry needs.', {
			...said,
			fix: ASK_SUPPORT
		});
	}
	// stops the run like the 403 above: every gift behind this one is refused the same way.
	if (companyFault !== undefined) {
		return failed(
			'reconnect_needed',
			'The QuickBooks trial or subscription has ended, was cancelled, or has a billing problem.',
			{ ...said, fix: 'Resubscribe or settle the bill in QuickBooks.' }
		);
	}
	if (closedPeriod !== undefined) {
		return failed('invalid_record', 'The books are closed for this period.', {
			...said,
			fix: 'Change the closing date in QuickBooks.'
		});
	}
	if (said.message === null && said.code === null) {
		// the status is the one thing left for its support to go on.
		return failed('invalid_record', 'QuickBooks gave no reason.', {
			code: String(answer.status),
			fix: ASK_SUPPORT
		});
	}
	return failed('invalid_record', 'QuickBooks found a problem in the details.', {
		...said,
		fix: ASK_SUPPORT
	});
}

/**
 * the message and code of the one `fault` named, for the QuickBooks page to show as Intuit's own.
 *
 * they are what let an operator act on `quickbooks_sync.last_error` without a log, so nothing a
 * donor sent may ride in them: the message is carried with every value the request sent struck out
 * of it ({@link sentValues}); the fault's `Detail` is never carried, because it is free text about
 * the record and a value it repeats in any other spelling than the one sent is not struck.
 */
function faultWords(answer: Answer, fault: unknown): Pick<RefusalWords, 'message' | 'code'> {
	const message = redacted(
		stringField(fault, 'Message') ?? stringField(fault, 'message'),
		answer.sent
	);
	return {
		message: message?.slice(0, PROVIDER_QUOTE_MAX) ?? null,
		code: stringField(fault, 'code')
	};
}

function redacted(words: string | null, sent: readonly string[]): string | null {
	if (words === null) return null;
	return sent.reduce((text, value) => text.replaceAll(value, '[redacted]'), words);
}

/**
 * the fault carrying one of `codes` wherever Intuit listed it — the code is the only part of a fault
 * anything branches on, and one refusal can list several faults in any order.
 */
function faultCoded(body: unknown, ...codes: readonly string[]): unknown {
	return faults(body).find((fault) => codes.includes(stringField(fault, 'code') ?? ''));
}

function faults(body: unknown): unknown[] {
	const fault = faultOf(body);
	const errors = field(fault, 'Error') ?? field(fault, 'error');
	return Array.isArray(errors) ? errors : [];
}

/**
 * the fault in a refusal. the Accounting API spells its keys with capitals, and Intuit's gateway,
 * which refuses a sign-in or an app before the API sees the call, spells them without.
 */
function faultOf(body: unknown): unknown {
	return field(body, 'Fault') ?? field(body, 'fault');
}

/**
 * the pair Intuit issued, dated from now.
 *
 * both lifetimes arrive as seconds from the moment of the answer rather than as instants, so the
 * clock is read here and nowhere else. `x_refresh_token_expires_in` is the rolling window on the
 * refresh token — Intuit does not always state one, and its absence is an expiry this app does not
 * know rather than one that has passed.
 */
function tokenPairOf(body: unknown): AccountingResult<TokenPair> {
	const accessToken = stringField(body, 'access_token');
	const refreshToken = stringField(body, 'refresh_token');
	const expiresIn = numberField(body, 'expires_in');
	if (accessToken === null || refreshToken === null || expiresIn === null) {
		return failed(
			'provider_error',
			'Intuit answered the token request without a token pair this app can read.'
		);
	}
	const refreshExpiresIn = numberField(body, 'x_refresh_token_expires_in');
	const now = Date.now();
	return {
		ok: true,
		value: {
			accessToken,
			accessTokenExpiresAt: new Date(now + expiresIn * 1000),
			refreshToken,
			refreshTokenExpiresAt:
				refreshExpiresIn === null ? null : new Date(now + refreshExpiresIn * 1000)
		}
	};
}

/** one account as Intuit returns it, or null where it names no id or no name. */
function ledgerAccountOf(row: unknown): LedgerAccount | null {
	const id = stringField(row, 'Id');
	const name = stringField(row, 'Name');
	if (id === null || name === null) return null;
	return {
		id,
		name,
		type: stringField(row, 'AccountType') ?? '',
		subType: stringField(row, 'AccountSubType'),
		classification: stringField(row, 'Classification')
	};
}

/** a body that is not JSON is read as nothing: every reader here checks the field it wants. */
async function readJson(response: Response): Promise<unknown> {
	try {
		return JSON.parse(await response.text()) as unknown;
	} catch {
		return null;
	}
}

function field(body: unknown, key: string): unknown {
	return typeof body === 'object' && body !== null
		? (body as Record<string, unknown>)[key]
		: undefined;
}

function stringField(body: unknown, key: string): string | null {
	const value = field(body, key);
	return typeof value === 'string' && value !== '' ? value : null;
}

function numberField(body: unknown, key: string): number | null {
	const value = field(body, key);
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Intuit's own words about a refused credential, cut to {@link PROVIDER_QUOTE_MAX}.
 *
 * an operator reads them on the QuickBooks page, and one that stops a run is kept in
 * `quickbooks_connection.stopped_reason`. a refused credential can be described by quoting the
 * credential, so they are one field's sentence or code, never the body whole.
 */
function quoted(body: unknown): string | null {
	const words =
		stringField(body, 'error_description') ??
		stringField(body, 'error') ??
		stringField(body, 'Message');
	return words?.slice(0, PROVIDER_QUOTE_MAX) ?? null;
}

/**
 * a refusal Intuit answered with, logged and handed back.
 *
 * the log names it by this app's reason, the status, Intuit's own type and codes, and the
 * `intuit_tid` its support asks for
 * (https://developer.intuit.com/app/developer/qbo/docs/learn/rest-api-features).
 * Intuit's sentence stays out: it can quote the company's records, and is kept for the QuickBooks
 * page alone.
 */
function refused(failure: AccountingFailure, response: Response, body: unknown): AccountingFailure {
	const type = stringField(faultOf(body), 'type');
	const codes = faults(body).map((fault) => stringField(fault, 'code'));
	console.error(
		'QuickBooks refused a call:',
		`reason=${failure.reason}`,
		`status=${response.status}`,
		`type=${bareWord(type)}`,
		// the token endpoints name a refusal in `error` (RFC 6749 §5.2) and carry no `Fault`.
		`code=${codes.length === 0 ? bareWord(stringField(body, 'error')) : codes.map(bareWord).join(',')}`,
		`intuit_tid=${bareWord(response.headers.get('intuit_tid'))}`
	);
	return failure;
}

/** a value that is one identifier, as it came; `none` where there is none, and never a sentence. */
function bareWord(value: string | null): string {
	if (value === null) return 'none';
	return /^[\w.-]{1,64}$/.test(value) ? value : 'unreadable';
}

/** no answer settled whether the call took effect. */
function unreachable(error: unknown): AccountingFailure {
	console.error('QuickBooks could not be reached:', faultName(error));
	return failed('unreachable', 'QuickBooks couldn’t be reached.');
}

/** what threw, by its name alone, for the log — never the message it came with. */
function faultName(error: unknown): string {
	return error instanceof Error ? error.name : 'an unnamed fault';
}
