import { z } from 'zod';
import type { Db } from '../db/client';
import { alert } from '../email/alert';
import type { EmailProvider } from '../email/provider';
import type { Deferred } from '../runtime/deferred';
import { readOrgProfile } from '../org/queries';
import { readPledgeRails } from '../payments/pledge-rails';
import {
	listedOnce,
	replaceTickers,
	type TickerRow,
	tickersHeld,
	tickersNewestAt
} from './tickers';

// the stock step's ticker list, fetched from the SEC's two public files while the stock rail is on,
// and handed whole to `replaceTickers` (./tickers.ts), which writes only the rows that changed. a
// donor's ticker search fires it where the list held has gone a day without a change
// (`refreshTickersOnRead`), and so does the Stocks Save on /admin/payments, which also fires it
// where no list is held (`refreshTickersIfStale`). there is no timer. two runs may overlap, and
// `replaceTickers` takes the second as it does the first. a host that serves many sites fetches the
// files once and hands every site the same list as `source`.
//
// sec.gov answers 403 to a request whose User-Agent names no contact
// (https://www.sec.gov/os/accessing-edgar-data), so the contact is the notification address saved
// in Settings, else `MAIL_FROM` (docs/configuration.md → Stock tickers). with neither the run still
// asks, and a 403 is a failure like any other, logged by `alert` (../email/alert.ts) and mailed
// to nobody. its fair-access limit is ten requests a second; this run makes two, one after the
// other.

export const EXCHANGE_FILE_URL = 'https://www.sec.gov/files/company_tickers_exchange.json';
export const FUND_FILE_URL = 'https://www.sec.gov/files/company_tickers_mf.json';

export type TickerRefreshDeps = {
	readonly db: Db;
	readonly fetch: typeof globalThis.fetch;
	readonly email: EmailProvider;
	/** the env's `MAIL_FROM`, read per run: sec.gov's contact where Settings saves no address. */
	readonly mailFrom: string | null;
	/**
	 * where the list comes from, given the User-Agent sec.gov asks for. absent, the two SEC files
	 * are fetched with `fetch`; a host passes its own so one fetch serves every site.
	 */
	readonly source?: (userAgent: string) => Promise<readonly TickerRow[]>;
};

/**
 * a list whose newest row is younger than this is not fetched again. the stamp moves only when a
 * row changes (`tickersNewestAt` in ./tickers.ts), so a restart skips the fetch only after a
 * run that changed the list; after a run that changed nothing it fetches both files again. minutes,
 * not hours: a Stocks Save's first fill lands at any hour, and the next read must refresh it however
 * late the evening before it was stored.
 */
const FRESH_FOR_MS = 10 * 60_000;

/**
 * a Stocks Save or a donor's search fetches again once the list held has gone this long without a
 * change.
 */
const STALE_AFTER_MS = 24 * 60 * 60_000;

/**
 * how long both files together, bodies included, are given before the run is treated as an answer
 * that never came. shutdown waits for the Stocks Save's refresh (../runtime/deferred.ts) and is
 * killed at the `stop_grace_period` in compose.yaml, so a stalled sec.gov must finish under it.
 */
export const TICKER_REFRESH_TIMEOUT_MS = 20_000;

/** one of the two files: where it is and its shape. */
type SecFile<Row> = {
	readonly url: string;
	readonly schema: z.ZodType<{ readonly data: readonly Row[] }>;
};

/** `{ fields, data }`, each row a tuple in `fields`' order; a company's exchange may be null. */
const EXCHANGE_FILE: SecFile<[number, string, string, string | null]> = {
	url: EXCHANGE_FILE_URL,
	schema: z.object({
		fields: z.tuple([
			z.literal('cik'),
			z.literal('name'),
			z.literal('ticker'),
			z.literal('exchange')
		]),
		data: z.array(z.tuple([z.number(), z.string(), z.string(), z.string().nullable()]))
	})
};

const FUND_FILE: SecFile<[number, string, string, string]> = {
	url: FUND_FILE_URL,
	schema: z.object({
		fields: z.tuple([
			z.literal('cik'),
			z.literal('seriesId'),
			z.literal('classId'),
			z.literal('symbol')
		]),
		data: z.array(z.tuple([z.number(), z.string(), z.string(), z.string()]))
	})
};

/** the most parse issues an alert lists: a changed column fails every row the same way. */
const ISSUES_SHOWN = 3;

/** a file that could not be read, and why, in words for the alert. */
class TickerFileError extends Error {
	readonly url: string;
	readonly reason: string;

	constructor(url: string, reason: string) {
		super(`${url}: ${reason}`);
		this.url = url;
		this.reason = reason;
	}
}

/** a list refused for holding too few tickers beside the one held, in words for the alert. */
class ShrunkListError extends Error {
	constructor(fetched: number, held: number) {
		super(
			`the files list ${fetched} tickers, under half the ${held} the list already holds, so ` +
				'that list was kept'
		);
	}
}

/** what a run does with a failure: `tellOperator`, unless the caller holds alerts back. */
type OnFailure = (deps: TickerRefreshDeps, error: unknown) => Promise<void>;

/**
 * one refresh: while the stock rail is on, gets the list (both SEC files, or `deps.source`) and
 * brings the stored one to it. with the rail off nothing is fetched and nothing written. never
 * throws: a failure leaves the list a donor searches as it was and alerts the operator.
 */
export function refreshTickers(deps: TickerRefreshDeps, now: Date): Promise<void> {
	return refresh(deps, now, tellOperator);
}

async function refresh(deps: TickerRefreshDeps, now: Date, onFailure: OnFailure): Promise<void> {
	try {
		if (!(await readPledgeRails(deps.db)).stock.enabled) return;
		// a row changed within `FRESH_FOR_MS`: skipped. an unchanged list's stamp is its last change,
		// not its last fetch, so this never skips on account of a fetch that changed nothing.
		const newestAt = await tickersNewestAt(deps.db);
		if (newestAt !== null && now.getTime() - newestAt.getTime() < FRESH_FOR_MS) return;
		const profile = await readOrgProfile(deps.db);
		const contact = profile?.notificationEmail ?? deps.mailFrom;
		const userAgent = contact === null ? 'better-giving' : `better-giving ${contact}`;
		const fetched = listedOnce(await (deps.source?.(userAgent) ?? fetchTickers(deps, userAgent)));
		// a truncated copy parses as well as a whole one: a list under half the one held is refused,
		// and a first fill, beside nothing, takes whatever the files list.
		const held = await tickersHeld(deps.db);
		if (fetched.length * 2 < held) throw new ShrunkListError(fetched.length, held);
		await replaceTickers(deps.db, fetched, now);
	} catch (error) {
		await onFailure(deps, error);
	}
}

/**
 * `refreshTickers`, where no list has been stored or the one held has gone a day without a change:
 * a stock pledge on a ticker the list does not hold is refused (`mintPledge` in ./quote.ts), so the
 * Stocks Save on /admin/payments starts a fetch rather than leave every stock gift refused until a
 * donor's search finds the list stale. a list changed within the day is left. never throws.
 */
export function refreshTickersIfStale(deps: TickerRefreshDeps, now: Date): Promise<void> {
	return refreshIfStale(deps, now, tellOperator);
}

async function refreshIfStale(
	deps: TickerRefreshDeps,
	now: Date,
	onFailure: OnFailure
): Promise<void> {
	try {
		const newestAt = await tickersNewestAt(deps.db);
		if (newestAt !== null && now.getTime() - newestAt.getTime() < STALE_AFTER_MS) return;
	} catch (error) {
		await onFailure(deps, error);
		return;
	}
	await refresh(deps, now, onFailure);
}

/** the shortest wait between two tries of a read-triggered refresh by one process. */
const READ_RETRY_MS = 60 * 60_000;

/** the shortest wait between two alerts from a read-triggered refresh by one process. */
const READ_ALERT_MS = 24 * 60 * 60_000;

/** when each process last tried a read-triggered refresh, keyed by its deferred-work tracker. */
const lastReadTry = new WeakMap<Deferred, number>();

/** when each process last alerted for a read-triggered refresh, keyed the same way. */
const lastReadAlert = new WeakMap<Deferred, number>();

/**
 * `refreshTickersIfStale` on the process's deferred-work tracker, for a donor's ticker search: the
 * answer comes from the list held, and a list over a day old is fetched behind it. a list that
 * changes nothing keeps its stamp, so one process tries at most once an hour (`READ_RETRY_MS`)
 * rather than on every search while the SEC's files stand still, and a failure that lasts alerts
 * at most once a day (`READ_ALERT_MS`); the tries between are logged.
 */
export function refreshTickersOnRead(deferred: Deferred, deps: TickerRefreshDeps, now: Date): void {
	const last = lastReadTry.get(deferred);
	if (last !== undefined && now.getTime() - last < READ_RETRY_MS) return;
	lastReadTry.set(deferred, now.getTime());
	deferred.waitUntil(
		refreshIfStale(deps, now, async (_, error) => {
			const alerted = lastReadAlert.get(deferred);
			if (alerted !== undefined && now.getTime() - alerted < READ_ALERT_MS) {
				console.error(
					'the stock ticker list did not refresh again; the operator was alerted within the day',
					error
				);
				return;
			}
			lastReadAlert.set(deferred, now.getTime());
			await tellOperator(deps, error);
		})
	);
}

async function fetchTickers(deps: TickerRefreshDeps, userAgent: string): Promise<TickerRow[]> {
	const deadline = AbortSignal.timeout(TICKER_REFRESH_TIMEOUT_MS);
	// the exchange file first: `replaceTickers` keeps a symbol's first row, and only that file names
	// the company.
	const companies = await fetchFile(deps, EXCHANGE_FILE, userAgent, deadline);
	const funds = await fetchFile(deps, FUND_FILE, userAgent, deadline);
	return [
		...companies.map(([, name, symbol, exchange]) => ({
			symbol,
			name,
			exchange,
			kind: 'company' as const
		})),
		...funds.map(([, , , symbol]) => ({
			symbol,
			name: null,
			exchange: null,
			kind: 'fund' as const
		}))
	];
}

async function fetchFile<Row>(
	deps: TickerRefreshDeps,
	file: SecFile<Row>,
	userAgent: string,
	deadline: AbortSignal
): Promise<readonly Row[]> {
	let body: unknown;
	try {
		const response = await deps.fetch(file.url, {
			headers: { 'user-agent': userAgent, accept: 'application/json' },
			signal: deadline
		});
		if (!response.ok) throw new TickerFileError(file.url, `sec.gov answered ${response.status}`);
		body = await response.json();
	} catch (error) {
		if (error instanceof TickerFileError) throw error;
		throw new TickerFileError(file.url, error instanceof Error ? error.message : String(error));
	}
	const parsed = file.schema.safeParse(body);
	if (!parsed.success) {
		const { issues } = parsed.error;
		const shown = z.prettifyError(new z.ZodError(issues.slice(0, ISSUES_SHOWN)));
		const more = issues.length > ISSUES_SHOWN ? `\n(and ${issues.length - ISSUES_SHOWN} more)` : '';
		throw new TickerFileError(file.url, `the file changed shape:\n${shown}${more}`);
	}
	const rows = parsed.data.data;
	if (rows.length === 0) throw new TickerFileError(file.url, 'the file lists no rows');
	return rows;
}

async function tellOperator(deps: TickerRefreshDeps, error: unknown): Promise<void> {
	const facts =
		error instanceof TickerFileError
			? [
					{ label: 'File', value: error.url },
					{ label: 'Cause', value: error.reason }
				]
			: [{ label: 'Cause', value: error instanceof Error ? error.message : String(error) }];
	try {
		await alert(deps, {
			headline: 'The stock ticker list did not refresh',
			body:
				'Donors giving stock search the list this site last fetched from the SEC, which stays ' +
				'as it was. It’s fetched again behind a donor’s search, at most once an hour, and when ' +
				'Stocks is saved in Payments.',
			facts,
			action: 'If this repeats, send this email to whoever set up this site.'
		});
	} catch (thrown) {
		console.error('the alert that the ticker list did not refresh was not sent', thrown);
	}
}
