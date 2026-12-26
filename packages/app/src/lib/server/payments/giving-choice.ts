import type { GivingChoice } from '../../forms/giving-choice';
import type { Db } from '../db/client';
import { givingChoice } from '../db/schema';
import { decodeGivingChoice, encodeGivingChoice } from '../forms/form-json';

// the site's own choice of payment methods and cadences, read and written: a form with none of its
// own follows it, and one that has its own is narrowed by it.
//
// every read and write of `giving_choice` is here, so the table object never leaves this file. the
// database holds each list to a non-empty JSON array (`givingChoice` in ../db/schema.ts); which
// strings in it are known is judged on read (`decodeGivingChoice` in ../forms/form-json.ts).

const ID = 'giving_choice';

/** the site's choice, or null where none is saved: every method and cadence the deployment can take. */
export async function readGivingChoice(db: Db): Promise<GivingChoice | null> {
	return givingChoiceOf(await givingChoiceStatement(db));
}

/**
 * `readGivingChoice`'s select as a statement, for a caller reading it inside its own `batch()`
 * (../forms/published-config.ts); `givingChoiceOf` turns the rows it returns into the same answer.
 */
export function givingChoiceStatement(db: Db) {
	return db.select().from(givingChoice);
}

/** `readGivingChoice`'s answer off the rows `givingChoiceStatement` returned. */
export function givingChoiceOf(
	rows: Awaited<ReturnType<typeof givingChoiceStatement>>
): GivingChoice | null {
	const [row] = rows;
	return row === undefined ? null : decodeGivingChoice(row);
}

/**
 * replace the site's choice — a change on /admin/payments. one upsert on the singleton row, so a
 * first save and a later one are the same statement; drizzle stamps `updated_at` on both.
 *
 * the lists are the caller's to have judged (`choiceProblem` in ../../forms/giving-choice.ts): an
 * empty one reaching here is refused by the database and thrown.
 */
export async function saveGivingChoice(db: Db, choice: GivingChoice): Promise<void> {
	const columns = encodeGivingChoice(choice);
	await db
		.insert(givingChoice)
		.values({ id: ID, ...columns })
		.onConflictDoUpdate({ target: givingChoice.id, set: columns });
}
