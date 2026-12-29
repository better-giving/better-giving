import { beforeAll, beforeEach, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { DONATION_EXPORT_BATCH } from '$lib/server/donations/queries';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { signInAsDeployer } from '../staff-session.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as giftsExport from './_app.admin.donations.export_.gifts';

// the gifts list's file, through the chain the deployment serves it under: which gifts it holds and
// who may have it. what a row says is `$lib/server/donations/gifts-file.spec.ts`'s.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

const PASSWORD = 'a-long-enough-password';

const DONOR = '019fb300-0000-7000-8000-000000000001';

let db: Db;
let request: RouteRequester;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	const bindings = await finishSetup(PASSWORD);
	const mounted = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/donations/export/gifts', module: giftsExport }
	]);
	request = (incoming, options) => mounted(incoming, { env: bindings, ...options });
	session = await signInAsDeployer(db, { env: bindings, password: PASSWORD, origin: ORIGIN });
});

beforeEach(async () => {
	for (const table of ['payment', 'donation', 'contact']) await run(stmt(`delete from ${table}`));
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
			 values (?, 'individual', 'Ada Okafor', '{}', 0, 0)`,
			DONOR
		)
	);
});

/** the nth gift's id. */
const giftId = (n: number) => `019fb300-0000-7000-8000-${String(n).padStart(12, '0')}`;

/** gifts `from` up to `to`, each received a minute after the one before it and paid by `method`. */
async function gifts(from: number, to: number, method: string): Promise<string[]> {
	const nth = `with recursive nth(n) as (select ${from} union all select n + 1 from nth where n < ${to - 1})`;
	const id = (first: number) => `printf('019fb300-0000-7000-8000-%012d', n + ${first})`;
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, received_at, created_at)
			 ${nth} select ${id(0)}, ?, 12345, 'USD', n * 60000, 0 from nth`,
			DONOR
		)
	);
	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
			                      occurred_at, created_at)
			 ${nth} select ${id(100_000)}, ${id(0)}, 12345, 'USD', 'inbound', ?, 'succeeded', 0, 0 from nth`,
			method
		)
	);
	return Array.from({ length: to - from }, (_, i) => giftId(from + i));
}

/** the file asked for under `search`, as `cookie`. */
const download = (search = '', cookie = session) =>
	request(new Request(`${ORIGIN}/admin/donations/export/gifts${search}`, { headers: { cookie } }));

/** the id each row of a file opens with, the headings left out. */
const idsIn = (csv: string) =>
	csv
		.split('\r\n')
		.slice(1, -1)
		.map((row) => row.split(',')[0]);

it('holds every gift the filters keep, past one batch', async () => {
	const past = DONATION_EXPORT_BATCH + 2;
	const kept = await gifts(0, past, 'card');
	await gifts(past, past + 1, 'cash');

	const response = await download('?method=card');

	expect(response.status).toBe(200);
	expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
	expect(response.headers.get('content-disposition')).toBe('attachment; filename="gifts.csv"');
	expect(idsIn(await response.text())).toEqual(kept.reverse());
});

it('gives nobody signed out a file', async () => {
	await gifts(0, 1, 'card');

	const response = await download('', '');

	expect(response.status).toBe(303);
	expect(await response.text()).not.toContain('Ada Okafor');
});

it('writes each gift’s own donor name when two people share one contact', async () => {
	const [aliceGift, bobGift] = await gifts(0, 2, 'card');
	await run(stmt(`update contact set display_name = 'Alice Smith' where id = ?`, DONOR));
	await run(stmt(`update donation set donor_name = 'Alice Smith' where id = ?`, aliceGift ?? ''));
	await run(stmt(`update donation set donor_name = 'Bob Smith' where id = ?`, bobGift ?? ''));

	const response = await download();
	const [header = '', ...rest] = (await response.text()).slice(1).split('\r\n');
	const rows = rest.filter(Boolean);
	const donorNameColumn = header.split(',').indexOf('donor name');

	expect(donorNameColumn).toBeGreaterThan(-1);
	expect(rows.find((row) => row.startsWith(`${bobGift},`))?.split(',')[donorNameColumn]).toBe(
		'Bob Smith'
	);
	expect(rows.find((row) => row.startsWith(`${aliceGift},`))?.split(',')[donorNameColumn]).toBe(
		'Alice Smith'
	);
});
