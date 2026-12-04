import { sql } from 'drizzle-orm';
import { connectorRelease } from '$lib/server/connector/surface';
import type { Db } from '$lib/server/db/client';
import { database } from '../context';
import type { Route } from './+types/ready';

// what a hosting layer asks a deployment before it sends traffic or stages an upgrade: which build
// is running and which migration the database has recorded last. it is unauthenticated because the
// caller holds no session, and it answers those two facts and nothing else — no row, no count, no
// configuration value. both are deployment facts a stranger can read: the version is the release
// `/connector/v1/hello` already answers without a key, and the migration is a filename from
// `packages/app/migrations`, a name the repository's own history publishes, so it says only which
// release's schema the database is on.
//
// `migration` is `null` where the database holds no recorded migration, and also where the read
// itself fails, and the answer is still a 200 with the version: the process answered, so a caller
// that sees `null` knows the database is not migrated or not readable and a caller that sees no
// answer knows the process is down. a failed read is not logged, since a probe asks every few
// seconds and one unreadable file would fill the log with the same line; the request that needs the
// database reports it.

/**
 * the name of the migration `pnpm db:migrate` recorded last (`$lib/server/db/migrate.ts`), or null
 * for none.
 */
async function newestMigration(db: Db): Promise<string | null> {
	try {
		const rows = await db.all<{ name: string }>(
			sql`select name from d1_migrations order by id desc limit 1`
		);
		const [row] = rows;
		return typeof row?.name === 'string' ? row.name : null;
	} catch {
		return null;
	}
}

export async function loader({ context }: Route.LoaderArgs): Promise<Response> {
	return Response.json(
		{ version: connectorRelease(), migration: await newestMigration(context.get(database)) },
		{ headers: { 'cache-control': 'no-store' } }
	);
}
