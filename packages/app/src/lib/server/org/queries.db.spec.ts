import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultCampaign } from '../../page/defaults';
import { createDb, type Db } from '../db/client';
import { type OrgProfile, program } from '../db/schema';
import { stored } from '../images/image.testing';
import { newImageStatements } from '../images/queries';
import { heroShowing, insertPage, SETTINGS } from '../pages/page-row.testing';
import {
	parseOrgDetails,
	parseOrgPage,
	parseOrgProfile,
	parseOrgSocialLinks,
	type OrgProfileFormValues,
	type ParsedOrgProfile
} from './org-input';
import {
	putNewOrgProfileBanner,
	putNewOrgProfileLogo,
	readOrgProfile,
	removeOrgProfileBanner,
	removeOrgProfileLogo,
	saveOrgProfile,
	updateOrgDetails,
	updateOrgPage,
	updateOrgSocialLinks
} from './queries';
import { rejectionCode } from '$lib/server/db/rejection.testing';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// a real database, over the committed migrations — so the singleton check, the
// not-blank CHECKs and `STRICT` are all the deployed ones.
//
// the `org_profile` table object is deliberately not imported here: every drizzle read and write
// of it lives in ./queries.ts, and the probes below reach past drizzle on purpose — a check is
// a property of the database, so the statement that tests it should be the one a
// hand-run statement would send.

/** raised by a check constraint, i.e. not by the type system. */
const SQLITE_CONSTRAINT_CHECK = 'SQLITE_CONSTRAINT_CHECK';

let db: Db;
beforeAll(() => {
	// the request-path constructor, not a fixture: what these tests exercise is what `requestDb`
	// builds for every request (src/request-context.ts).
	db = createDb(client);
});

// storage is isolated per test file, not per test, so rows written by one `it` are visible
// to the next — and this table holds at most one row, so every case would otherwise depend
// on execution order.
beforeEach(async () => {
	await run(stmt('delete from org_profile'));
});

/** parses and saves in one step — the path the settings form action takes. */
async function save(values: OrgProfileFormValues) {
	const result = parseOrgProfile(values, []);
	if (!result.ok) throw new Error(`fixture did not parse: ${JSON.stringify(result.errors)}`);
	return saveOrgProfile(db, result.value satisfies ParsedOrgProfile);
}

/**
 * the five boxes the save refuses blank, and nothing else — the smallest thing `save` accepts.
 *
 * `legal_name`, the three address parts a receipt is printed from, and the EIN no donation form is
 * served without; the other three in `FULL` may be emptied, which is what the cases below use this
 * one to show.
 */
const REQUIRED: OrgProfileFormValues = {
	legal_name: 'Hope Foundation',
	tax_id: '12-3456789',
	address_line1: '12 Kigali Road',
	city: 'Kigali',
	country: 'Rwanda'
};

const FULL: OrgProfileFormValues = {
	legal_name: 'Hope Foundation',
	tax_id: '12-3456789',
	address_line1: '12 Kigali Road',
	address_line2: 'Suite 4',
	city: 'Kigali',
	region: 'Kigali City',
	postal_code: '00000',
	country: 'Rwanda'
};

async function rowCount(): Promise<number> {
	const row = await first<{ n: number }>(stmt('select count(*) as n from org_profile'));
	return row?.n ?? -1;
}

describe('readOrgProfile', () => {
	it('returns null when nothing has been saved', async () => {
		// absent means not set. there is no seeded row precisely so this is answerable — a
		// seeded row of blanks would read as filled in to every caller that asks.
		expect(await readOrgProfile(db)).toBeNull();
	});

	it('returns the saved row', async () => {
		await save(FULL);
		expect(await readOrgProfile(db)).toMatchObject({
			id: 'default',
			legalName: 'Hope Foundation',
			taxId: '12-3456789',
			city: 'Kigali'
		});
	});
});

describe('saveOrgProfile', () => {
	it('inserts the first save and returns the stored row', async () => {
		const row = await save(FULL);
		expect(row).toMatchObject({
			legalName: 'Hope Foundation',
			taxId: '12-3456789',
			addressLine1: '12 Kigali Road',
			addressLine2: 'Suite 4',
			city: 'Kigali',
			region: 'Kigali City',
			postalCode: '00000',
			country: 'Rwanda'
		});
	});

	it('fills id, created_at and updated_at without being told to', async () => {
		const row = await save(FULL);
		expect(row.id).toBe('default');
		expect(row.createdAt).toBeInstanceOf(Date);
		expect(row.updatedAt).toBeInstanceOf(Date);
	});

	it('updates rather than duplicating on the second save', async () => {
		await save(FULL);
		const row = await save({ ...FULL, legal_name: 'Hope Foundation Inc.', city: 'Huye' });
		expect(row.legalName).toBe('Hope Foundation Inc.');
		expect(row.city).toBe('Huye');
		expect(await rowCount()).toBe(1);
	});

	it('clears a field the operator emptied', async () => {
		// the update names every writable column, so a field left blank on the form is
		// written back as null rather than keeping the value it used to have. every column of
		// `FULL` that may be emptied is here — the five in `REQUIRED` are refused blank by the
		// parser, so a save can never be the thing that clears one.
		await save(FULL);
		const row = await save(REQUIRED);
		expect(row).toMatchObject({
			addressLine2: null,
			region: null,
			postalCode: null
		});
	});

	it('leaves a fork’s deductibility statement alone across a save', async () => {
		// the one column no screen posts and this write may not clear: a fork writes its own
		// wording on its own deployment (../org/deductibility.ts), and an operator saving their
		// address afterwards would otherwise withdraw a claim they never touched. absent from the
		// `set` is what preserves it.
		await save(FULL);
		await run(
			stmt(
				'update org_profile set deductibility_statement = ?',
				'Gifts to this charity are tax-exempt.'
			)
		);
		const row = await save({ ...FULL, city: 'Musanze' });
		expect(row.deductibilityStatement).toBe('Gifts to this charity are tax-exempt.');
		expect(row.city).toBe('Musanze');
	});

	it('keeps created_at from the first save and moves updated_at on the second', async () => {
		// `$onUpdateFn` is load-bearing on the conflict path too, and this is the
		// deterministic way to see it: seed the row with both timestamps at 0 rather than
		// racing the clock across two saves.
		await run(
			stmt(`insert into org_profile (id, legal_name, created_at, updated_at)
			 values ('default', 'Seeded', 0, 0)`)
		);

		const row = await save(FULL);
		expect(row.createdAt.getTime()).toBe(0);
		expect(row.updatedAt.getTime()).toBeGreaterThan(0);
	});
});

describe('a save of one block', () => {
	/** what each block's save writes, over a profile with every block's columns filled. */
	const details = () => {
		const read = parseOrgDetails({
			legal_name: 'Renamed',
			tax_id: '98-7654321',
			address_line1: '4 Nairobi Road',
			address_line2: 'Floor 2',
			city: 'Nairobi',
			region: 'Nairobi County',
			postal_code: '10100',
			country: 'Kenya'
		});
		if (!read.ok) throw new Error(JSON.stringify(read.errors));
		return read.value;
	};
	const page = () => {
		const read = parseOrgPage({ mission: 'New mission' });
		if (!read.ok) throw new Error(JSON.stringify(read.errors));
		return read.value;
	};
	const social = () => {
		const body = new FormData();
		body.set('discord', 'discord.gg/hope');
		const read = parseOrgSocialLinks(body);
		if (!read.ok) throw new Error(JSON.stringify(read.errors));
		return read.value;
	};
	/** the stored row, with the two columns no block writes moved off their defaults as well. */
	const filled = async () => {
		await saveWithPresence({
			mission: 'Old mission',
			vision: 'Old vision',
			brandColour: '#0a7c5c',
			socialLinks: [{ platform: 'x', href: 'https://x.com/hope' }]
		});
		await run(
			stmt(
				'update org_profile set deductibility_statement = ?, supporter_fundraisers_enabled = 0',
				'Gifts to this charity are tax-exempt.'
			)
		);
		const row = await readOrgProfile(db);
		if (row === null) throw new Error('no profile was saved');
		return row;
	};

	it.each([
		[
			'details',
			(at: Date) => updateOrgDetails(db, at, details()),
			{
				legalName: 'Renamed',
				taxId: '98-7654321',
				addressLine1: '4 Nairobi Road',
				addressLine2: 'Floor 2',
				city: 'Nairobi',
				region: 'Nairobi County',
				postalCode: '10100',
				country: 'Kenya'
			}
		],
		[
			'the page',
			(at: Date) => updateOrgPage(db, at, page()),
			{ mission: 'New mission', vision: null, brandColour: null }
		],
		[
			'social links',
			(at: Date) => updateOrgSocialLinks(db, at, social()),
			{ socialLinks: [{ platform: 'discord', href: 'https://discord.gg/hope' }] }
		]
	] as const)('%s writes its own columns and leaves the rest', async (_, write, written) => {
		const before = await filled();

		expect(await write(before.updatedAt)).toBe('saved');

		expect(await readOrgProfile(db)).toEqual({
			...before,
			...written,
			updatedAt: expect.any(Date)
		});
	});

	it.each([
		['the page', (at: Date) => updateOrgPage(db, at, page())],
		['social links', (at: Date) => updateOrgSocialLinks(db, at, social())]
	] as const)(
		'%s is stale once the row moved, and has no profile where none is saved',
		async (_, write) => {
			const before = await filled();
			expect(await write(before.updatedAt)).toBe('saved');
			expect(await write(before.updatedAt)).toBe('stale');

			await run(stmt('delete from org_profile'));
			expect(await write(new Date(0))).toBe('no-profile');
			expect(await readOrgProfile(db)).toBeNull();
		}
	);
});

/**
 * a parsed `FULL` with the four values the Settings save states beside its eight, set over the
 * parse rather than through it so each case states them directly.
 */
async function saveWithPresence(presence: {
	mission: string | null;
	vision: string | null;
	brandColour: string | null;
	socialLinks: ParsedOrgProfile['socialLinks'];
}) {
	const result = parseOrgProfile(FULL, []);
	if (!result.ok) throw new Error('FULL did not parse');
	return saveOrgProfile(db, { ...result.value, ...presence } as ParsedOrgProfile);
}

describe('mission, vision, brand colour and social links', () => {
	it('read back as saved', async () => {
		await saveWithPresence({
			mission: 'Clean water for every school.\nAnd every clinic.',
			vision: 'A district where no child walks for water.',
			brandColour: '#0a7c5c',
			socialLinks: [
				{ platform: 'instagram', href: 'https://instagram.com/hopefoundation' },
				{ platform: 'facebook', href: 'https://www.facebook.com/hopefoundation' }
			]
		});
		expect(await readOrgProfile(db)).toMatchObject({
			mission: 'Clean water for every school.\nAnd every clinic.',
			vision: 'A district where no child walks for water.',
			brandColour: '#0a7c5c',
			socialLinks: [
				{ platform: 'instagram', href: 'https://instagram.com/hopefoundation' },
				{ platform: 'facebook', href: 'https://www.facebook.com/hopefoundation' }
			]
		});
	});

	it('are null and no links on a profile saved without them', async () => {
		await save(FULL);
		expect(await readOrgProfile(db)).toMatchObject({
			mission: null,
			vision: null,
			brandColour: null,
			socialLinks: [],
			logoImageId: null
		});
	});

	it('are cleared by a save that states none', async () => {
		await saveWithPresence({
			mission: 'Clean water.',
			vision: 'No child walks for water.',
			brandColour: '#0a7c5c',
			socialLinks: [{ platform: 'x', href: 'https://x.com/hope' }]
		});
		await save(FULL);
		expect(await readOrgProfile(db)).toMatchObject({
			mission: null,
			vision: null,
			brandColour: null,
			socialLinks: []
		});
	});

	it('read as no links on a row written before the column was stated', async () => {
		await run(
			stmt(`insert into org_profile (id, legal_name, created_at, updated_at)
			 values ('default', 'Seeded', 0, 0)`)
		);
		expect((await readOrgProfile(db))?.socialLinks).toEqual([]);
	});
});

describe('the brand colour and social links constraints', () => {
	/** an insert of the singleton stating one column, as raw SQL. */
	const insertWith = (column: string, value: string) =>
		run(
			stmt(
				`insert into org_profile (id, legal_name, created_at, updated_at, ${column})
			 values ('default', 'Hope Foundation', 0, 0, ?)`,
				value
			)
		);

	it('takes a lowercase #rrggbb', async () => {
		await insertWith('brand_colour', '#0a7c5c');
		expect((await readOrgProfile(db))?.brandColour).toBe('#0a7c5c');
	});

	it.each([
		['upper-case', '#0A7C5C'],
		['without its #', '0a7c5c'],
		['three digits', '#0a7'],
		['seven digits', '#0a7c5c0'],
		['not hex', '#0a7c5g'],
		['a name', 'green']
	])('refuses a brand colour %s', async (_, value) => {
		const message = await rejectionCode(() => insertWith('brand_colour', value));
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('org_profile_brand_colour_check');
	});

	it.each([
		['an object', '{"platform":"x","href":"https://x.com/hope"}'],
		['a string', '"https://x.com/hope"'],
		['not JSON', '[{"platform":"x"']
	])('refuses social links that are %s', async (_, value) => {
		const message = await rejectionCode(() => insertWith('social_links', value));
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('org_profile_social_links_array_check');
	});
});

describe('the singleton constraint', () => {
	it('refuses a second row under any other id', async () => {
		// this is what makes "which profile is live" a lookup rather than a query with an
		// ordering in it. it is the database's promise, not the app's — so the probe is raw
		// SQL, the shape a hand-run statement would take.
		await save(FULL);
		const message = await rejectionCode(() =>
			run(
				stmt(`insert into org_profile (id, legal_name, created_at, updated_at)
				 values ('second', 'Other Org', 0, 0)`)
			)
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('org_profile_id_check');
	});
});

describe('the not-blank constraints', () => {
	it('refuses a blank legal name', async () => {
		// `notNull` is satisfied by `''` and `STRICT` says a blank string is a well-typed
		// text, so this check is the only thing standing between a receipt and no name on it.
		const message = await rejectionCode(() =>
			run(
				stmt(`insert into org_profile (id, legal_name, created_at, updated_at)
				 values ('default', '', 0, 0)`)
			)
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('org_profile_legal_name_not_blank_check');
	});

	it('refuses a legal name that is only a non-breaking space', async () => {
		// U+00A0 is what a paste out of a word processor leaves behind; it renders as a
		// blank cell everywhere. the one-argument `trim()` would not have caught it.
		const message = await rejectionCode(() =>
			run(
				stmt(`insert into org_profile (id, legal_name, created_at, updated_at)
				 values ('default', char(160), 0, 0)`)
			)
		);
		expect(message).toContain('org_profile_legal_name_not_blank_check');
	});

	it('refuses an empty string in an optional column while allowing NULL', async () => {
		// null is "not stated", `''` is "stated as nothing", and only the second is the bug
		// the parser turns into null before it ever gets here. asserted on `region`, which is
		// nullable and optional at every layer — `city` is refused blank by the parser now, so a
		// check on it would be reporting the second of two refusals rather than the column's own.
		await save(REQUIRED);
		const message = await rejectionCode(() =>
			run(stmt(`update org_profile set region = '' where id = 'default'`))
		);
		expect(message).toContain('org_profile_region_not_blank_check');
	});

	it.each(['mission', 'vision'])('refuses a blank %s', async (column) => {
		await save(REQUIRED);
		const message = await rejectionCode(() =>
			run(stmt(`update org_profile set ${column} = char(10, 32) where id = 'default'`))
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain(`org_profile_${column}_not_blank_check`);
	});

	it('refuses a blank deductibility statement', async () => {
		// the column the parser is protecting: a receipt carrying `Tax deductibility: ` with
		// nothing after it states nothing while looking like it states something. null is
		// "not written yet" and is what the embed reads as no config.
		await save(REQUIRED);
		const message = await rejectionCode(() =>
			run(stmt(`update org_profile set deductibility_statement = '' where id = 'default'`))
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('org_profile_deductibility_statement_not_blank_check');
	});
});

// the logo and the banner: two slots, one shape of write, each an image the other may name too.
const SLOTS = [
	{
		slot: 'logo',
		column: 'logo_image_id',
		other: 'banner_image_id',
		putNew: putNewOrgProfileLogo,
		remove: removeOrgProfileLogo,
		read: (row: OrgProfile | null) => row?.logoImageId
	},
	{
		slot: 'banner',
		column: 'banner_image_id',
		other: 'logo_image_id',
		putNew: putNewOrgProfileBanner,
		remove: removeOrgProfileBanner,
		read: (row: OrgProfile | null) => row?.bannerImageId
	}
] as const;

for (const { slot, column, other, putNew, remove, read } of SLOTS)
	describe(`the profile ${slot}`, () => {
		const BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
		const PHOTO = {
			kind: 'photo',
			contentType: 'image/webp',
			width: 400,
			height: 400,
			alt: null
		} as const;

		/** a new photo put on in the slot, as the Settings upload puts one: its id and the answer. */
		async function putPhoto() {
			const photo = newImageStatements(db, PHOTO, BYTES);
			return { id: photo.id, written: await putNew(db, photo) };
		}

		const current = async () => read(await readOrgProfile(db));

		it('stores the photo it puts on', async () => {
			await save(FULL);
			const { id, written } = await putPhoto();
			expect(written).toBe('written');
			expect(await current()).toBe(id);
			expect(await stored(db, id)).toEqual({ row: true, bytes: true });
		});

		it(`frees the ${slot} it replaces, row and bytes, and keeps the new one`, async () => {
			await save(FULL);
			const first = await putPhoto();
			const second = await putPhoto();
			expect(second.written).toBe('written');
			expect(await current()).toBe(second.id);
			expect(await stored(db, first.id)).toEqual({ row: false, bytes: false });
			expect(await stored(db, second.id)).toEqual({ row: true, bytes: true });
		});

		it('is taken off by a remove, which frees it', async () => {
			await save(FULL);
			const { id } = await putPhoto();
			expect(await remove(db)).toBe('written');
			expect(await current()).toBeNull();
			expect(await stored(db, id)).toEqual({ row: false, bytes: false });
		});

		it('is left alone by a profile save', async () => {
			await save(FULL);
			const { id } = await putPhoto();
			await save({ ...FULL, city: 'Huye' });
			expect(await current()).toBe(id);
		});

		it(`answers stale where the ${slot} moved after it was read, keeping what moved it`, async () => {
			await save(FULL);
			const replaced = await putPhoto();
			const theirs = newImageStatements(db, PHOTO, BYTES);
			await db.batch(theirs.statements);
			// the photo the next put stores is the one insert this lets through, landing ahead of its write.
			// a trigger takes no bound values, and the ids are uuids, so they are spelled into it.
			await run(
				stmt(
					`create trigger move_slot after insert on image
				 when new.id not in ('${replaced.id}', '${theirs.id}')
				 begin update org_profile set ${column} = '${theirs.id}'; end`
				)
			);
			try {
				const ours = await putPhoto();
				expect(ours.written).toBe('stale');
				expect(await current()).toBe(theirs.id);
				expect(await stored(db, ours.id)).toEqual({ row: false, bytes: false });
				expect(await stored(db, theirs.id)).toEqual({ row: true, bytes: true });
			} finally {
				await run(stmt('drop trigger move_slot'));
			}
		});

		it(`answers a remove with no ${slot}, or no profile, as written`, async () => {
			expect(await remove(db)).toBe('written');
			await save(FULL);
			expect(await remove(db)).toBe('written');
		});

		const REFERENCES: [string, (id: string) => Promise<unknown>][] = [
			[
				'a cause’s photo',
				(id) => db.insert(program).values({ name: `Clean water ${id}`, imageId: id })
			],
			['a page’s draft', (id) => insertPage(db, 'campaign', heroShowing(id))],
			[
				'a page’s published document',
				(id) =>
					insertPage(db, 'campaign', { ...defaultCampaign(), settings: SETTINGS }, heroShowing(id))
			],
			[
				'a page’s last published document',
				async (id) => {
					const plain = { ...defaultCampaign(), settings: SETTINGS };
					const pageId = await insertPage(db, 'campaign', plain, plain);
					await run(
						stmt(
							'update page set last_published = ? where id = ?',
							JSON.stringify(heroShowing(id)),
							pageId
						)
					);
				}
			],
			['the profile’s other image', (id) => run(stmt(`update org_profile set ${other} = ?`, id))]
		];

		it.each(REFERENCES)(`keeps a replaced ${slot} that is also %s`, async (_, reference) => {
			await save(FULL);
			const { id } = await putPhoto();
			await reference(id);
			expect((await putPhoto()).written).toBe('written');
			expect(await stored(db, id)).toEqual({ row: true, bytes: true });
		});

		it.each(REFERENCES)(`keeps a removed ${slot} that is also %s`, async (_, reference) => {
			await save(FULL);
			const { id } = await putPhoto();
			await reference(id);
			expect(await remove(db)).toBe('written');
			expect(await current()).toBeNull();
			expect(await stored(db, id)).toEqual({ row: true, bytes: true });
		});

		it(`refuses a ${slot} before the profile is saved, and leaves no photo behind`, async () => {
			const { id, written } = await putPhoto();
			expect(written).toBe('no-profile');
			expect(await readOrgProfile(db)).toBeNull();
			expect(await stored(db, id)).toEqual({ row: false, bytes: false });
		});
	});
