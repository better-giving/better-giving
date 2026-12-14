import {
	HOSTED_FREQUENCIES,
	HOSTED_PAYMENT_METHODS,
	type HostedFrequency,
	type HostedPaymentMethod
} from '../../payments/hosted-payments-form';
import type { Db } from '../db/client';
import { givingChoice } from '../db/schema';

// the payment methods and cadences a hosted site's operator lets donors pick, for every form at
// once, read and written.
//
// every read and write of `giving_choice` is here, so the table object never leaves this file. the
// database holds each list to a non-empty JSON array (`givingChoice` in ../db/schema.ts); which
// strings in it are known is judged here, on read.

const ID = 'giving_choice';

/** what the operator lets donors pick, each list in its vocabulary's order. */
export type GivingChoice = {
	readonly paymentMethods: readonly HostedPaymentMethod[];
	readonly frequencies: readonly HostedFrequency[];
};

function parseList<T extends string>(stored: string, vocabulary: readonly T[]): T[] {
	const members: unknown = JSON.parse(stored);
	return Array.isArray(members) ? vocabulary.filter((known) => members.includes(known)) : [];
}

/**
 * the operator's choice, or null where none narrows: no row saved, or a saved list none of whose
 * members this code still knows. null means donors get every way to give and every cadence the
 * sponsor offers.
 */
export async function readGivingChoice(db: Db): Promise<GivingChoice | null> {
	const [row] = await db.select().from(givingChoice);
	if (!row) return null;
	const paymentMethods = parseList(row.paymentMethods, HOSTED_PAYMENT_METHODS);
	const frequencies = parseList(row.frequencies, HOSTED_FREQUENCIES);
	if (paymentMethods.length === 0 || frequencies.length === 0) return null;
	return { paymentMethods, frequencies };
}

/**
 * replace the operator's choice — the Save on /admin/payments. one upsert on the singleton row, so a
 * first save and a later one are the same statement; drizzle stamps `updated_at` on both.
 *
 * throws on an empty list, before touching the database: the action's parse (`HOSTED_PAYMENTS_INPUT`
 * in ../../payments/hosted-payments-form.ts) refuses one first, so reaching here with one is a bug.
 */
export async function saveGivingChoice(db: Db, choice: GivingChoice): Promise<void> {
	if (choice.paymentMethods.length === 0 || choice.frequencies.length === 0) {
		throw new Error('saveGivingChoice: each list needs at least one member');
	}
	const columns = {
		paymentMethods: JSON.stringify(choice.paymentMethods),
		frequencies: JSON.stringify(choice.frequencies)
	};
	await db
		.insert(givingChoice)
		.values({ id: ID, ...columns })
		.onConflictDoUpdate({ target: givingChoice.id, set: columns });
}
