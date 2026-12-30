import type { InStatement, InValue } from '@libsql/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { freeImageStatements } from '../images/free';
import { deleteAbandonedSupporters } from '../supporters/sweep';
import { POSTING_ACCOUNTS } from './accounts';
import { createDb } from './client';
import { all, client, first, MIGRATIONS, openUnmigrated, run, stmt } from './database.testing';
import { applyMigrations } from './migrate';
import { rejectionCode } from './rejection.testing';

// supporter fundraisers: `supporter`, `supporter_page`, `supporter_review`, `supporter_block`,
// `supporter_link`, `supporter_session`, `donation.supporter_page_id`, and `supporter_campaign_settings`.

const SQLITE_CONSTRAINT_CHECK = 'SQLITE_CONSTRAINT_CHECK';
const SQLITE_CONSTRAINT_UNIQUE = 'SQLITE_CONSTRAINT_UNIQUE';
const SQLITE_CONSTRAINT_FOREIGNKEY = 'SQLITE_CONSTRAINT_FOREIGNKEY';

const CONTACT_ID = '019fb500-0000-7000-8000-000000000001';

let next = 0;
const fresh = () => `019fb500-0000-7000-8000-1000000000${String(++next).padStart(2, '0')}`;

const insertSupporter = (id: string, email: string) =>
	stmt(
		`insert into supporter (id, email, name, created_at) values (?, ?, 'Maya Rivera', 0)`,
		id,
		email
	);

/** the code and the constraint's name, so a row refused by a different constraint does not pass. */
const refusedBy = async (code: string, constraint: string, statement: InStatement) => {
	const chain = await rejectionCode(() => run(statement));
	expect(chain).toContain(code);
	expect(chain).toContain(constraint);
};

describe('a supporter', () => {
	it('refuses a second supporter at an address already held', async () => {
		await run(insertSupporter(fresh(), 'maya@example.org'));
		await refusedBy(
			SQLITE_CONSTRAINT_UNIQUE,
			'supporter.email',
			insertSupporter(fresh(), 'maya@example.org')
		);
	});

	it('refuses an address with a capital in it', async () => {
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_email_lowercase_check',
			insertSupporter(fresh(), 'Maya@example.org')
		);
	});
});

type PageRow = {
	slug: string;
	status: string;
	goal: number;
	published: number | null;
	ended: number | null;
};

const LIVE: Omit<PageRow, 'slug'> = { status: 'live', goal: 500000, published: 1, ended: null };

let formSequence = 0;

/** a donation-settings row for a page to own; every page owns its own. */
async function settingsRow(): Promise<string> {
	formSequence += 1;
	const id = `frm_supporterpage${String(formSequence).padStart(4, '0')}`;
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
			 values (?, 'fundraiser settings', ?, 'USD', 0, 0)`,
			id,
			POSTING_ACCOUNTS.donationsDeductible.id
		)
	);
	return id;
}

const insertPage = (id: string, supporterId: string, formId: string, row: PageRow) =>
	stmt(
		`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency, form_id,
		                             status, published_at, ended_at, created_at, updated_at)
		 values (?, ?, ?, 'Run for the shelter', 'I am running 10k.', ?, 'USD', ?, ?, ?, ?, 0, 0)`,
		id,
		supporterId,
		row.slug,
		row.goal,
		formId,
		row.status,
		row.published,
		row.ended
	);

describe('a supporter page', () => {
	const supporterId = fresh();
	let slugs = 0;
	const slug = () => `run-${++slugs}`;

	beforeAll(async () => {
		await run(insertSupporter(supporterId, 'page-owner@example.org'));
	});

	const refusedPage = async (code: string, constraint: string, row: Omit<PageRow, 'slug'>) =>
		refusedBy(
			code,
			constraint,
			insertPage(fresh(), supporterId, await settingsRow(), { slug: slug(), ...row })
		);

	it('refuses a second page at a slug already held', async () => {
		await run(insertPage(fresh(), supporterId, await settingsRow(), { slug: 'taken', ...LIVE }));
		await refusedBy(
			SQLITE_CONSTRAINT_UNIQUE,
			'supporter_page.slug',
			insertPage(fresh(), supporterId, await settingsRow(), { slug: 'taken', ...LIVE })
		);
	});

	it('refuses a second page on a settings row another page owns', async () => {
		const formId = await settingsRow();
		await run(insertPage(fresh(), supporterId, formId, { slug: slug(), ...LIVE }));
		await refusedBy(
			SQLITE_CONSTRAINT_UNIQUE,
			'supporter_page.form_id',
			insertPage(fresh(), supporterId, formId, { slug: slug(), ...LIVE })
		);
	});

	it('refuses a status off the list', async () => {
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_status_check', {
			...LIVE,
			status: 'draft'
		});
	});

	it('refuses a fixed goal of zero or less', async () => {
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_goal_minor_positive_check', {
			...LIVE,
			goal: 0
		});
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_goal_minor_positive_check', {
			...LIVE,
			goal: -1
		});
	});

	const withGoal = async (id: string, goalMinor: number | null, goalSmart: number) =>
		stmt(
			`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency, form_id,
			                             status, published_at, ended_at, created_at, updated_at, goal_smart)
			 values (?, ?, ?, 'Run for the shelter', 'I am running 10k.', ?, 'USD', ?, 'live', 1, null, 0, 0, ?)`,
			id,
			supporterId,
			slug(),
			goalMinor,
			await settingsRow(),
			goalSmart
		);

	it('refuses a non-boolean goal_smart', async () => {
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_goal_smart_bool_check',
			await withGoal(fresh(), null, 2)
		);
	});

	it('refuses a fixed goal combined with smart goal', async () => {
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_goal_exclusive_check',
			await withGoal(fresh(), 500000, 1)
		);
	});

	it('accepts no goal, a fixed goal, and a smart goal', async () => {
		const cases = [
			{ goal_minor: null, goal_smart: 0 },
			{ goal_minor: 500000, goal_smart: 0 },
			{ goal_minor: null, goal_smart: 1 }
		];
		for (const expected of cases) {
			const id = fresh();
			expect(
				(await run(await withGoal(id, expected.goal_minor, expected.goal_smart))).rowsAffected
			).toBe(1);
			const row = await first(
				stmt('select goal_minor, goal_smart from supporter_page where id = ?', id)
			);
			expect(row).toEqual(expected);
		}
		const fixedId = fresh();
		await run(await withGoal(fixedId, 500000, 0));
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_goal_exclusive_check',
			stmt('update supporter_page set goal_smart = 1 where id = ?', fixedId)
		);
	});

	it('preserves existing rows with goal_smart = 0 across 0020_supporter_goal_modes.sql', async () => {
		const idx = MIGRATIONS.findIndex((m) => m.name === '0020_supporter_goal_modes.sql');
		expect(idx).toBeGreaterThan(0);
		const before = MIGRATIONS.slice(0, idx);
		const after = MIGRATIONS.slice(idx);
		const scratch = await openUnmigrated();
		await applyMigrations(scratch, before);

		const ownerId = '019fb500-0000-7000-8000-900000000001';
		const formId = 'frm_migrate000001';
		const pageId = '019fb500-0000-7000-8000-900000000002';
		const donorId = '019fb500-0000-7000-8000-900000000003';
		const giftId = '019fb500-0000-7000-8000-900000000004';
		await scratch.batch(
			[
				stmt(
					`insert into supporter (id, email, name, created_at) values (?, 'pre-0020@example.org', 'Pre', 0)`,
					ownerId
				),
				stmt(
					`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
					 values (?, 'pre settings', ?, 'USD', 0, 0)`,
					formId,
					POSTING_ACCOUNTS.donationsDeductible.id
				),
				stmt(
					`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency, form_id,
					                             status, published_at, ended_at, created_at, updated_at, ends_at, ends_zone)
					 values (?, ?, 'kept-slug', 'Kept', 'Still here.', 250000, 'USD', ?, 'live', 1, null, 0, 0, 1800000000000, 'America/New_York')`,
					pageId,
					ownerId,
					formId
				),
				stmt(
					`insert into contact (id, kind, display_name, created_at, updated_at) values (?, 'individual', 'Donor', 0, 0)`,
					donorId
				),
				stmt(
					`insert into donation (id, contact_id, total_minor, currency, received_at, created_at, supporter_page_id)
					 values (?, ?, 1000, 'USD', 0, 0, ?)`,
					giftId,
					donorId,
					pageId
				)
			],
			'write'
		);

		await applyMigrations(scratch, after);

		const migrated = await scratch.execute(
			stmt(
				'select id, slug, goal_minor, goal_smart, ends_at, ends_zone from supporter_page where id = ?',
				pageId
			)
		);
		expect(migrated.rows).toEqual([
			{
				id: pageId,
				slug: 'kept-slug',
				goal_minor: 250000,
				goal_smart: 0,
				ends_at: 1_800_000_000_000,
				ends_zone: 'America/New_York'
			}
		]);
		const gift = await scratch.execute(
			stmt('select supporter_page_id from donation where id = ?', giftId)
		);
		expect(gift.rows).toEqual([{ supporter_page_id: pageId }]);
		scratch.close();
	});

	it('refuses a live page never published, and a pending page that was', async () => {
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_published_check', {
			...LIVE,
			published: null
		});
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_published_check', {
			...LIVE,
			status: 'pending'
		});
	});

	it('refuses an ended page with no end, and a live page with one', async () => {
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_ended_check', {
			...LIVE,
			status: 'ended'
		});
		await refusedPage(SQLITE_CONSTRAINT_CHECK, 'supporter_page_ended_check', { ...LIVE, ended: 2 });
	});

	it('takes a pending page, a live one, and one ended before it went live', async () => {
		for (const row of [
			{ ...LIVE, status: 'pending', published: null },
			LIVE,
			{ ...LIVE, status: 'ended', published: null, ended: 2 }
		]) {
			const done = await run(
				insertPage(fresh(), supporterId, await settingsRow(), { slug: slug(), ...row })
			);
			expect(done.rowsAffected).toBe(1);
		}
	});

	it('requires planned ends_at and ends_zone to arrive together, positive and non-blank', async () => {
		const withPlanned = async (endsAt: number | null, endsZone: string | null) =>
			stmt(
				`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency, form_id,
				                             status, published_at, ended_at, created_at, updated_at, ends_at, ends_zone)
				 values (?, ?, ?, 'Run for the shelter', 'I am running 10k.', 500000, 'USD', ?, 'live', 1, null, 0, 0, ?, ?)`,
				fresh(),
				supporterId,
				slug(),
				await settingsRow(),
				endsAt,
				endsZone
			);

		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_pair_check',
			await withPlanned(1_800_000_000_000, null)
		);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_pair_check',
			await withPlanned(null, 'America/New_York')
		);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_zone_not_blank_check',
			await withPlanned(1_800_000_000_000, ' \u00a0 ')
		);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_at_positive_check',
			await withPlanned(0, 'UTC')
		);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_at_positive_check',
			await withPlanned(-1, 'UTC')
		);
		const validId = fresh();
		expect(
			(
				await run(
					stmt(
						`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency, form_id,
						                             status, published_at, ended_at, created_at, updated_at, ends_at, ends_zone)
						 values (?, ?, ?, 'Run for the shelter', 'I am running 10k.', 500000, 'USD', ?, 'live', 1, null, 0, 0, ?, ?)`,
						validId,
						supporterId,
						slug(),
						await settingsRow(),
						1_800_000_000_000,
						'America/New_York'
					)
				)
			).rowsAffected
		).toBe(1);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_pair_check',
			stmt('update supporter_page set ends_at = null where id = ?', validId)
		);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_page_ends_pair_check',
			stmt('update supporter_page set ends_zone = null where id = ?', validId)
		);
	});
});

describe('a supporter campaign review', () => {
	const owner = fresh();
	const page = fresh();
	const other = fresh();
	const submit = (pageId: string, version: number, supporterId = owner) =>
		stmt(
			`insert into supporter_review (id, page_id, supporter_id, version, title, story, status, submitted_at)
			 values (?, ?, ?, ?, 'New title', 'A new story.', 'waiting', 1)`,
			fresh(),
			pageId,
			supporterId,
			version
		);

	beforeAll(async () => {
		await run(insertSupporter(owner, 'review@example.org'));
		await run(insertPage(page, owner, await settingsRow(), { slug: 'review', ...LIVE }));
		await run(insertPage(other, owner, await settingsRow(), { slug: 'also-review', ...LIVE }));
	});

	it('refuses a version attributed to a different supporter', async () => {
		const stranger = fresh();
		await run(insertSupporter(stranger, 'stranger@example.org'));
		expect(await rejectionCode(() => run(submit(page, 2, stranger)))).toContain(
			SQLITE_CONSTRAINT_FOREIGNKEY
		);
	});

	it('requires a real supporter for a private upload', async () => {
		const upload = (ownerId: string) =>
			run(
				stmt(
					`insert into image (id, kind, content_type, width, height, byte_size, created_at, updated_at, supporter_owner_id)
			 values (?, 'photo', 'image/webp', 320, 180, 100, 1, 1, ?)`,
					fresh(),
					ownerId
				)
			);
		expect(await rejectionCode(() => upload(fresh()))).toContain(SQLITE_CONSTRAINT_FOREIGNKEY);
		expect((await upload(owner)).rowsAffected).toBe(1);
	});

	it('keeps blocked addresses in the same lowercase form as supporter addresses', async () => {
		const block = (email: string) =>
			stmt(
				"insert into supporter_block (email, blocked_at, blocked_by) values (?, 1, 'staff')",
				email
			);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_block_email_lowercase_check',
			block('MAYA@example.org')
		);
		expect((await run(block('maya@example.org'))).rowsAffected).toBe(1);
	});

	it('allows one waiting version across campaigns and keeps each decided version unique', async () => {
		expect((await run(submit(page, 1))).rowsAffected).toBe(1);
		await refusedBy(SQLITE_CONSTRAINT_UNIQUE, 'supporter_review.supporter_id', submit(other, 1));
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_review_decision_check',
			stmt("update supporter_review set status = 'approved' where page_id = ?", page)
		);
		await run(
			stmt(
				`update supporter_review set status = 'approved', decided_at = 2, decided_by = 'staff',
			 decision_id = ? where page_id = ?`,
				fresh(),
				page
			)
		);
		await refusedBy(
			SQLITE_CONSTRAINT_UNIQUE,
			'supporter_review.page_id, supporter_review.version',
			submit(page, 1)
		);
		await refusedBy(SQLITE_CONSTRAINT_CHECK, 'supporter_review_version_check', submit(page, 4));
		expect((await run(submit(other, 1))).rowsAffected).toBe(1);
	});
});

const HASH = (n: number) => n.toString(16).padStart(64, '0');

const insertLink = (n: number, supporterId: string, purpose: string, pageId: string | null) =>
	stmt(
		`insert into supporter_link (token_hash, supporter_id, purpose, supporter_page_id, expires_at, created_at)
		 values (?, ?, ?, ?, 1, 0)`,
		HASH(n),
		supporterId,
		purpose,
		pageId
	);

describe('a supporter link', () => {
	const supporterId = fresh();
	const pageId = fresh();

	beforeAll(async () => {
		await run(insertSupporter(supporterId, 'linked@example.org'));
		await run(
			insertPage(pageId, supporterId, await settingsRow(), {
				slug: 'linked',
				...LIVE,
				status: 'pending',
				published: null
			})
		);
	});

	it('refuses a purpose off the list', async () => {
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_link_purpose_check',
			insertLink(1, supporterId, 'reset', null)
		);
	});

	it('refuses a confirm link naming no page, and a sign-in link naming one', async () => {
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_link_page_check',
			insertLink(2, supporterId, 'confirm', null)
		);
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_link_page_check',
			insertLink(3, supporterId, 'sign_in', pageId)
		);
	});

	it('refuses a token stored as anything but its hash', async () => {
		await refusedBy(
			SQLITE_CONSTRAINT_CHECK,
			'supporter_link_token_hash_check',
			stmt(
				`insert into supporter_link (token_hash, supporter_id, purpose, expires_at, created_at)
				 values ('a-raw-token', ?, 'sign_in', 1, 0)`,
				supporterId
			)
		);
	});

	it('takes a confirm link for a page and a sign-in link', async () => {
		expect((await run(insertLink(4, supporterId, 'confirm', pageId))).rowsAffected).toBe(1);
		expect((await run(insertLink(5, supporterId, 'sign_in', null))).rowsAffected).toBe(1);
	});
});

describe('a gift given through a supporter page', () => {
	const supporterId = fresh();
	const pageId = fresh();

	const insertGift = (supporterPageId: string) =>
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, received_at, created_at, supporter_page_id)
			 values (?, ?, 2500, 'USD', 0, 0, ?)`,
			fresh(),
			CONTACT_ID,
			supporterPageId
		);

	beforeAll(async () => {
		await run(
			stmt(
				`insert into contact (id, kind, display_name, created_at, updated_at)
				 values (?, 'individual', 'Gift Donor', 0, 0)`,
				CONTACT_ID
			)
		);
		await run(insertSupporter(supporterId, 'raising@example.org'));
		await run(insertPage(pageId, supporterId, await settingsRow(), { slug: 'raising', ...LIVE }));
	});

	it('refuses a page that does not exist', async () => {
		const chain = await rejectionCode(() => run(insertGift(fresh())));
		expect(chain).toContain(SQLITE_CONSTRAINT_FOREIGNKEY);
	});

	it('takes the page it was given through', async () => {
		expect((await run(insertGift(pageId))).rowsAffected).toBe(1);
	});
});

/** the plan sqlite picks for `query` with what it binds, one detail per step. */
const planOf = async (query: { toSQL(): { sql: string; params: unknown[] } }) => {
	const { sql, params } = query.toSQL();
	const steps = await all<{ detail: string }>(
		stmt(`explain query plan ${sql}`, ...(params as InValue[]))
	);
	return steps.map((step) => step.detail);
};

describe('freeing an image, which asks whether a supporter page holds it as its photo', () => {
	it('asks through the photo index', async () => {
		const [, metadata] = freeImageStatements(
			createDb(client),
			'019fb500-0000-7000-8000-200000000003'
		);
		const plan = await planOf(metadata);
		expect(plan).toContainEqual(
			expect.stringMatching(
				/^SEARCH supporter_page USING COVERING INDEX supporter_page_photo_id_idx \(photo_id=\?\)/
			)
		);
		expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN supporter_page\b/));
	});
});

describe.each([
	['supporter_link', 'supporter_link_supporter_id_idx'],
	['supporter_session', 'supporter_session_supporter_id_idx']
])('%s, which names a supporter', (table, index) => {
	const expectAskedThroughIndex = (plan: string[]) => {
		expect(plan).toContainEqual(
			expect.stringMatching(
				new RegExp(`^SEARCH ${table} USING COVERING INDEX ${index} \\(supporter_id=\\?\\)`)
			)
		);
		expect(plan).not.toContainEqual(expect.stringMatching(new RegExp(`^SCAN ${table}\\b`)));
	};

	it('is asked through its supporter index whether a supporter is abandoned', async () => {
		expectAskedThroughIndex(await planOf(deleteAbandonedSupporters(createDb(client))));
	});

	it('is checked through its supporter index when a supporter is deleted', async () => {
		const steps = await all<{ detail: string }>(
			stmt('explain query plan delete from supporter where id = ?', null)
		);
		expectAskedThroughIndex(steps.map((step) => step.detail));
	});
});
