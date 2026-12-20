import { eq, max, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { Db } from '../db/client';
import { type TickerKind, ticker } from '../db/schema';

// the stock step's ticker list: every symbol the SEC's two public files name, stored here so a
// donor's search never reaches sec.gov. the job that fetches the files hands the whole list to
// `replaceTickers`; a donor's typing runs `searchTickers`, and a stock pledge's ticker is checked by
// `tickerListed`. `ticker` in ../db/schema.ts argues the table, and
// migrations/0043_stock_tickers.sql the full-text table beside it.

export type TickerRow = {
	/** uppercase, class shares in the SEC's dash form: `BRK-B`. */
	readonly symbol: string;
	/** null on a fund: company_tickers_mf.json names none. */
	readonly name: string | null;
	readonly exchange: string | null;
	readonly kind: TickerKind;
};

/**
 * rows a statement carries, as one JSON text bound to it. the bound-value count does not depend on
 * it: a statement binds that one text however many rows ride in it, so the count stays fixed as
 * the list grows (`inPage` in ../db/id-set.ts; pinned by 'binds at most 100 values in a statement,
 * however long the list' in ./tickers.db.spec.ts). the 1,000 caps how large that one text grows,
 * and how much one statement writes, as the list grows.
 */
const ROWS_PER_STATEMENT = 1_000;

const blankToNull = (text: string | null): string | null => text?.trim() || null;

/** each symbol once, trimmed and uppercased, its first listing kept; a blank symbol is dropped. */
export function listedOnce(rows: readonly TickerRow[]): TickerRow[] {
	const bySymbol = new Map<string, TickerRow>();
	for (const row of rows) {
		const symbol = row.symbol.trim().toUpperCase();
		if (symbol === '' || bySymbol.has(symbol)) continue;
		bySymbol.set(symbol, {
			symbol,
			name: blankToNull(row.name),
			exchange: blankToNull(row.exchange),
			kind: row.kind
		});
	}
	return [...bySymbol.values()];
}

/**
 * makes the list `rows`, writing only what differs from the list held: a symbol not held is
 * inserted, one whose name, exchange or kind changed is updated, one the rows no longer name is
 * deleted, and every other row is left as it is, `replaced_at` included. all of it goes in one
 * `batch()`: a search sees the old list or the new one, never part of either, and a row the table
 * refuses leaves the old list as it was. a list equal to the one held writes nothing.
 *
 * the rows may be the SEC's files as parsed. a symbol is trimmed and uppercased (the fund file
 * writes some in lowercase), a blank one is skipped, and a symbol listed twice keeps its first row,
 * so pass the exchange file's rows before the fund file's and a ticker on both keeps its name.
 * a list with no symbol left in it throws a `RangeError` and replaces nothing, so a fetch that
 * parsed to nothing cannot empty the stock step.
 *
 * each statement carries `ROWS_PER_STATEMENT` rows or fewer as one JSON text, so no statement binds
 * more than two values.
 */
export async function replaceTickers(
	db: Db,
	rows: readonly TickerRow[],
	now: Date = new Date()
): Promise<void> {
	const listed = listedOnce(rows);
	if (listed.length === 0)
		throw new RangeError('a ticker list with no symbol in it replaces nothing');
	const held = new Map(
		(await db.select(listedColumns).from(ticker)).map((row) => [row.symbol, row] as const)
	);
	const differing: TickerRow[] = [];
	for (const row of listed) {
		const was = held.get(row.symbol);
		if (was?.name !== row.name || was.exchange !== row.exchange || was.kind !== row.kind)
			differing.push(row);
		held.delete(row.symbol);
	}
	const removed = [...held.keys()];
	const writes: BatchItem<'sqlite'>[] = [];
	for (const chunk of inChunks(removed)) {
		const symbols = JSON.stringify(chunk);
		writes.push(
			db.run(
				sql`delete from ticker_name where symbol in (select value from json_each(${symbols}))`
			),
			db.run(sql`delete from ticker where symbol in (select value from json_each(${symbols}))`)
		);
	}
	// the read above is outside the batch, so a run that overlaps another may find its rows already
	// written: the upsert updates only a row that still differs, and the full-text rows are deleted
	// before they are written, since ticker_name (FTS5) has no key to refuse a second copy.
	// `where true` is SQLite's rule for an upsert on a SELECT (https://sqlite.org/lang_upsert.html).
	for (const chunk of inChunks(differing)) {
		const json = JSON.stringify(chunk);
		writes.push(
			db.run(
				sql`delete from ticker_name where symbol in (select ${symbolOf} from json_each(${json}) as j)`
			),
			db.run(sql`
				insert into ticker (symbol, name, exchange, kind, replaced_at)
				select ${symbolOf}, ${fieldOf('name')}, ${fieldOf('exchange')}, ${fieldOf('kind')}, ${now.getTime()}
				from json_each(${json}) as j
				where true
				on conflict (symbol) do update set name = excluded.name, exchange = excluded.exchange,
					kind = excluded.kind, replaced_at = excluded.replaced_at
				where ticker.name is not excluded.name or ticker.exchange is not excluded.exchange
					or ticker.kind is not excluded.kind
			`),
			indexNames(db, json)
		);
	}
	const [first, ...rest] = writes;
	if (first !== undefined) await db.batch([first, ...rest]);
}

const listedColumns = {
	symbol: ticker.symbol,
	name: ticker.name,
	exchange: ticker.exchange,
	kind: ticker.kind
};

const symbolOf = sql.raw(`json_extract(j.value, '$.symbol')`);
const fieldOf = (field: string) => sql.raw(`json_extract(j.value, '$.${field}')`);

/** the full-text rows of the named companies in `json`, a list of rows as `ROWS_PER_STATEMENT` carries them. */
function indexNames(db: Db, json: string): BatchItem<'sqlite'> {
	return db.run(sql`
		insert into ticker_name (name, symbol)
		select ${fieldOf('name')}, ${symbolOf} from json_each(${json}) as j
		where ${fieldOf('name')} is not null
	`);
}

function* inChunks<Item>(items: readonly Item[]): Generator<readonly Item[]> {
	for (let at = 0; at < items.length; at += ROWS_PER_STATEMENT)
		yield items.slice(at, at + ROWS_PER_STATEMENT);
}

/**
 * at most `limit` tickers for what a donor typed, case-insensitive, each once at its best rank:
 * the exact symbol, then symbols starting with the query (shortest first), then companies with a
 * word of their name starting with it (FTS5's bm25 order). a dot or slash in a symbol reads as the
 * SEC's dash, so `BRK.B` finds `BRK-B`.
 *
 * the query is text, never a pattern: no LIKE runs, and the name search quotes it whole as one FTS5
 * phrase, so `OR`, `NEAR`, `*` and `-` are words. punctuation inside the phrase is a word break, as
 * it is in the indexed names: `coca-cola` finds `Coca Cola`.
 *
 * `limit` is a whole number above zero; anything else throws a `RangeError`, since sqlite reads a
 * negative `LIMIT` as none at all.
 */
export async function searchTickers(db: Db, query: string, limit: number): Promise<TickerRow[]> {
	if (!Number.isInteger(limit) || limit < 1) {
		throw new RangeError(`a ticker search limit is a whole number above zero, not ${limit}`);
	}
	const typed = query.trim();
	if (typed === '') return [];
	const symbol = asSecSymbol(typed);
	const phrase = `"${typed.replaceAll('"', '""')}"*`;
	// the prefix is a range on the primary key, the shape the planner searches an index by. its upper
	// bound is the query followed by U+10FFFF, which sorts after every character a symbol can hold.
	return db.all<TickerRow>(sql`
		select t.symbol, t.name, t.exchange, t.kind
		from (
			select symbol, tier, pos, row_number() over (partition by symbol order by tier, pos) as nth
			from (
				select symbol, 0 as tier, 0 as pos from ticker where symbol = ${symbol}
				union all
				select symbol, 1, row_number() over (order by length(symbol), symbol) from (
					select symbol from ticker
					where symbol > ${symbol} and symbol < ${symbol} || char(1114111)
					order by length(symbol), symbol
					limit ${limit}
				)
				union all
				select symbol, 2, row_number() over (order by rank, symbol) from (
					select symbol, rank from ticker_name
					where ticker_name match ${phrase}
					order by rank, symbol
					limit ${limit}
				)
			)
		) as hit
		join ticker as t on t.symbol = hit.symbol
		where hit.nth = 1
		order by hit.tier, hit.pos
		limit ${limit}
	`);
}

/** typed text spelled as the list stores a symbol: uppercase, a dot or slash as the SEC's dash. */
export function asSecSymbol(typed: string): string {
	return typed.toUpperCase().replace(/[./]/g, '-');
}

/**
 * whether the list holds this symbol, spelled exactly as it is stored: uppercase, class shares
 * with the SEC's dash. a stock pledge is refused on a symbol it does not hold.
 */
export async function tickerListed(db: Db, symbol: string): Promise<boolean> {
	const [row] = await db
		.select({ symbol: ticker.symbol })
		.from(ticker)
		.where(eq(ticker.symbol, symbol))
		.limit(1);
	return row !== undefined;
}

/** how many tickers the list the database holds names: 0 before any list has been stored. */
export async function tickersHeld(db: Db): Promise<number> {
	return db.$count(ticker);
}

/**
 * when the newest row of the list the database holds was written, or null before any list has been.
 * a row `replaceTickers` finds unchanged keeps its stamp, and a run that only removes symbols writes
 * none, so this is the last time a row was inserted or updated, not the last time the list was
 * fetched.
 */
export async function tickersNewestAt(db: Db): Promise<Date | null> {
	const [row] = await db.select({ at: max(ticker.replacedAt) }).from(ticker);
	return row?.at ?? null;
}

/**
 * the stamp of one row of the list the database holds, or null before any list has been stored.
 * every caller asks only whether a list is stored: after `replaceTickers` leaves unchanged rows
 * alone the stamps differ, so use `tickersNewestAt` for the age of the list.
 */
export async function tickersReplacedAt(db: Db): Promise<Date | null> {
	return tickersReplacedAtOf(await tickersReplacedAtStatement(db));
}

/**
 * `tickersReplacedAt`'s select as a statement, for a caller reading it inside its own `batch()`
 * (../forms/published-config.ts); `tickersReplacedAtOf` turns the rows it returns into the same
 * answer.
 */
export function tickersReplacedAtStatement(db: Db) {
	return db.select({ replacedAt: ticker.replacedAt }).from(ticker).limit(1);
}

/** `tickersReplacedAt`'s answer off the rows `tickersReplacedAtStatement` returned. */
export function tickersReplacedAtOf(rows: readonly { readonly replacedAt: Date }[]): Date | null {
	return rows[0]?.replacedAt ?? null;
}
