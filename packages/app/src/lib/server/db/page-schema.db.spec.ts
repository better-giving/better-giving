import { beforeAll, describe, expect, it } from 'vitest';
import { POSTING_ACCOUNTS } from './accounts';
import { run, first, stmt } from '../db/database.testing';
import { rejectionCode } from './rejection.testing';

// the constraints `page` carries, each a table rebuild to change once shipped — the reason
// ./donation-schema.db.spec.ts opens with.
//
// `STRICT` on the table and `NO ACTION` on its foreign key are read off sqlite's catalogue by
// ./strict.db.spec.ts and not repeated here.
//
// the pool gives per-file storage, not per-test: every case starts with one Donation page, and a
// case probing a Donation page row takes that slot through `refusedAsDonationPage` and puts it back.

const SQLITE_CONSTRAINT_CHECK = 'SQLITE_CONSTRAINT_CHECK';
const SQLITE_CONSTRAINT_UNIQUE = 'SQLITE_CONSTRAINT_UNIQUE';

let formSequence = 0;

/** a donation-settings row for a page to own; every page owns its own. */
async function settingsRow(): Promise<string> {
	formSequence += 1;
	const id = `frm_pageschema${String(formSequence).padStart(4, '0')}`;
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
		 values (?, 'page settings', ?, 'USD', 0, 0)`,
			id,
			POSTING_ACCOUNTS.donationsDeductible.id
		)
	);
	return id;
}

type PageRow = {
	type: string;
	name: string | null;
	slug: string | null;
	content: string;
	published: number;
	first_published_at: number | null;
	follows_programs: number;
	campaign_type: string | null;
};

const DONATION_PAGE: PageRow = {
	type: 'donation_page',
	name: null,
	slug: null,
	content: '{"heading":""}',
	published: 1,
	first_published_at: 0,
	follows_programs: 0,
	campaign_type: null
};

let pageSequence = 0;

async function insertPage(row: PageRow): Promise<string> {
	pageSequence += 1;
	const id = `019fc400-0000-7000-8000-${String(pageSequence).padStart(12, '0')}`;
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at,
		                   follows_programs, campaign_type, created_at, updated_at)
		 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
			id,
			row.type,
			row.name,
			row.slug,
			await settingsRow(),
			row.content,
			row.published,
			row.first_published_at,
			row.follows_programs,
			row.campaign_type
		)
	);
	return id;
}

beforeAll(async () => {
	await insertPage(DONATION_PAGE);
});

/** the database's refusal of `row` as the Donation page, tried with that slot emptied and refilled after. */
async function refusedAsDonationPage(row: PageRow): Promise<string> {
	await run(stmt(`delete from page where type = 'donation_page'`));
	try {
		return await rejectionCode(() => insertPage(row));
	} finally {
		await insertPage(DONATION_PAGE);
	}
}

describe('one Donation page, held by the table', () => {
	it('refuses a second Donation page', async () => {
		const message = await rejectionCode(() => insertPage(DONATION_PAGE));
		expect(message).toContain(SQLITE_CONSTRAINT_UNIQUE);
		expect(message).toContain('page.type');
	});
});

const CAMPAIGN: PageRow = {
	type: 'campaign',
	name: 'Winter coat drive',
	slug: 'winter-coat-drive',
	content: '{"heading":"","goalMinor":1500000}',
	published: 0,
	first_published_at: null,
	follows_programs: 0,
	campaign_type: null
};

describe('a page is the Donation page or a campaign, and no other kind', () => {
	it.each([['event'], ['Campaign'], ['']])('refuses the type %j', async (type) => {
		const message = await rejectionCode(() => insertPage({ ...CAMPAIGN, slug: null, type }));
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_type_check');
	});
});

describe('a campaign slug is unique; the Donation page has none', () => {
	it('refuses a second campaign at a slug another holds', async () => {
		await insertPage({ ...CAMPAIGN, slug: 'spring-appeal' });
		const message = await rejectionCode(() => insertPage({ ...CAMPAIGN, slug: 'spring-appeal' }));
		expect(message).toContain(SQLITE_CONSTRAINT_UNIQUE);
		expect(message).toContain('page.slug');
	});

	it('refuses a slug on the Donation page, which is served at /donate', async () => {
		const message = await refusedAsDonationPage({ ...DONATION_PAGE, slug: 'donate' });
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_slug_check');
	});

	it.each([
		['never published', { published: 0, first_published_at: null }],
		['published', { published: 1, first_published_at: 0 }]
	])('refuses a %s campaign with no slug and no end', async (_, row) => {
		const message = await rejectionCode(() => insertPage({ ...CAMPAIGN, ...row, slug: null }));
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_slug_check');
	});

	it('accepts an ended campaign whose slug another campaign has taken', async () => {
		const id = await insertPage({
			...CAMPAIGN,
			slug: null,
			published: 1,
			first_published_at: 0,
			content: '{"heading":"","endsAt":1000}'
		});
		const row = await first(stmt(`select slug, published from page where id = ?`, id));
		expect(row).toEqual({ slug: null, published: 1 });
	});
});

describe('a campaign is named; the Donation page has no name of its own', () => {
	it.each([
		['a blank name', ''],
		['a lone NBSP', '\u00a0'],
		['no name', null]
	])('refuses a campaign with %s', async (_, name) => {
		const message = await rejectionCode(() =>
			insertPage({ ...CAMPAIGN, slug: 'name-probe', name })
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_name_check');
	});

	it('refuses a name on the Donation page', async () => {
		const message = await refusedAsDonationPage({ ...DONATION_PAGE, name: 'Donate' });
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_name_check');
	});
});

describe('a page is published or not, and keeps when it first was', () => {
	it('accepts a campaign taken down again, which keeps when it was first published', async () => {
		const id = await insertPage({ ...CAMPAIGN, slug: 'closed-probe', first_published_at: 1000 });
		const row = await first(
			stmt(`select published, first_published_at from page where id = ?`, id)
		);
		expect(row).toEqual({ published: 0, first_published_at: 1000 });
	});

	it('refuses a published campaign that does not say since when', async () => {
		const message = await rejectionCode(() =>
			insertPage({ ...CAMPAIGN, slug: 'published-probe', published: 1 })
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_first_published_check');
	});

	it('refuses a flag that is neither on nor off', async () => {
		const message = await rejectionCode(() =>
			insertPage({ ...CAMPAIGN, slug: 'published-probe', published: 2, first_published_at: 0 })
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_published_bool_check');
	});

	it('refuses a Donation page that is not published', async () => {
		const message = await refusedAsDonationPage({ ...DONATION_PAGE, published: 0 });
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_donation_page_published_check');
	});
});

describe('only the Donation page follows the active programs', () => {
	it('accepts it on the Donation page and refuses it on a campaign', async () => {
		await run(stmt(`update page set follows_programs = 1 where type = 'donation_page'`));
		const row = await first(
			stmt(`select follows_programs from page where type = 'donation_page'`)
		);
		expect(row).toEqual({ follows_programs: 1 });
		const message = await rejectionCode(() =>
			insertPage({ ...CAMPAIGN, slug: 'follows-probe', follows_programs: 1 })
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_follows_programs_check');
	});
});

describe('a page document is a JSON object', () => {
	it.each([['not json'], ['[]'], ['null'], ['"a string"'], ['{"heading":'], ['42']])(
		'refuses %j',
		async (content) => {
			const message = await rejectionCode(() =>
				insertPage({ ...CAMPAIGN, slug: 'json-probe', content })
			);
			expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
			expect(message).toContain('page_content_object_check');
		}
	);
});

describe('a goal or an end date belongs to a campaign, never to the Donation page', () => {
	it.each([
		['a goal', '{"heading":"","goalMinor":1500000}'],
		['an end date', '{"heading":"","endsAt":1798761599999}']
	])('refuses a Donation page carrying %s', async (_, content) => {
		const message = await refusedAsDonationPage({ ...DONATION_PAGE, content });
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_campaign_only_settings_check');
	});

	it('accepts both on a campaign', async () => {
		const content = '{"heading":"","goalMinor":1500000,"endsAt":1798761599999}';
		const id = await insertPage({ ...CAMPAIGN, slug: 'goal-probe', content });
		const row = await first(stmt(`select content from page where id = ?`, id));
		expect(row).toEqual({ content });
	});
});

describe("a campaign's type is one of the list, and the Donation page has none", () => {
	it('refuses a type on the Donation page', async () => {
		const message = await refusedAsDonationPage({ ...DONATION_PAGE, campaign_type: 'year_end' });
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_campaign_type_check');
	});

	it.each([['year-end'], ['Year_end'], ['gala'], ['']])('refuses the type %j', async (type) => {
		const message = await rejectionCode(() =>
			insertPage({ ...CAMPAIGN, slug: 'type-probe', campaign_type: type })
		);
		expect(message).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(message).toContain('page_campaign_type_check');
	});

	it.each([
		['tribute', 'type-tribute'],
		['other', 'type-other'],
		[null, 'type-none']
	])('accepts a campaign of the type %j', async (type, slug) => {
		const id = await insertPage({ ...CAMPAIGN, slug, campaign_type: type });
		const row = await first(stmt(`select campaign_type from page where id = ?`, id));
		expect(row).toEqual({ campaign_type: type });
	});
});

describe('every page owns its own donation-settings row', () => {
	it('refuses a second page naming a settings row another page owns', async () => {
		const owned = await first<{ form_id: string }>(
			stmt(`select form_id from page where type = 'donation_page'`)
		).then((row) => row?.form_id ?? null);
		const message = await rejectionCode(() =>
			run(
				stmt(
					`insert into page (id, type, name, slug, form_id, content, published, created_at, updated_at)
				 values ('019fc400-0000-7000-8000-00000000ffff', 'campaign', 'Borrowed', 'borrowed',
				         ?, '{}', 0, 0, 0)`,
					owned
				)
			)
		);
		expect(message).toContain(SQLITE_CONSTRAINT_UNIQUE);
		expect(message).toContain('page.form_id');
	});
});
