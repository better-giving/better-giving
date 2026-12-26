import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { client, first, run, stmt } from '../db/database.testing';
import { rejectionCode } from '../db/rejection.testing';
import { readGivingChoice, saveGivingChoice } from './giving-choice';

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from giving_choice'));
});

describe('the site’s choice', () => {
	it('is none until one is saved, then the last one saved, in its order', async () => {
		expect(await readGivingChoice(db)).toBeNull();

		await saveGivingChoice(db, { paymentMethods: ['card'], frequencies: ['one_time'] });
		const last = {
			paymentMethods: ['paypal', 'daf', 'card'],
			frequencies: ['one_time', 'monthly']
		} as const;
		await saveGivingChoice(db, last);

		expect(await readGivingChoice(db)).toEqual(last);
		expect(await first(stmt('select count(*) as rows from giving_choice'))).toEqual({ rows: 1 });
	});

	it.each([
		['method', { paymentMethods: [], frequencies: ['one_time'] }],
		['frequency', { paymentMethods: ['card'], frequencies: [] }]
	] as const)('is never saved with no %s', async (_, choice) => {
		expect(await rejectionCode(() => saveGivingChoice(db, choice))).toContain(
			'SQLITE_CONSTRAINT_CHECK'
		);
		expect(await readGivingChoice(db)).toBeNull();
	});
});
