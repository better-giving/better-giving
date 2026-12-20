import type { Client, InStatement } from '@libsql/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { client, MIGRATIONS, openUnmigrated, run, stmt } from '../db/database.testing';
import { applyMigrations } from '../db/migrate';
import { rejectionCode } from '../db/rejection.testing';
import {
	replaceTickers,
	searchTickers,
	tickerListed,
	tickersNewestAt,
	tickersReplacedAtOf,
	tickersReplacedAtStatement
} from './tickers';

// the stock step's ticker list, against a real database: the whole-list swap the fetch job makes
// and the search a donor's typing runs.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

describe('searchTickers', () => {
	beforeAll(async () => {
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' },
			{ symbol: 'AAL', name: 'American Airlines Group Inc.', exchange: 'Nasdaq', kind: 'company' },
			{ symbol: 'AA', name: 'Alcoa Corp', exchange: 'NYSE', kind: 'company' },
			{ symbol: 'BRK-B', name: 'BERKSHIRE HATHAWAY INC', exchange: 'NYSE', kind: 'company' },
			{ symbol: 'BRK-A', name: 'BERKSHIRE HATHAWAY INC', exchange: 'NYSE', kind: 'company' },
			{ symbol: 'APLE', name: 'Apple Hospitality REIT, Inc.', exchange: 'NYSE', kind: 'company' },
			{ symbol: 'PAPL', name: 'Pineapple Financial Inc.', exchange: 'NYSE', kind: 'company' },
			{ symbol: 'KO', name: 'COCA COLA CO', exchange: 'NYSE', kind: 'company' },
			{ symbol: 'VFIAX', name: null, exchange: null, kind: 'fund' }
		]);
	});

	const symbols = async (query: string, limit = 10) =>
		(await searchTickers(db, query, limit)).map((row) => row.symbol);

	it('finds a ticker by its exact symbol, whatever case the donor typed', async () => {
		expect(await searchTickers(db, 'aapl', 10)).toEqual([
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' }
		]);
	});

	it('ranks the exact symbol first, then symbols starting with the query, shortest first', async () => {
		expect(await symbols('AA')).toEqual(['AA', 'AAL', 'AAPL']);
	});

	it('finds a company by the start of any word of its name, never the middle of one', async () => {
		expect(await symbols('APPLE')).toEqual(['AAPL', 'APLE']);
		expect(await symbols('hath')).toEqual(['BRK-A', 'BRK-B']);
	});

	it('reads punctuation between words as the word break it is in a name', async () => {
		expect(await symbols('coca-cola')).toEqual(['KO']);
	});

	it('lists a name match after every symbol match, and a ticker once', async () => {
		expect(await symbols('ap')).toEqual(['APLE', 'AAPL']);
	});

	it('ignores the spaces around a query, and an empty one finds nothing', async () => {
		expect(await symbols('  aapl ')).toEqual(['AAPL']);
		expect(await symbols('   ')).toEqual([]);
	});

	it('finds a class share typed with a dot or a slash in the SEC dash form', async () => {
		expect(await symbols('brk.b')).toEqual(['BRK-B']);
		expect(await symbols('BRK/B')).toEqual(['BRK-B']);
	});

	it('returns at most `limit` rows', async () => {
		expect(await symbols('a', 2)).toEqual(['AA', 'AAL']);
	});

	it.each([0, -1, 2.5])('refuses a limit of %s, not a whole number above zero', async (limit) => {
		await expect(searchTickers(db, 'a', limit)).rejects.toThrow(RangeError);
	});

	it('finds no fund by name, since a fund has none', async () => {
		expect(await symbols('vfia')).toEqual(['VFIAX']);
		expect(await symbols('fund')).toEqual([]);
	});

	// each query names what it would find were its punctuation a LIKE wildcard or an FTS5 operator.
	// a name's punctuation is a word break, so `-` and `%` between letters split words, as they do in
	// the names themselves.
	it.each([
		['AA%', []], // as LIKE: AA, AAL, AAPL
		['A_PL', []], // as LIKE: AAPL
		['%apple', ['AAPL', 'APLE']], // as LIKE: PAPL too
		['*', []], // as a prefix query: every name
		['"', []],
		['^', []],
		['apple OR alcoa', []], // as OR: AA, AAPL, APLE
		['NEAR(apple hath)', []],
		['-apple', ['AAPL', 'APLE']] // as NOT: nothing
	])(
		'reads %j as the text it is, never as a pattern or a search operator',
		async (query, found) => {
			expect(await symbols(query)).toEqual(found);
		}
	);
});

describe('replaceTickers', () => {
	const apple = {
		symbol: 'AAPL',
		name: 'Apple Inc.',
		exchange: 'Nasdaq',
		kind: 'company'
	} as const;
	const alcoa = { symbol: 'AA', name: 'Alcoa Corp', exchange: 'NYSE', kind: 'company' } as const;

	it('swaps the whole list, so a ticker the new list lacks is found by neither symbol nor name', async () => {
		await replaceTickers(db, [apple]);
		await replaceTickers(db, [alcoa]);
		expect(await searchTickers(db, 'AAPL', 10)).toEqual([]);
		expect(await searchTickers(db, 'apple', 10)).toEqual([]);
		expect(await searchTickers(db, 'alcoa', 10)).toEqual([alcoa]);
	});

	// the shapes company_tickers_mf.json holds as fetched on 2026-11-21: lowercase symbols, one blank,
	// and two symbols company_tickers_exchange.json also lists.
	it('stores what the SEC files hold: uppercased, the blank symbol skipped, the first listing kept', async () => {
		await replaceTickers(db, [
			{ symbol: 'SPY', name: 'SPDR S&P 500 ETF TRUST', exchange: 'NYSE', kind: 'company' },
			{ symbol: ' spy', name: null, exchange: null, kind: 'fund' },
			{ symbol: 'elfnx', name: null, exchange: null, kind: 'fund' },
			{ symbol: '', name: null, exchange: null, kind: 'fund' },
			{ symbol: 'NOEX', name: ' Unlisted Corp ', exchange: ' ', kind: 'company' }
		]);
		expect(await searchTickers(db, 'noex', 10)).toEqual([
			{ symbol: 'NOEX', name: 'Unlisted Corp', exchange: null, kind: 'company' }
		]);
		expect(await searchTickers(db, 'spy', 10)).toEqual([
			{ symbol: 'SPY', name: 'SPDR S&P 500 ETF TRUST', exchange: 'NYSE', kind: 'company' }
		]);
		expect(await searchTickers(db, 'elfnx', 10)).toEqual([
			{ symbol: 'ELFNX', name: null, exchange: null, kind: 'fund' }
		]);
	});

	/** every write to `ticker` while `change` runs, one entry per row. */
	async function tickerWrites(change: () => Promise<void>): Promise<string[]> {
		await client.execute('drop table if exists ticker_write');
		await client.execute('create table ticker_write (op text not null, symbol text not null)');
		for (const [op, row] of [
			['insert', 'new'],
			['update', 'new'],
			['delete', 'old']
		] as const) {
			await client.execute(`drop trigger if exists ticker_${op}_log`);
			await client.execute(
				`create trigger ticker_${op}_log after ${op} on ticker begin insert into ticker_write values ('${op}', ${row}.symbol); end`
			);
		}
		await change();
		const written = await client.execute('select op, symbol from ticker_write order by rowid');
		return written.rows.map((row) => `${row.op} ${row.symbol}`);
	}

	it('writes nothing for a list equal to the one held', async () => {
		await replaceTickers(db, [apple, alcoa]);
		expect(await tickerWrites(() => replaceTickers(db, [alcoa, apple]))).toEqual([]);
	});

	it('leaves the full-text rows and the stamps of a list equal to the one held as they were', async () => {
		const heldAt = new Date('2026-11-01T00:00:00.000Z');
		await replaceTickers(db, [apple, alcoa]);
		await client.execute({ sql: 'update ticker set replaced_at = ?', args: [heldAt.getTime()] });
		const indexed = async () =>
			(await client.execute('select rowid, symbol from ticker_name order by symbol')).rows.map(
				(row) => [row.rowid, row.symbol]
			);
		const before = await indexed();

		await replaceTickers(db, [alcoa, apple], new Date('2026-11-20T00:00:00.000Z'));

		expect(before).toHaveLength(2);
		expect(await indexed()).toEqual(before);
		expect(await tickersNewestAt(db)).toEqual(heldAt);
	});

	it('writes one row each for a ticker changed, one added and one removed', async () => {
		const kept = { symbol: 'KO', name: 'COCA COLA CO', exchange: 'NYSE', kind: 'company' } as const;
		const gone = { symbol: 'GONE', name: 'Gone Corp', exchange: null, kind: 'company' } as const;
		await replaceTickers(db, [apple, kept, gone]);
		const renamed = { ...apple, name: 'Apple Computer' };
		const added = { symbol: 'NEW', name: 'Newco', exchange: null, kind: 'company' } as const;

		const writes = await tickerWrites(() => replaceTickers(db, [renamed, kept, added]));

		expect(writes.toSorted()).toEqual(['delete GONE', 'insert NEW', 'update AAPL']);
		expect(await searchTickers(db, 'computer', 10)).toEqual([renamed]);
		expect(await searchTickers(db, 'apple inc', 10)).toEqual([]);
		expect(await searchTickers(db, 'newco', 10)).toHaveLength(1);
		expect(await searchTickers(db, 'gone', 10)).toEqual([]);
	});

	it('stamps a changed or added row with the time it is handed, and leaves an unchanged one its own', async () => {
		const kept = { symbol: 'KO', name: 'COCA COLA CO', exchange: 'NYSE', kind: 'company' } as const;
		// the unchanged row is stored first, so a read of the first row finds the old stamp, not the newest.
		await replaceTickers(db, [kept, apple], new Date('2026-11-01T00:00:00.000Z'));
		await client.execute({
			sql: "update ticker set replaced_at = ? where symbol = 'KO'",
			args: [Date.parse('2026-11-10T00:00:00.000Z')]
		});
		const now = new Date('2026-11-20T00:00:00.000Z');

		await replaceTickers(db, [{ ...apple, exchange: 'NYSE' }, kept, alcoa], now);

		const stamps = await client.execute('select symbol, replaced_at from ticker order by symbol');
		expect(stamps.rows.map((row) => [row.symbol, row.replaced_at])).toEqual([
			['AA', now.getTime()],
			['AAPL', now.getTime()],
			['KO', Date.parse('2026-11-10T00:00:00.000Z')]
		]);
		expect(await tickersNewestAt(db)).toEqual(now);
	});

	it('binds at most 100 values in a statement, however long the list', async () => {
		await client.execute('delete from ticker');
		await client.execute('delete from ticker_name');
		const bound: number[] = [];
		const watching = new Proxy(client, {
			get(target, key) {
				if (key === 'batch') {
					return (list: InStatement[], mode?: Parameters<Client['batch']>[1]) => {
						for (const statement of list) {
							bound.push(
								typeof statement === 'string' ? 0 : Object.values(statement.args ?? []).length
							);
						}
						return target.batch(list, mode);
					};
				}
				const value: unknown = Reflect.get(target, key, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		const list = Array.from({ length: 2_500 }, (_, n) => ({
			symbol: `T${n}`,
			name: `Ticker ${n} Inc.`,
			exchange: 'NYSE',
			kind: 'company' as const
		}));
		await replaceTickers(createDb(watching), list);
		expect(await searchTickers(db, '"Ticker 300 Inc"*', 5)).toHaveLength(1);
		// 1,200 rows differ (every other one of the 2,400 kept), so they ride in two statements; T300
		// is renamed to nothing, and T100 onward are kept.
		await replaceTickers(
			createDb(watching),
			list
				.slice(100)
				.map((row, n) =>
					row.symbol === 'T300'
						? { symbol: 'T300', name: null, exchange: null, kind: 'fund' as const }
						: n % 2 === 0
							? { ...row, exchange: 'Nasdaq' }
							: row
				)
		);

		// 2,500 new rows are 3 chunks of 3 statements; the second run drops 100 rows in 1 chunk of 2
		// statements and changes 1,200 in 2 chunks of 3, so one unchunked write changes the count.
		expect(bound.length).toBe(3 * 3 + 2 + 2 * 3);
		expect(Math.max(...bound)).toBeLessThanOrEqual(100);
		expect(await tickerListed(db, 'T2499')).toBe(true);
		expect(await tickerListed(db, 'T0')).toBe(false);
		const exchanges = await client.execute(
			"select symbol, exchange from ticker where symbol in ('T2498', 'T2499', 'T2100', 'T2101')"
		);
		expect(Object.fromEntries(exchanges.rows.map((row) => [row.symbol, row.exchange]))).toEqual({
			T2100: 'Nasdaq',
			T2101: 'NYSE',
			T2498: 'Nasdaq',
			T2499: 'NYSE'
		});
		const nasdaq = await client.execute(
			"select count(*) as n from ticker where exchange = 'Nasdaq'"
		);
		expect(nasdaq.rows[0]?.n).toBe(1_199);
		// the renamed row stays listed with no full-text row; an unchanged one keeps its own.
		expect(await tickerListed(db, 'T300')).toBe(true);
		expect(await searchTickers(db, '"Ticker 300 Inc"*', 5)).toEqual([]);
		expect(await searchTickers(db, '"Ticker 101 Inc"*', 5)).toHaveLength(1);
		const indexed = await client.execute('select count(*) as n from ticker_name');
		expect(indexed.rows[0]?.n).toBe(2_399);
	});

	it('refuses a list with no symbol in it and keeps the one it has', async () => {
		await replaceTickers(db, [apple]);
		await expect(replaceTickers(db, [{ ...apple, symbol: ' ' }])).rejects.toThrow(RangeError);
		expect(await searchTickers(db, 'aapl', 10)).toEqual([apple]);
	});

	it('keeps the whole list it has when the table refuses a row of the new one', async () => {
		await replaceTickers(db, [apple]);
		const namedFund = {
			symbol: 'VFIAX',
			name: 'Vanguard 500',
			exchange: null,
			kind: 'fund'
		} as const;
		expect(await rejectionCode(() => replaceTickers(db, [alcoa, namedFund]))).toMatch(
			/SQLITE_CONSTRAINT_CHECK/
		);
		expect(await searchTickers(db, 'aapl', 10)).toEqual([apple]);
		expect(await searchTickers(db, 'apple', 10)).toEqual([apple]);
		expect(await searchTickers(db, 'aa', 10)).toEqual([apple]);
	});
});

// the pair the config read runs inside its batch (../forms/published-config.ts), run alone here.
const tickersReplacedAt = async (on: Db) =>
	tickersReplacedAtOf(await tickersReplacedAtStatement(on));

describe('tickersReplacedAtStatement', () => {
	it('is null on a database no list has reached', async () => {
		const fresh = await openUnmigrated();
		await applyMigrations(fresh, MIGRATIONS);
		expect(await tickersReplacedAt(createDb(fresh))).toBeNull();
	});

	it('is when the list the database holds replaced the one before', async () => {
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' }
		]);
		await run(stmt('update ticker set replaced_at = 0'));
		// the same symbol under another name, so the row changes and is restamped
		const before = Date.now();
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc. (renamed)', exchange: 'Nasdaq', kind: 'company' }
		]);
		const replacedAt = await tickersReplacedAt(db);
		expect(replacedAt?.getTime()).toBeGreaterThanOrEqual(before);
		expect(replacedAt?.getTime()).toBeLessThanOrEqual(Date.now());
	});
});

describe('tickerListed', () => {
	beforeAll(async () => {
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' },
			{ symbol: 'BRK-B', name: 'BERKSHIRE HATHAWAY INC', exchange: 'NYSE', kind: 'company' }
		]);
	});

	it('answers for a symbol the list holds, exactly as it holds it', async () => {
		expect(await tickerListed(db, 'AAPL')).toBe(true);
		expect(await tickerListed(db, 'BRK-B')).toBe(true);
	});

	it('answers no for a symbol it does not, and for a prefix or another spelling of one', async () => {
		expect(await tickerListed(db, 'ZZQ')).toBe(false);
		expect(await tickerListed(db, 'AAP')).toBe(false);
		expect(await tickerListed(db, 'aapl')).toBe(false);
	});
});
