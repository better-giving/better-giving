import { eq } from 'drizzle-orm';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createDb } from './client';
import { client } from './database.testing';
import { sqliteResultCode } from './rejection';
import { contact } from './schema';

const db = createDb(client);

/** what `console.error` prints of the error `fn` fails with, and the error. */
async function logged(fn: () => Promise<unknown>): Promise<{ error: unknown; text: string }> {
	try {
		await fn();
	} catch (error) {
		return { error, text: inspect(error, { depth: null, showHidden: true }) };
	}
	throw new Error('expected the database to refuse this statement, but it succeeded');
}

const DONOR = {
	id: 'donor-1',
	kind: 'individual',
	displayName: 'Ada Lovelace',
	primaryEmail: 'ada@example.org'
} as const;

describe('the error a failed statement leaves', () => {
	it('names the statement and the database’s own reason, and none of the values', async () => {
		await db.insert(contact).values(DONOR);

		const { error, text } = await logged(() => db.insert(contact).values(DONOR));

		expect(sqliteResultCode(error)).toMatch(/^SQLITE_CONSTRAINT_/);
		expect(text).toContain('insert into "contact"');
		expect(text).not.toContain('Ada Lovelace');
		expect(text).not.toContain('ada@example.org');
	});

	it('names none where several statements go as one batch', async () => {
		const { error, text } = await logged(() =>
			db.batch([db.insert(contact).values(DONOR), db.insert(contact).values(DONOR)])
		);

		expect(sqliteResultCode(error)).toMatch(/^SQLITE_CONSTRAINT_/);
		expect(text).not.toContain('Ada Lovelace');
	});

	it('still hands the statement its values', async () => {
		await db.insert(contact).values({ ...DONOR, id: 'donor-2', primaryEmail: 'a@example.org' });

		const found = await db.select().from(contact).where(eq(contact.id, 'donor-2'));

		expect(found).toMatchObject([{ displayName: 'Ada Lovelace' }]);
	});
});
