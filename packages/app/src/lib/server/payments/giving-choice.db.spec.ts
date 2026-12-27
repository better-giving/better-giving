import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chosen } from '../../forms/giving-choice.testing';
import { createDb, type Db } from '../db/client';
import { client, first, run, stmt } from '../db/database.testing';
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

		await saveGivingChoice(db, chosen(['card']));
		const last = chosen(['paypal', 'daf', 'card'], ['one_time', 'monthly']);
		await saveGivingChoice(db, last);

		expect(await readGivingChoice(db)).toEqual(last);
		expect(await first(stmt('select count(*) as rows from giving_choice'))).toEqual({ rows: 1 });
	});
});
