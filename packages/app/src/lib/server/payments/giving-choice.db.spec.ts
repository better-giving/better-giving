import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { all, client, run, stmt } from '../db/database.testing';
import { rejectionCode } from '../db/rejection.testing';
import { readGivingChoice, saveGivingChoice } from './giving-choice';

// the payment methods and cadences a hosted site's operator lets donors pick, against a real
// database (AGENTS.md -> Tests).

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from giving_choice'));
});

describe('readGivingChoice', () => {
	it('reads null, narrowing nothing, before the operator has saved a choice', async () => {
		expect(await readGivingChoice(db)).toBeNull();
	});
});

describe('saveGivingChoice', () => {
	it('reads back what was saved, each list in vocabulary order whatever order it came in', async () => {
		await saveGivingChoice(db, {
			paymentMethods: ['crypto', 'card', 'paypal'],
			frequencies: ['yearly', 'one_time']
		});
		expect(await readGivingChoice(db)).toEqual({
			paymentMethods: ['card', 'paypal', 'crypto'],
			frequencies: ['one_time', 'yearly']
		});
	});

	it('keeps one row across two saves, and the second save wins', async () => {
		await saveGivingChoice(db, { paymentMethods: ['card'], frequencies: ['one_time'] });
		await saveGivingChoice(db, { paymentMethods: ['ach', 'daf'], frequencies: ['monthly'] });
		expect(await all(stmt('select id from giving_choice'))).toEqual([{ id: 'giving_choice' }]);
		expect(await readGivingChoice(db)).toEqual({
			paymentMethods: ['ach', 'daf'],
			frequencies: ['monthly']
		});
	});

	it.each([
		['payment methods', { paymentMethods: [], frequencies: ['one_time'] as const }],
		['cadences', { paymentMethods: ['card'] as const, frequencies: [] }]
	])('refuses an empty list of %s and leaves the saved choice alone', async (_, choice) => {
		await saveGivingChoice(db, { paymentMethods: ['venmo'], frequencies: ['yearly'] });
		await expect(saveGivingChoice(db, choice)).rejects.toThrow(/at least one member/);
		expect(await readGivingChoice(db)).toEqual({
			paymentMethods: ['venmo'],
			frequencies: ['yearly']
		});
	});
});

const insertRaw = (paymentMethods: string, frequencies: string, id = 'giving_choice') =>
	run(
		stmt(
			'insert into giving_choice (id, payment_methods, frequencies, updated_at) values (?, ?, ?, 0)',
			id,
			paymentMethods,
			frequencies
		)
	);

describe('the giving_choice row', () => {
	it('is refused under any id but giving_choice, so there is never a second row', async () => {
		const chain = await rejectionCode(() => insertRaw('["card"]', '["one_time"]', 'other'));
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain('giving_choice_id_check');
	});

	it.each([
		['an empty array', '[]'],
		['a JSON object', '{"card":true}'],
		['a bare string', '"card"'],
		['text that is not JSON', 'card']
	])('refuses %s in either list', async (_, bad) => {
		const methods = await rejectionCode(() => insertRaw(bad, '["one_time"]'));
		expect(methods).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(methods).toContain('giving_choice_payment_methods_array_check');
		const frequencies = await rejectionCode(() => insertRaw('["card"]', bad));
		expect(frequencies).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(frequencies).toContain('giving_choice_frequencies_array_check');
	});
});

describe('reading a stored row', () => {
	it('drops strings it does not know and keeps the rest', async () => {
		await insertRaw('["cheque","paypal","card","card"]', '["weekly","monthly"]');
		expect(await readGivingChoice(db)).toEqual({
			paymentMethods: ['card', 'paypal'],
			frequencies: ['monthly']
		});
	});

	it.each([
		['payment methods', '["stock","ira_qcd"]', '["monthly"]'],
		['cadences', '["card"]', '["weekly",7]']
	])('reads null, narrowing nothing, when no stored %s are known', async (_, methods, freqs) => {
		await insertRaw(methods, freqs);
		expect(await readGivingChoice(db)).toBeNull();
	});
});
