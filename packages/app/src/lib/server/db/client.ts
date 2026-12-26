import type { Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema';

export { openDatabase } from './open';

/**
 * the handle every consumer types against — declared, not inferred.
 *
 * inferring it (`ReturnType<typeof createDb>`) resolves to
 * `LibSQLDatabase<typeof schema> & { $client: Client }`, which would put `db.$client` and an
 * autocompleting `db.transaction()` at every call site. both are wrong for this project. the write
 * path is `batch()` and nothing else: it is the one atomic primitive every flavor of this app has
 * (D1 has no interactive transaction), so the ledger's writes stay the same call wherever the
 * migrations run. and the client ./open.ts opens holds one connection, which an open `transaction()` would
 * hold for as long as its callback awaits — every other request waiting behind it. `Omit` removes
 * both, leaving `batch()` as the only way to write more than one row together. both are compile
 * errors now:
 *
 *   db.transaction(...)  ->  Property 'transaction' does not exist
 *   db.$client           ->  Property '$client' does not exist
 *
 * `batch()` being atomic is not taken on faith: `../ledger/posting.db.spec.ts` fails a statement
 * mid-batch against a real libSQL file and asserts the earlier rows are gone.
 */
export type Db = Omit<LibSQLDatabase<typeof schema>, 'transaction' | '$client'>;

/**
 * with ./open.ts, the only modules that know which driver sits under the schema: libSQL on a local
 * `file:` URL. ./open.ts opens the client and this re-exports it; it is a module of its own so that
 * `pnpm db:migrate` can run it under plain node, which cannot resolve the extensionless imports
 * under ./schema.ts.
 *
 * nothing here is a module-scope singleton. the server entry opens one client when the process
 * starts and hands it down, and the drizzle instance is built per request:
 *
 *   const db = createDb(client);
 *
 * migrations are never an app-boot side effect — `pnpm db:migrate` (./migrate.ts) runs them ahead
 * of the server, and nothing here applies one.
 */
export function createDb(client: Client): Db {
	const db = drizzle(client, { schema });
	withholdValues((db as unknown as { session: PreparingSession }).session);
	return db;
}

/**
 * the part of drizzle's session and prepared query that {@link withholdValues} reaches. its types
 * leave out `db.session` and `queryWithCache`.
 */
type PreparingSession = { prepareQuery(...args: unknown[]): RunsQuery };
type RunsQuery = {
	queryWithCache<T>(text: string, params: unknown[], query: () => Promise<T>): Promise<T>;
};

/**
 * keeps the values a statement was given out of the error it fails with.
 *
 * drizzle writes them into that error's message and its `params`, and callers log the error whole,
 * so a donor's name or a credential would reach the log. the statement's text and the driver's
 * error, as `cause`, stay. drizzle hands the values to `queryWithCache` for that error and for a
 * query cache's key, and no cache is configured here; the statement itself runs with its own copy.
 * `batch()` fails with the driver's error alone, which holds none.
 */
function withholdValues(session: PreparingSession): void {
	const prepareQuery = session.prepareQuery.bind(session);
	session.prepareQuery = (...args) => {
		const prepared = prepareQuery(...args);
		const queryWithCache = prepared.queryWithCache.bind(prepared);
		prepared.queryWithCache = (text, _params, query) => queryWithCache(text, [], query);
		return prepared;
	};
}
