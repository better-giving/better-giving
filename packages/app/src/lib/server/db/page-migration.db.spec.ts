import type { Client } from '@libsql/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { parsePage } from '../../page/catalog';
import type { PageType } from '../../page/keys';
import { POSTING_ACCOUNTS } from './accounts';
import { MIGRATIONS, openUnmigrated, rawSql, stmt } from './database.testing';
import { applyMigrations } from './migrate';
import { rejectionCode } from './rejection.testing';

// 0004_one_page_document.sql over a database holding one page of every kind it must carry: what
// donors are served keeps being served, what an operator had drafted for a campaign never published
// is kept, and no gift loses the settings row it names.

const AT = '0004_one_page_document.sql';
const CREATED = 1_000_000;
const UPDATED = 9_000_000;
const FUND = POSTING_ACCOUNTS.donationsDeductible.id;
const OPEN = 'prg_migration_open';
const SHUT = 'prg_migration_shut';
const PLACED = '019fd400-0000-7000-8000-0000000000a1';
const DROPPED = '019fd400-0000-7000-8000-0000000000a2';

const switches = { openOnMonthly: false, dedicationOn: false };
const settings = (over: object = {}) => ({
	revenueAccountId: FUND,
	minMinor: 700,
	maxMinor: 90_000,
	currency: 'USD',
	programMode: 'none',
	programId: null,
	suggestedAmounts: [700, 5000],
	allowedOrigins: [],
	benefitDescription: null,
	benefitValueMinor: null,
	...over
});
const document = (heading: string, over: object = {}) => ({ heading, switches, ...over });
/** what of it a page holds once every migration has run: 0014 takes the switches out. */
const kept = (heading: string, over: object = {}) => ({ heading, ...over });

type Old = {
	key: string;
	type?: PageType;
	state: string;
	slug?: string | null;
	draft: object;
	published?: object | null;
	last?: object | null;
};

const PAGES: Old[] = [
	{
		key: 'home',
		type: 'donation_page',
		state: 'live',
		draft: document('Unpublished home', { settings: settings() }),
		published: document('Home'),
		last: document('Older home')
	},
	{
		key: 'live',
		state: 'live',
		draft: document('Unpublished words', { hero: { imageId: DROPPED, alt: null } }),
		published: document('Live words', {
			name: 'live as published',
			settings: settings(),
			hero: { imageId: PLACED, alt: null },
			goalMinor: 5000
		}),
		last: document('Older words')
	},
	{
		key: 'closed',
		state: 'unpublished',
		draft: document('Unpublished words'),
		published: document('Closed words', { settings: settings() })
	},
	{
		key: 'ended',
		state: 'ended',
		slug: null,
		draft: document('Unpublished words'),
		published: document('Ended words', { settings: settings() })
	},
	{
		key: 'ended-by-date',
		state: 'ended',
		draft: document('Ended words'),
		published: document('Ended words', { endsAt: 5_000_000, endsZone: 'Asia/Manila' })
	},
	{
		key: 'ended-early',
		state: 'ended',
		draft: document('Ended words'),
		published: document('Ended words', { endsAt: 99_000_000_000_000, endsZone: 'Asia/Manila' })
	},
	{
		key: 'new',
		state: 'never_published',
		draft: document('New words', {
			name: 'renamed in its draft',
			slug: 'drafted-link',
			settings: settings({
				programMode: 'pinned',
				programId: OPEN,
				benefitDescription: 'A tote bag',
				benefitValueMinor: 300
			})
		})
	},
	{
		key: 'new-retired',
		state: 'never_published',
		draft: document('New words', {
			slug: 'live',
			settings: settings({ programMode: 'pinned', programId: SHUT })
		})
	},
	{
		key: 'new-crossed',
		state: 'never_published',
		draft: document('New words', {
			settings: settings({ minMinor: 90_000, maxMinor: 700, programMode: 'choice' })
		})
	},
	{ key: 'new-bare', state: 'never_published', draft: document('New words') }
];

let client: Client;
let first: ReturnType<typeof rawSql>['first'];
let run: ReturnType<typeof rawSql>['run'];

beforeAll(async () => {
	client = await openUnmigrated();
	({ first, run } = rawSql(client));
	const upTo = MIGRATIONS.findIndex(({ name }) => name === AT);
	await applyMigrations(client, MIGRATIONS.slice(0, upTo));
	for (const [id, archived] of [
		[OPEN, null],
		[SHUT, 1]
	] as const) {
		await run(
			stmt(
				`insert into program (id, name, archived_at, created_at, updated_at) values (?, ?, ?, 0, 0)`,
				id,
				id,
				archived
			)
		);
	}
	for (const { key, type = 'campaign', state, slug = key, draft, published, last } of PAGES) {
		const shown = published ?? null;
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, suggested_amounts,
				                   min_minor, max_minor, created_at, updated_at)
				 values (?, ?, ?, ?, 'USD', '[2500]', 500, 50000, 0, 0)`,
				`frm_migration_${key}`,
				key,
				state === 'live' ? 'live' : 'draft',
				FUND
			)
		);
		await run(
			stmt(
				`insert into page (id, type, name, slug, state, form_id, draft, published, last_published,
				                   created_at, updated_at)
				 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				`page-${key}`,
				type,
				type === 'campaign' ? key : null,
				type === 'campaign' ? slug : null,
				state,
				`frm_migration_${key}`,
				JSON.stringify(draft),
				shown === null ? null : JSON.stringify(shown),
				last ? JSON.stringify(last) : null,
				CREATED,
				UPDATED
			)
		);
	}
	await run(
		stmt(
			`insert into contact (id, kind, display_name, created_at, updated_at)
			 values ('con_migration', 'individual', 'Donor', 0, 0)`
		)
	);
	for (const key of ['home', 'live', 'closed', 'ended']) {
		await run(
			stmt(
				`insert into donation (id, contact_id, form_id, total_minor, currency, received_at, created_at)
				 values (?, 'con_migration', ?, 2500, 'USD', 0, 0)`,
				`don_${key}`,
				`frm_migration_${key}`
			)
		);
	}
	await applyMigrations(client, MIGRATIONS);
});

const page = async (key: string) => {
	const row = await first<{
		type: PageType;
		name: string | null;
		slug: string | null;
		content: string;
		published: number;
		first_published_at: number | null;
		follows_programs: number;
		updated_at: number;
	}>(stmt('select * from page where id = ?', `page-${key}`));
	if (!row) throw new Error(`no page ${key}`);
	return { ...row, content: JSON.parse(row.content) as Record<string, unknown> };
};
const settingsRow = (key: string) =>
	first(
		stmt(
			`select name, status, min_minor, max_minor, suggested_amounts, program_mode, program_id,
			        benefit_description, benefit_value_minor
			 from form where id = ?`,
			`frm_migration_${key}`
		)
	);
const UNTOUCHED = {
	min_minor: 500,
	max_minor: 50_000,
	suggested_amounts: '[2500]',
	program_mode: 'none',
	program_id: null,
	benefit_description: null,
	benefit_value_minor: null
};

describe('a page donors could open', () => {
	it('keeps what they were served, published, with its settings row as it stood', async () => {
		expect(await page('home')).toMatchObject({
			name: null,
			slug: null,
			content: kept('Home'),
			published: 1,
			first_published_at: CREATED,
			follows_programs: 1
		});
		expect(await settingsRow('home')).toEqual({ name: 'home', status: 'live', ...UNTOUCHED });
		expect(await page('live')).toMatchObject({
			name: 'live as published',
			slug: 'live',
			content: kept('Live words', { hero: { imageId: PLACED, alt: null }, goalMinor: 5000 }),
			published: 1,
			first_published_at: CREATED,
			follows_programs: 0
		});
		expect(await settingsRow('live')).toEqual({ name: 'live', status: 'live', ...UNTOUCHED });
	});
});

describe('a campaign taken down', () => {
	it('keeps its published page, not published, and that it once was', async () => {
		expect(await page('closed')).toMatchObject({
			slug: 'closed',
			content: kept('Closed words'),
			published: 0,
			first_published_at: CREATED
		});
		expect(await settingsRow('closed')).toEqual({ name: 'closed', status: 'draft', ...UNTOUCHED });
	});
});

describe('a campaign ended by End campaign', () => {
	it.each([
		['with no end date, at its last write', 'ended', null, UPDATED, 'UTC'],
		[
			'past its own end date, at that date',
			'ended-by-date',
			'ended-by-date',
			5_000_000,
			'Asia/Manila'
		],
		[
			'before its own end date, at its last write',
			'ended-early',
			'ended-early',
			UPDATED,
			'Asia/Manila'
		]
	])('ends %s', async (_, key, slug, endsAt, endsZone) => {
		expect(await page(key)).toMatchObject({
			slug,
			content: kept('Ended words', { endsAt, endsZone }),
			published: 1,
			first_published_at: CREATED
		});
		expect(await settingsRow(key)).toEqual({ name: key, status: 'live', ...UNTOUCHED });
	});
});

describe('a campaign never published', () => {
	it('keeps its draft, its name and link, and its donation settings on its own row', async () => {
		expect(await page('new')).toMatchObject({
			name: 'renamed in its draft',
			slug: 'drafted-link',
			content: kept('New words'),
			published: 0,
			first_published_at: null
		});
		expect(await settingsRow('new')).toEqual({
			name: 'renamed in its draft',
			status: 'draft',
			min_minor: 700,
			max_minor: 90_000,
			suggested_amounts: '[700,5000]',
			program_mode: 'pinned',
			program_id: OPEN,
			benefit_description: 'A tote bag',
			benefit_value_minor: 300
		});
	});

	it('leaves behind a link another page holds and a retired program', async () => {
		expect(await page('new-retired')).toMatchObject({ slug: 'new-retired' });
		expect(await settingsRow('new-retired')).toMatchObject({
			min_minor: 700,
			program_mode: 'none',
			program_id: null
		});
	});

	it('leaves behind bounds the wrong way round, and takes the rest', async () => {
		expect(await settingsRow('new-crossed')).toMatchObject({
			min_minor: 500,
			max_minor: 50_000,
			program_mode: 'choice'
		});
	});

	it('leaves the row of a draft holding no settings', async () => {
		expect(await settingsRow('new-bare')).toEqual({
			name: 'new-bare',
			status: 'draft',
			...UNTOUCHED
		});
	});
});

describe('every page carried over', () => {
	it.each(PAGES.map(({ key }) => [key]))('%s reads by the page rule', async (key) => {
		const { type, content, updated_at } = await page(key);
		expect(parsePage(type, content)).toMatchObject({ ok: true });
		expect(updated_at).toBe(UPDATED);
	});

	it('keeps each gift on the settings row its page owns', async () => {
		const row = await first(
			stmt(
				`select count(*) as gifts, sum(p.id = 'page-' || substr(d.id, 5)) as matched
				 from donation d join page p on p.form_id = d.form_id`
			)
		);
		expect(row).toEqual({ gifts: 4, matched: 4 });
	});

	it('still refuses a link a supporter fundraiser holds, and the other way round', async () => {
		await run(
			stmt(
				`insert into supporter (id, email, name, created_at) values ('sup_1', 's@example.org', 'S', 0)`
			)
		);
		await run(
			stmt(
				`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
				 values ('frm_migration_supporter', 's', ?, 'USD', 0, 0)`,
				FUND
			)
		);
		const fundraiser = (slug: string) =>
			run(
				stmt(
					`insert into supporter_page (id, supporter_id, form_id, slug, title, story, goal_minor, currency, status, created_at, updated_at)
					 values ('spg_1', 'sup_1', 'frm_migration_supporter', ?, 'Mine', 'Why', 5000, 'USD', 'pending', 0, 0)`,
					slug
				)
			);
		expect(await rejectionCode(() => fundraiser('live'))).toContain(
			"supporter_page.slug is a campaign's address"
		);
		await fundraiser('taken-by-supporter');
		for (const write of [
			`update page set slug = 'taken-by-supporter' where id = 'page-new'`,
			`insert into page (id, type, name, slug, form_id, content, published, created_at, updated_at)
			 values ('page-x', 'campaign', 'x', 'taken-by-supporter', 'frm_migration_supporter', '{}', 0, 0, 0)`
		]) {
			expect(await rejectionCode(() => run(stmt(write)))).toContain(
				"page.slug is a supporter fundraiser's address"
			);
		}
	});
});
