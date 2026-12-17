import type { Client } from '@libsql/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../db/client';
import { client, openUnmigrated, run, stmt } from '../db/database.testing';
import type { EmailMessage, EmailProvider } from '../email/provider';
import { createDeferredWork } from '../runtime/deferred';
import { saveProfile } from '../org/profile.testing';
import { disablePledgeRail, enablePledgeRail } from '../payments/pledge-rails';
import {
	EXCHANGE_FILE_URL,
	FUND_FILE_URL,
	refreshTickers,
	refreshTickersIfStale,
	refreshTickersOnRead,
	TICKER_REFRESH_TIMEOUT_MS
} from './ticker-refresh';
import { exchangeFile, fundFile, ok, secStandIn, wholeFiles } from './ticker-refresh.testing';
import { replaceTickers, searchTickers, type TickerRow } from './tickers';

// the ticker refresh against a real database, with sec.gov stood in by a function that
// answers each of the two files from what the case hands it (./ticker-refresh.testing.ts).

const NOW = new Date('2026-11-21T04:20:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function recordingEmail() {
	const sent: EmailMessage[] = [];
	const email: EmailProvider = {
		async send(message) {
			sent.push(message);
			return { ok: true };
		}
	};
	return { sent, email };
}

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

/** a list already held, replaced `ago` before `NOW`. */
async function holdOldList(ago: number): Promise<void> {
	await replaceTickers(db, [
		{ symbol: 'OLD', name: 'Old Holdings Inc.', exchange: 'NYSE', kind: 'company' }
	]);
	await run(stmt('update ticker set replaced_at = ?', NOW.getTime() - ago));
}

beforeEach(async () => {
	await run(stmt('delete from auth_user'));
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values ('01900000-0000-7000-8000-00000000a001', 'Alerts', 'alerts@example.org', 1, 0, 0)`)
	);
	await saveProfile(db);
	await holdOldList(2 * 24 * HOUR);
	await run(stmt('delete from pledge_rail'));
	await enablePledgeRail(db, {
		rail: 'stock',
		details: {
			brokerageName: 'Harbor Street Securities',
			dtcNumber: '0164',
			accountNumber: 'Z12-345678',
			accountName: 'Cedar Fork Community Pantry Inc.'
		}
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

const MAIL_FROM = 'donations@cedarfork.org';

/** one run at `NOW`, against the stand-in. */
function refresh(sec: ReturnType<typeof secStandIn>, email: EmailProvider): Promise<void> {
	return refreshTickers({ db, fetch: sec.fetch, email, mailFrom: MAIL_FROM }, NOW);
}

/** a list of `count` companies already held, replaced two days before `NOW`. */
async function holdList(count: number): Promise<void> {
	await replaceTickers(
		db,
		Array.from({ length: count }, (_, n) => ({
			symbol: `HELD${n}`,
			name: `Held ${n} Inc.`,
			exchange: 'NYSE',
			kind: 'company' as const
		}))
	);
	await run(stmt('update ticker set replaced_at = ?', NOW.getTime() - 2 * 24 * HOUR));
}

/** every write to `ticker` from here on, one entry per row: `insert`, `update` or `delete`, then the symbol. */
async function logTickerWrites(): Promise<() => Promise<string[]>> {
	await run(stmt('drop table if exists ticker_write'));
	await run(stmt('create table ticker_write (op text not null, symbol text not null)'));
	for (const [op, row] of [
		['insert', 'new'],
		['update', 'new'],
		['delete', 'old']
	] as const) {
		await run(stmt(`drop trigger if exists ticker_${op}_log`));
		await run(
			stmt(
				`create trigger ticker_${op}_log after ${op} on ticker begin insert into ticker_write values ('${op}', ${row}.symbol); end`
			)
		);
	}
	return async () =>
		(await client.execute('select op, symbol from ticker_write order by rowid')).rows.map(
			(row) => `${row.op} ${row.symbol}`
		);
}

/** two rows held: OLD, stamped `oldAgo` before `NOW`, first in the table, and NEW, changed `newAgo` before `NOW`. */
async function holdMixedStamps(oldAgo: number, newAgo: number): Promise<void> {
	await replaceTickers(db, [
		{ symbol: 'OLD', name: 'Old Holdings Inc.', exchange: 'NYSE', kind: 'company' },
		{ symbol: 'NEW', name: 'New Holdings Inc.', exchange: 'NYSE', kind: 'company' }
	]);
	await run(stmt("update ticker set replaced_at = ? where symbol = 'OLD'", NOW.getTime() - oldAgo));
	await run(stmt("update ticker set replaced_at = ? where symbol = 'NEW'", NOW.getTime() - newAgo));
}

describe('refreshTickers', () => {
	it('fetches nothing when the list held was replaced nine minutes ago', async () => {
		await holdOldList(9 * MINUTE);
		const sec = wholeFiles();
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect(sec.requests).toEqual([]);
		expect(sent).toEqual([]);
	});

	it('fetches nothing when only a row after the first changed nine minutes ago', async () => {
		await holdMixedStamps(2 * 24 * HOUR, 9 * MINUTE);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toEqual([]);
	});

	it('fetches nothing when the list held was replaced a millisecond under ten minutes ago', async () => {
		await holdOldList(10 * MINUTE - 1);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toEqual([]);
	});

	it('refreshes a list replaced exactly ten minutes ago', async () => {
		await holdOldList(10 * MINUTE);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toHaveLength(2);
	});

	it('refreshes a list replaced eleven minutes ago', async () => {
		await holdOldList(11 * MINUTE);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toHaveLength(2);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('refreshes on the run after a Stocks Save filled the list the evening before', async () => {
		await holdOldList(10 * HOUR + 20 * MINUTE);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toHaveLength(2);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('refreshes on the next day’s run, the list having been stored a little after the last run fired', async () => {
		await holdOldList(24 * HOUR - 30_000);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toHaveLength(2);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('refreshes on the run after a Stocks Save filled the list late the morning before', async () => {
		await holdOldList(23 * HOUR - 10 * 60_000);
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests).toHaveLength(2);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('logs a failure where no members have joined, mailing nobody', async () => {
		await run(stmt('delete from auth_user'));
		const sec = secStandIn({ exchange: { status: 403, body: {} }, fund: ok(fundFile(15_000)) });
		const { email, sent } = recordingEmail();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await refresh(sec, email);

		expect(sent).toEqual([]);
		expect(logged.mock.calls.map(([line]) => line)).toEqual([
			'The stock ticker list did not refresh:'
		]);
	});

	it('replaces the list from both files, a ticker on both keeping its company name', async () => {
		const sec = secStandIn({
			exchange: ok(exchangeFile(6_000, [[1067983, 'BERKSHIRE HATHAWAY INC', 'BRK-B', 'NYSE']])),
			fund: ok(fundFile(15_000, [[36405, 'S000002839', 'C000007801', 'brk-b']]))
		});
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect(await searchTickers(db, 'BRK-B', 8)).toEqual([
			{ symbol: 'BRK-B', name: 'BERKSHIRE HATHAWAY INC', exchange: 'NYSE', kind: 'company' }
		]);
		expect(await searchTickers(db, 'F0X', 8)).toEqual([
			{ symbol: 'F0X', name: null, exchange: null, kind: 'fund' }
		]);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
		expect(sec.requests.map((r) => r.url)).toEqual([EXCHANGE_FILE_URL, FUND_FILE_URL]);
		for (const request of sec.requests) {
			expect(request.headers.get('user-agent')).toBe('better-giving alerts@example.org');
		}
		expect(sent).toEqual([]);
	});

	it('keeps the old list and alerts when a file changed shape', async () => {
		const changed = exchangeFile(6_000);
		changed.fields.push('sic');
		changed.data = changed.data.map((row) => [...row, 7372]);
		const sec = secStandIn({ exchange: ok(changed), fund: ok(fundFile(15_000)) });
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent.map((message) => [message.to, message.subject])).toEqual([
			['alerts@example.org', 'The stock ticker list did not refresh']
		]);
		expect(sent[0]?.text).toContain(EXCHANGE_FILE_URL);
	});

	it('alerts with the status when sec.gov refuses a file, fetching nothing after it', async () => {
		const sec = secStandIn({
			exchange: { status: 403, body: { message: 'Request Rate Threshold Exceeded' } },
			fund: ok(fundFile(15_000))
		});
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect(sec.requests.map((r) => r.url)).toEqual([EXCHANGE_FILE_URL]);
		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('sec.gov answered 403');
	});

	it('takes a new list holding exactly half the rows of the list held', async () => {
		await holdList(100);
		const sec = secStandIn({ exchange: ok(exchangeFile(49)), fund: ok(fundFile(1)) });
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect(await searchTickers(db, 'HELD0', 8)).toEqual([]);
		expect(await searchTickers(db, 'F0X', 8)).toHaveLength(1);
		expect(sent).toEqual([]);
	});

	it('keeps the list held and alerts when the new list holds one row under half of it', async () => {
		await holdList(100);
		const sec = secStandIn({ exchange: ok(exchangeFile(48)), fund: ok(fundFile(1)) });
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect((await searchTickers(db, 'HELD0', 8)).map((row) => row.symbol)).toEqual(['HELD0']);
		expect(await searchTickers(db, 'F0X', 8)).toEqual([]);
		expect(sent.map((message) => [message.to, message.subject])).toEqual([
			['alerts@example.org', 'The stock ticker list did not refresh']
		]);
		expect(sent[0]?.text).toContain('49 tickers');
		expect(sent[0]?.text).toContain('100');
	});

	it('logs a refused shrink where no members have joined, mailing nobody', async () => {
		await run(stmt('delete from auth_user'));
		await holdList(100);
		const sec = secStandIn({ exchange: ok(exchangeFile(10)), fund: ok(fundFile(1)) });
		const { email, sent } = recordingEmail();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await refresh(sec, email);

		expect(sent).toEqual([]);
		expect(logged.mock.calls.map(([line]) => line)).toEqual([
			'The stock ticker list did not refresh:'
		]);
		expect(await searchTickers(db, 'HELD0', 8)).toHaveLength(1);
	});

	it('takes a small list where none is held', async () => {
		await run(stmt('delete from ticker'));
		const sec = secStandIn({ exchange: ok(exchangeFile(2)), fund: ok(fundFile(1)) });
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect((await searchTickers(db, 'C', 8)).map((row) => row.symbol)).toEqual(['C0', 'C1']);
		expect(sent).toEqual([]);
	});

	it.each([
		['a list is held', async () => {}],
		['none is held', () => run(stmt('delete from ticker')).then(() => {})]
	])('refuses an empty file where %s, alerting', async (_, hold) => {
		await hold();
		const sec = secStandIn({ exchange: ok(exchangeFile(0)), fund: ok(fundFile(15_000)) });
		const { email, sent } = recordingEmail();

		await refresh(sec, email);

		expect(await searchTickers(db, 'F0X', 8)).toEqual([]);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain(EXCHANGE_FILE_URL);
	});

	it('gives up on a file sec.gov never answers, keeping the old list and alerting', async () => {
		const deadline = new AbortController();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
		const requests: Request[] = [];
		const stalled = ((input: RequestInfo | URL, init?: RequestInit) => {
			requests.push(new Request(input, init));
			return new Promise<Response>((_, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
			});
		}) as typeof globalThis.fetch;
		const { email, sent } = recordingEmail();

		const refreshing = refreshTickers({ db, fetch: stalled, email, mailFrom: MAIL_FROM }, NOW);
		await vi.waitFor(() => expect(requests).toHaveLength(1));
		deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
		await refreshing;

		expect(timeout).toHaveBeenCalledWith(TICKER_REFRESH_TIMEOUT_MS);
		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain(EXCHANGE_FILE_URL);
		expect(sent[0]?.text).toContain('timeout');
	});

	it('gives both files one deadline, under the 30s stop grace in compose.yaml', async () => {
		const deadline = new AbortController();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
		const requests: Request[] = [];
		// the exchange file answers; the fund file stalls until the one deadline passes.
		const stallsOnFunds = ((input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(input, init);
			requests.push(request);
			if (request.url === EXCHANGE_FILE_URL) {
				return Promise.resolve(Response.json(exchangeFile(6_000)));
			}
			return new Promise<Response>((_, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
			});
		}) as typeof globalThis.fetch;
		const { email, sent } = recordingEmail();

		const refreshing = refreshTickers(
			{ db, fetch: stallsOnFunds, email, mailFrom: MAIL_FROM },
			NOW
		);
		await vi.waitFor(() => expect(requests).toHaveLength(2));
		deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
		await refreshing;

		expect(timeout).toHaveBeenCalledTimes(1);
		expect(TICKER_REFRESH_TIMEOUT_MS).toBeLessThan(30_000);
		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent[0]?.text).toContain(FUND_FILE_URL);
	});

	it('fetches nothing and writes nothing where the stock rail is off', async () => {
		await disablePledgeRail(db, 'stock');
		const sec = wholeFiles();
		const { email, sent } = recordingEmail();
		const writes = await logTickerWrites();

		await refresh(sec, email);

		expect(sec.requests).toEqual([]);
		expect(await writes()).toEqual([]);
		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent).toEqual([]);
	});

	it('takes the list from a source it is handed, fetching nothing from sec.gov', async () => {
		const sec = wholeFiles();
		const asked: string[] = [];
		const source = async (userAgent: string) => {
			asked.push(userAgent);
			return [{ symbol: 'ZED', name: 'Zed Corp', exchange: 'NYSE', kind: 'company' as const }];
		};

		await refreshTickers(
			{ db, fetch: sec.fetch, email: recordingEmail().email, mailFrom: MAIL_FROM, source },
			NOW
		);

		expect(sec.requests).toEqual([]);
		expect(asked).toEqual(['better-giving alerts@example.org']);
		expect((await searchTickers(db, 'Z', 8)).map((row) => row.symbol)).toEqual(['ZED']);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('writes no row on a second run with the same list', async () => {
		await refresh(wholeFiles(), recordingEmail().email);
		await run(stmt('update ticker set replaced_at = ?', NOW.getTime() - 2 * 24 * HOUR));
		const writes = await logTickerWrites();
		const second = wholeFiles();

		await refresh(second, recordingEmail().email);

		expect(second.requests.map((r) => r.url)).toEqual([EXCHANGE_FILE_URL, FUND_FILE_URL]);
		expect(await writes()).toEqual([]);
	});

	it('completes two overlapping runs without an alert, each symbol listed and indexed once', async () => {
		// the first run's write waits until the second run writes too, or until the second run ends
		// without writing, so both have read the list held before either changes it.
		let release = () => {};
		const secondArrived = new Promise<void>((resolve) => {
			release = resolve;
		});
		let reachedWrite = () => {};
		const firstReachedWrite = new Promise<void>((resolve) => {
			reachedWrite = resolve;
		});
		let batches = 0;
		const overlapping = new Proxy(client, {
			get(target, key) {
				if (key === 'batch') {
					return async (...args: Parameters<Client['batch']>) => {
						batches += 1;
						if (batches === 1) {
							reachedWrite();
							await secondArrived;
						} else release();
						return target.batch(...args);
					};
				}
				const value: unknown = Reflect.get(target, key, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		const refreshing = (at: Date) => {
			const sec = secStandIn({ exchange: ok(exchangeFile(3)), fund: ok(fundFile(2)) });
			return refreshTickers(
				{ db: createDb(overlapping), fetch: sec.fetch, email, mailFrom: MAIL_FROM },
				at
			);
		};
		const { email, sent } = recordingEmail();

		await run(stmt('delete from ticker'));
		await run(stmt('delete from ticker_name'));
		const writes = await logTickerWrites();
		// the first run writes last, an hour on, over rows the second has already written.
		const first = refreshing(new Date(NOW.getTime() + HOUR));
		await firstReachedWrite;
		await refreshing(NOW).finally(release);
		await first;

		expect(sent).toEqual([]);
		expect((await writes()).toSorted()).toEqual([
			'insert C0',
			'insert C1',
			'insert C2',
			'insert F0X',
			'insert F1X'
		]);
		const listed = await client.execute('select symbol, replaced_at from ticker order by symbol');
		expect(listed.rows.map((row) => [row.symbol, row.replaced_at])).toEqual(
			['C0', 'C1', 'C2', 'F0X', 'F1X'].map((symbol) => [symbol, NOW.getTime()])
		);
		const indexed = await client.execute('select symbol from ticker_name order by symbol');
		expect(indexed.rows.map((row) => row.symbol)).toEqual(['C0', 'C1', 'C2']);
	});

	// both runs read an empty list before either writes, so neither deletes what the other lists: the
	// outcome is the two lists combined, each symbol at the last writer's row, until the next refresh
	// brings the list to one source (./ticker-refresh.ts header).
	it('combines two overlapping runs that fetched different lists, at the last writer’s row for a symbol both list, indexed once each', async () => {
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let reachedWrite = () => {};
		const firstReachedWrite = new Promise<void>((resolve) => {
			reachedWrite = resolve;
		});
		let batches = 0;
		const gatedFirstWrite = new Proxy(client, {
			get(target, key) {
				if (key === 'batch') {
					return async (...args: Parameters<Client['batch']>) => {
						batches += 1;
						if (batches === 1) {
							reachedWrite();
							await gate;
						}
						return target.batch(...args);
					};
				}
				const value: unknown = Reflect.get(target, key, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		const { email, sent } = recordingEmail();
		const refreshingWith = (list: TickerRow[]) =>
			refreshTickers(
				{
					db: createDb(gatedFirstWrite),
					fetch: secStandIn({ exchange: ok(exchangeFile(0)), fund: ok(fundFile(0)) }).fetch,
					email,
					mailFrom: MAIL_FROM,
					source: async () => list
				},
				NOW
			);
		const company = (symbol: string, name: string): TickerRow => ({
			symbol,
			name,
			exchange: 'NYSE',
			kind: 'company'
		});

		await run(stmt('delete from ticker'));
		await run(stmt('delete from ticker_name'));
		// run one has read the empty list and waits at its write; run two reads the same empty list,
		// writes, and ends; then run one writes last.
		const first = refreshingWith([company('AAA', 'Alpha One'), company('BBB', 'Bravo One')]);
		await firstReachedWrite;
		await refreshingWith([company('BBB', 'Bravo Two'), company('CCC', 'Charlie')]);
		release();
		await first;

		expect(sent).toEqual([]);
		const listed = await client.execute('select symbol, name from ticker order by symbol');
		expect(listed.rows.map((row) => [row.symbol, row.name])).toEqual([
			['AAA', 'Alpha One'],
			['BBB', 'Bravo One'],
			['CCC', 'Charlie']
		]);
		const indexed = await client.execute('select symbol, name from ticker_name order by symbol');
		expect(indexed.rows.map((row) => [row.symbol, row.name])).toEqual([
			['AAA', 'Alpha One'],
			['BBB', 'Bravo One'],
			['CCC', 'Charlie']
		]);
	});

	it('alerts with the cause when the request itself fails, fetching nothing after it', async () => {
		const requests: string[] = [];
		const unreachable = (async (input: RequestInfo | URL) => {
			requests.push(String(input));
			throw new TypeError('fetch failed');
		}) as typeof globalThis.fetch;
		const { email, sent } = recordingEmail();

		await refreshTickers({ db, fetch: unreachable, email, mailFrom: MAIL_FROM }, NOW);

		expect(requests).toEqual([EXCHANGE_FILE_URL]);
		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('fetch failed');
	});

	it('keeps the old list and alerts when a file is not JSON', async () => {
		const html = (async () =>
			new Response('<html>Undeclared Automated Tool</html>', {
				status: 200
			})) as typeof globalThis.fetch;
		const { email, sent } = recordingEmail();

		await refreshTickers({ db, fetch: html, email, mailFrom: MAIL_FROM }, NOW);

		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain(EXCHANGE_FILE_URL);
	});

	it('names MAIL_FROM as the contact where no notifications address is saved', async () => {
		await saveProfile(db, { notification_email: '' });
		const sec = wholeFiles();

		await refresh(sec, recordingEmail().email);

		expect(sec.requests.map((r) => r.headers.get('user-agent'))).toEqual([
			`better-giving ${MAIL_FROM}`,
			`better-giving ${MAIL_FROM}`
		]);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('still asks, naming no contact, where neither a notifications address nor MAIL_FROM is set', async () => {
		await saveProfile(db, { notification_email: '' });
		const sec = wholeFiles();

		await refreshTickers(
			{ db, fetch: sec.fetch, email: recordingEmail().email, mailFrom: null },
			NOW
		);

		expect(sec.requests.map((r) => r.headers.get('user-agent'))).toEqual([
			'better-giving',
			'better-giving'
		]);
	});

	it('resolves and logs where the alert itself throws', async () => {
		const sec = secStandIn({ exchange: { status: 403, body: {} }, fund: ok(fundFile(15_000)) });
		const throwing: EmailProvider = {
			async send() {
				throw new Error('smtp connection reset');
			}
		};
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await expect(refresh(sec, throwing)).resolves.toBeUndefined();

		expect(logged.mock.calls.map(([line]) => line)).toEqual([
			'The stock ticker list did not refresh:',
			'the alert that the ticker list did not refresh was not sent'
		]);
	});
});

describe('refreshTickersIfStale', () => {
	const refreshIfNone = (sec: ReturnType<typeof secStandIn>) =>
		refreshTickersIfStale(
			{ db, fetch: sec.fetch, email: recordingEmail().email, mailFrom: MAIL_FROM },
			NOW
		);

	it('fetches nothing where a list is held that changed within the day', async () => {
		await holdOldList(23 * HOUR);
		const sec = wholeFiles();

		await refreshIfNone(sec);

		expect(sec.requests).toEqual([]);
		expect((await searchTickers(db, 'OLD', 8)).map((row) => row.symbol)).toEqual(['OLD']);
	});

	it('fetches nothing where only a row after the first changed within the day', async () => {
		await holdMixedStamps(3 * 24 * HOUR, 23 * HOUR);
		const sec = wholeFiles();

		await refreshIfNone(sec);

		expect(sec.requests).toEqual([]);
	});

	it('fetches where the list held is more than a day old', async () => {
		const sec = wholeFiles();

		await refreshIfNone(sec);

		expect(sec.requests).toHaveLength(2);
		expect(await searchTickers(db, 'OLD', 8)).toEqual([]);
	});

	it('fetches nothing where the stock rail is off', async () => {
		await disablePledgeRail(db, 'stock');
		await run(stmt('delete from ticker'));
		const sec = wholeFiles();

		await refreshIfNone(sec);

		expect(sec.requests).toEqual([]);
	});

	it('fetches the list where none was ever stored', async () => {
		await run(stmt('delete from ticker'));
		const sec = wholeFiles();

		await refreshIfNone(sec);

		expect(sec.requests).toHaveLength(2);
		expect(await searchTickers(db, 'C0', 1)).toHaveLength(1);
	});

	it('fetches nothing and resolves where the list cannot be read', async () => {
		// a real database with no tables: the read of the list throws, and so does the alert's read of
		// the notification address.
		const unmigrated = createDb(await openUnmigrated());
		const sec = wholeFiles();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await expect(
			refreshTickersIfStale(
				{ db: unmigrated, fetch: sec.fetch, email: recordingEmail().email, mailFrom: MAIL_FROM },
				NOW
			)
		).resolves.toBeUndefined();

		expect(sec.requests).toEqual([]);
		expect(logged.mock.calls.map(([line]) => line)).toEqual([
			'The stock ticker list did not refresh:',
			'the alert that the ticker list did not refresh was not sent'
		]);
	});
});

describe('refreshTickersOnRead()', () => {
	/** a read at `at`, the refresh it starts settled. */
	async function read(
		deferred: ReturnType<typeof createDeferredWork>,
		sec: ReturnType<typeof secStandIn>,
		at: Date,
		email = recordingEmail().email
	) {
		refreshTickersOnRead(deferred, { db, fetch: sec.fetch, email, mailFrom: MAIL_FROM }, at);
		await deferred.settled();
	}

	it('alerts at most once a day while the refresh keeps failing, though it tries each hour', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const deferred = createDeferredWork();
		const refused = () =>
			secStandIn({ exchange: { status: 403, body: {} }, fund: ok(fundFile(1)) });
		const { email, sent } = recordingEmail();

		await read(deferred, refused(), NOW, email);
		const later = refused();
		await read(deferred, later, new Date(NOW.getTime() + 23 * HOUR), email);
		expect(later.requests.length).toBeGreaterThan(0);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).not.toContain('tomorrow');

		await read(deferred, refused(), new Date(NOW.getTime() + 24 * HOUR), email);
		expect(sent).toHaveLength(2);
	});

	it('refreshes a list over a day old behind the read, on the deferred tracker', async () => {
		const sec = wholeFiles();

		await read(createDeferredWork(), sec, NOW);

		expect(sec.requests.length).toBeGreaterThan(0);
	});

	it('fetches nothing for a list changed within the day', async () => {
		await holdOldList(23 * HOUR);
		const sec = wholeFiles();

		await read(createDeferredWork(), sec, NOW);

		expect(sec.requests).toEqual([]);
	});

	it('tries at most once an hour in a process, whatever the SEC’s files hold', async () => {
		const deferred = createDeferredWork();
		const first = wholeFiles();
		await read(deferred, first, NOW);
		await holdOldList(2 * 24 * HOUR);
		const again = wholeFiles();

		await read(deferred, again, new Date(NOW.getTime() + HOUR - 1));
		expect(again.requests).toEqual([]);

		await read(deferred, again, new Date(NOW.getTime() + HOUR));
		expect(again.requests.length).toBeGreaterThan(0);
	});
});
