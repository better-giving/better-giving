import { beforeAll, describe, expect, it } from 'vitest';
import { run, first, all, stmt } from '../db/database.testing';

// the five tribute columns on `donation`, read off the applied migrations rather than off
// schema.ts.
//
// they constrain nothing, which is a claim rather than an omission: the vocabulary, the pairings
// and the bounds are the app's own two parse boundaries — `parseTribute` in
// ../donations/quote-input.ts and `tributeOf` in ../donations/collect.ts — and a test asserting the
// database refuses none of it is what stops the next reader assuming otherwise. nothing can be
// added to them cheaply either: `donation` has children (`line_item`, `payment`), so a CHECK on any
// of the five is a rebuild whose `DROP TABLE donation` the database refuses.
//
// column order is the other half. rule 1 in ./schema.ts is about where a column is appended, and a
// column inserted anywhere but the end is the silent rebuild — so the position is read here rather
// than trusted to have stayed put.

const CONTACT_ID = '019fb200-0000-7000-8000-000000000001';
const PLAIN_ID = '019fb200-0000-7000-8000-000000000002';
const TRIBUTE_ID = '019fb200-0000-7000-8000-000000000003';
const NULL_MESSAGE_ID = '019fb200-0000-7000-8000-000000000004';
const MESSAGE_ID = '019fb200-0000-7000-8000-000000000005';
const EMPTY_MESSAGE_ID = '019fb200-0000-7000-8000-000000000006';

const insertDonation = (id: string, columns = '', values = '') =>
	stmt(
		`insert into donation (id, contact_id, total_minor, currency, received_at, created_at${columns})
		 values (?, ?, 10000, 'USD', 0, 0${values})`,
		id,
		CONTACT_ID
	);

beforeAll(async () => {
	await run(
		stmt(
			`insert into contact (id, kind, display_name, created_at, updated_at)
		 values (?, 'individual', 'Tribute Donor', 0, 0)`,
			CONTACT_ID
		)
	);
});

/** every column on `donation`, in the order sqlite holds them. */
async function donationColumns() {
	return all<{ name: string; type: string; required: number; fallback: string | null }>(
		stmt(
			"select name, type, `notnull` as required, dflt_value as fallback from pragma_table_info('donation')"
		)
	);
}

const TRIBUTE_COLUMNS = [
	'tribute_kind',
	'tribute_honoree',
	'tribute_notify_name',
	'tribute_notify_email',
	'tribute_notified_at'
] as const;

describe('the tribute columns on `donation`', () => {
	it('appends all five after `recurring_id`, contiguously and in order', async () => {
		// read from where `recurring_id` sits rather than from the end of the table: `program_id`
		// sits after them and every later column lands there too — rule 1 in ./schema.ts admits no
		// other position.
		const names = (await donationColumns()).map((c) => c.name);
		const start = names.indexOf('recurring_id');

		expect(names.slice(start, start + 6)).toEqual(['recurring_id', ...TRIBUTE_COLUMNS]);
	});

	it('leaves every one of them nullable and without a default', async () => {
		// what says "no tribute" about a gift that carries none, and what keeps every writer of this
		// table from having to name any of the five.
		const columns = await donationColumns();
		for (const name of TRIBUTE_COLUMNS) {
			const column = columns.find((c) => c.name === name);
			expect(column, name).toMatchObject({ required: 0, fallback: null });
		}
	});

	it('types the four strings TEXT and the stamp INTEGER', async () => {
		// `tribute_notified_at` is unix milliseconds like every other `_at` column, and STRICT is
		// what turns that INTEGER from an affinity into a constraint (./strict.db.spec.ts).
		// sqlite reports a STRICT column's type uppercased, whatever the migration typed.
		const columns = await donationColumns();
		const typeOf = (name: string) => columns.find((c) => c.name === name)?.type;

		expect(TRIBUTE_COLUMNS.slice(0, 4).map(typeOf)).toEqual(['TEXT', 'TEXT', 'TEXT', 'TEXT']);
		expect(typeOf('tribute_notified_at')).toBe('INTEGER');
	});

	it('writes null into all five for a gift that carries no tribute', async () => {
		await run(insertDonation(PLAIN_ID));

		const row = await first(
			stmt(`select ${TRIBUTE_COLUMNS.join(', ')} from donation where id = ?`, PLAIN_ID)
		);
		expect(Object.values(row ?? {})).toEqual([null, null, null, null, null]);
	});

	it('accepts a `tribute_kind` that is not one of the two, so the parse boundary is the guard', async () => {
		// the departure from the `enums ->` rule at the top of ./schema.ts, asserted rather than
		// described: a CHECK here would be a rebuild of a table with children, so the two parse
		// boundaries named in the header are the only thing between a request and this column. a future
		// change that adds the constraint after all turns this red, which is the point — it is a
		// rebuild, and rebuilds are read before they ship (CONTRIBUTING.md -> Migrations).
		await run(
			insertDonation(
				TRIBUTE_ID,
				', tribute_kind, tribute_honoree, tribute_notify_email',
				", 'in loving memory of', '', 'not an address'"
			)
		);

		const row = await first<{ k: string }>(
			stmt('select tribute_kind as k from donation where id = ?', TRIBUTE_ID)
		);
		expect(row?.k).toBe('in loving memory of');
	});
});

describe('the `tribute_notify_message` column on `donation`', () => {
	it('appends it after `donor_name`, keeping rule 1’s order', async () => {
		const names = (await donationColumns()).map((c) => c.name);
		const after = names.indexOf('donor_name');

		expect(after).toBeGreaterThan(-1);
		expect(names[after + 1]).toBe('tribute_notify_message');
	});

	it('types it TEXT', async () => {
		const column = (await donationColumns()).find((c) => c.name === 'tribute_notify_message');
		expect(column?.type).toBe('TEXT');
	});

	it('writes null when omitted', async () => {
		await run(insertDonation(NULL_MESSAGE_ID));

		const row = await first<{ tribute_notify_message: string | null }>(
			stmt('select tribute_notify_message from donation where id = ?', NULL_MESSAGE_ID)
		);
		expect(row).toEqual({ tribute_notify_message: null });
	});

	it('accepts a message with no tribute or notify address, and an empty string, so the parse boundary is the guard', async () => {
		await run(
			insertDonation(MESSAGE_ID, ', tribute_notify_message', ", 'Thinking of you always.'")
		);
		await run(insertDonation(EMPTY_MESSAGE_ID, ', tribute_notify_message', ", ''"));

		const rows = await all<{ id: string; tribute_notify_message: string | null }>(
			stmt(
				'select id, tribute_notify_message from donation where id in (?, ?) order by id',
				MESSAGE_ID,
				EMPTY_MESSAGE_ID
			)
		);
		expect(rows).toEqual([
			{ id: MESSAGE_ID, tribute_notify_message: 'Thinking of you always.' },
			{ id: EMPTY_MESSAGE_ID, tribute_notify_message: '' }
		]);
	});
});

describe('the `tribute_notify_message` column on `pledge`', () => {
	const PLEDGE_FORM_ID = 'frm_tributepledge01';
	const PLEDGE_ID = '019fb200-0000-7000-8000-000000000007';

	async function pledgeColumns() {
		return all<{ name: string; type: string; required: number; fallback: string | null }>(
			stmt(
				"select name, type, `notnull` as required, dflt_value as fallback from pragma_table_info('pledge')"
			)
		);
	}

	it('appends it after `donor_name` as nullable TEXT', async () => {
		const columns = await pledgeColumns();
		const after = columns.findIndex((c) => c.name === 'donor_name');
		const column = columns[after + 1];

		expect(after).toBeGreaterThan(-1);
		expect(column).toMatchObject({
			name: 'tribute_notify_message',
			type: 'TEXT',
			required: 0,
			fallback: null
		});
	});

	it('writes null when omitted', async () => {
		const account = await first<{ id: string }>(
			stmt(`select id from account where is_postable = 1 and code = '4110'`)
		);
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
				                   suggested_amounts, allowed_origins, created_at, updated_at)
				 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[2500]', '["https://acme.org"]', 0, 0)`,
				PLEDGE_FORM_ID,
				account?.id ?? ''
			)
		);
		await run(
			stmt(
				`insert into pledge (id, method, contact_id, currency, reference, ticker, shares_millionths, form_id, created_at)
				 values (?, 'stock', ?, 'USD', 'CFCP-AAPL-7Q2D', 'AAPL', 1000000, ?, 0)`,
				PLEDGE_ID,
				CONTACT_ID,
				PLEDGE_FORM_ID
			)
		);

		const row = await first<{ tribute_notify_message: string | null }>(
			stmt('select tribute_notify_message from pledge where id = ?', PLEDGE_ID)
		);
		expect(row).toEqual({ tribute_notify_message: null });
	});
});
