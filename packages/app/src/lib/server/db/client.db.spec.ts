import { inspect } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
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
	beforeAll(async () => {
		await db.insert(contact).values(DONOR);
	});

	it('names the statement and the database’s own reason, and none of the values', async () => {
		const { error, text } = await logged(() => db.insert(contact).values(DONOR));

		expect(sqliteResultCode(error)).toMatch(/^SQLITE_CONSTRAINT_/);
		expect(text).toContain('insert into "contact"');
		expect(text).not.toContain('Ada Lovelace');
		expect(text).not.toContain('ada@example.org');
	});

	it('names none where a select or a write read back fails', async () => {
		const selected = await logged(() =>
			db
				.select({ id: sql`json_extract(${contact.displayName}, '$.x')` })
				.from(contact)
				.where(eq(contact.primaryEmail, DONOR.primaryEmail))
		);
		const returned = await logged(() => db.insert(contact).values(DONOR).returning());

		expect(selected.text).toContain('from "contact"');
		expect(selected.text).not.toContain('ada@example.org');
		expect(returned.text).toContain('returning');
		expect(returned.text).not.toContain('Ada Lovelace');
		expect(returned.text).not.toContain('ada@example.org');
	});

	// a batch's error comes from the driver, which leaves the values out by itself today.
	it('names none where several statements go as one batch', async () => {
		const { error, text } = await logged(() =>
			db.batch([db.insert(contact).values(DONOR), db.insert(contact).values(DONOR)])
		);

		expect(sqliteResultCode(error)).toMatch(/^SQLITE_CONSTRAINT_/);
		expect(text).not.toContain('Ada Lovelace');
	});
});
