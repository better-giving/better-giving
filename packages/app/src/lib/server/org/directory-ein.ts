import type { Client } from '@libsql/client';

// the EIN Chariot's directory finds the organisation by, read for `pnpm setup-webhook:chariot`
// (../../../../scripts/setup-webhook.ts).
//
// raw SQL over the client rather than ./queries.ts, because the script runs under plain node, which
// cannot resolve the extensionless imports under ../db/schema.ts. ./directory-ein.db.spec.ts reads
// it over the row `saveOrgProfile` writes, so the column name here cannot drift from it.

/** the EIN as stored (`XX-XXXXXXX`), or `null` where none is saved. */
export async function readDirectoryEin(client: Client): Promise<string | null> {
	const { rows } = await client.execute("SELECT tax_id FROM org_profile WHERE id = 'default'");
	const ein = rows[0]?.tax_id;
	return typeof ein === 'string' && ein.trim() !== '' ? ein : null;
}
