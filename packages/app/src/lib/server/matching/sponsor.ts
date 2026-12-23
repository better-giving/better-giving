import { type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import type { MatchSponsor } from '../email/match';

// whether a fiscal sponsor received a gift, which decides who an employer match is filed for.
//
// here the nonprofit receives every gift, so no gift has one. a deployment whose gifts a sponsor
// receives answers both from its own rows, and the pack, the reminder and the gift page then name
// the sponsor.

/** the sponsor that received the gift `donationId`, or `null` where the nonprofit did. */
export async function readMatchSponsor(_db: Db, _donationId: string): Promise<MatchSponsor | null> {
	return null;
}

/** a `gift_match` row whose gift a sponsor received, as a condition on a query over that table. */
export function sponsored(_db: Db): SQL {
	return sql`0`;
}
