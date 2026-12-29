import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultCampaign, defaultDonationPage } from '../../page/defaults';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import {
	donation,
	form,
	giftMatch,
	mintGiftMatchToken,
	page,
	program,
	supporterPage
} from '../db/schema';
import { readGiftTarget } from '../matching/views';
import { emptySupporterTables, pendingPage, STARTED_AT } from '../supporters/fundraiser.testing';
import { signInWithLink } from '../supporters/links';
import { endOwnFundraiser } from '../supporters/pages';
import { ensureDonationPage } from './donation-page';
import { resolveGiftPublicShare } from './gift-share';
import { insertPage } from './page-row.testing';

// resolves the public page a donor shares from /gift/{token}, against a real database so joins,
// campaign state, fundraiser visibility and program archival are read from stored rows.

const CONTACT_ID = '019fba00-0000-7000-8000-0000000000aa';
const FUND = postableId('donationsDeductible');
const ORG_NAME = 'Greenfield Food Bank';
const ORIGIN = 'https://give.example.org';
const REQUEST = new Request(`${ORIGIN}/gift/placeholder`);
const PINNED_ORIGIN = 'https://pinned.example.org';
const PINNED_ENV = { BETTER_AUTH_URL: PINNED_ORIGIN } as Env;
const NOW = Date.parse('2026-11-15T12:00:00.000Z');
const LIVE_AT = new Date(STARTED_AT.getTime() + 60_000);
const END_PAST = Date.parse('2026-11-01T00:00:00.000Z');
const END_FUTURE = Date.parse('2026-12-31T00:00:00.000Z');

let db: Db;
let next = 0;

function freshId(): string {
	next += 1;
	return `019fba00-0000-7000-8000-2000000000${String(next).padStart(2, '0')}`;
}

async function seedContact(): Promise<void> {
	await run(
		stmt(
			`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
			 values (?, 'individual', 'Maya Reyes', 'maya.reyes@example.com', 0, 0)`,
			CONTACT_ID
		)
	);
}

async function recordGift(
	links: { formId?: string | null; programId?: string | null; supporterPageId?: string | null } = {}
): Promise<string> {
	const donationId = freshId();
	const token = mintGiftMatchToken();
	await db.insert(donation).values({
		id: donationId,
		contactId: CONTACT_ID,
		totalMinor: 5_000,
		currency: 'USD',
		feeMinor: 0,
		receivedAt: LIVE_AT,
		formId: links.formId ?? null,
		programId: links.programId ?? null,
		supporterPageId: links.supporterPageId ?? null
	});
	await db.insert(giftMatch).values({
		id: freshId(),
		donationId,
		token
	});
	return token;
}

async function liveFundraiser(title = 'Run for the shelter') {
	const started = await pendingPage(db, { title });
	await signInWithLink(db, new Request(`${ORIGIN}/f/link`), started.token, LIVE_AT);
	const [row] = await db
		.select({ formId: supporterPage.formId, supporterId: supporterPage.supporterId })
		.from(supporterPage)
		.where(eq(supporterPage.id, started.pageId));
	if (!row) throw new Error('the fundraiser was not written');
	return { ...started, ...row };
}

async function pageRow(pageId: string) {
	const [row] = await db.select().from(page).where(eq(page.id, pageId));
	if (!row) throw new Error(`no page ${pageId}`);
	return row;
}

async function insertProgram(name: string, archived = false) {
	const [row] = await db
		.insert(program)
		.values({
			name,
			status: archived ? 'archived' : 'active',
			archivedAt: archived ? LIVE_AT : null
		})
		.returning({ id: program.id, name: program.name });
	if (!row) throw new Error('inserting program returned no row');
	return row;
}

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await run(stmt('delete from program'));
	await seedContact();
});

async function shareOf(token: string, on: Env = {} as Env) {
	const target = await readGiftTarget(db, token);
	if (target === null) return null;
	return resolveGiftPublicShare(db, on, target, REQUEST, ORG_NAME, { now: NOW });
}

describe('resolveGiftPublicShare', () => {
	it('returns null from readGiftTarget for an unknown token', async () => {
		expect(await readGiftTarget(db, mintGiftMatchToken())).toBeNull();
	});

	it('upgrades a non-loopback http BETTER_AUTH_URL pin to https', async () => {
		const token = await recordGift();

		const result = await shareOf(token, { BETTER_AUTH_URL: 'http://pinned.example.org' } as Env);

		expect(result).toEqual({
			sharing: {
				url: 'https://pinned.example.org/',
				message: `Donate to ${ORG_NAME}`
			},
			subject: 'donate-page'
		});
	});

	it('shares a live supporter fundraiser at /f/{slug} on the pinned origin when set', async () => {
		const fundraiser = await liveFundraiser('Maya’s 10k for Greenfield');
		const token = await recordGift({
			formId: fundraiser.formId,
			supporterPageId: fundraiser.pageId
		});

		const result = await shareOf(token, PINNED_ENV);

		expect(result).toEqual({
			sharing: {
				url: `${PINNED_ORIGIN}/f/${fundraiser.slug}`,
				message: 'Maya’s 10k for Greenfield'
			},
			subject: 'campaign'
		});
	});

	it('falls back to / when a supporter fundraiser is pending', async () => {
		const pending = await pendingPage(db, { title: 'Unconfirmed run' });
		const [row] = await db
			.select({ formId: supporterPage.formId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pending.pageId));
		if (!row) throw new Error('the pending fundraiser was not written');
		const token = await recordGift({
			formId: row.formId,
			supporterPageId: pending.pageId
		});

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: {
				url: `${ORIGIN}/`,
				message: `Donate to ${ORG_NAME}`
			},
			subject: 'donate-page'
		});
	});

	it('falls back to / when a supporter fundraiser is hidden', async () => {
		const fundraiser = await liveFundraiser('Hidden run');
		await db
			.update(supporterPage)
			.set({ hiddenAt: LIVE_AT })
			.where(eq(supporterPage.id, fundraiser.pageId));
		const token = await recordGift({
			formId: fundraiser.formId,
			supporterPageId: fundraiser.pageId
		});

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: {
				url: `${ORIGIN}/`,
				message: `Donate to ${ORG_NAME}`
			},
			subject: 'donate-page'
		});
	});

	it('falls back to / when a supporter fundraiser has ended', async () => {
		const fundraiser = await liveFundraiser('Finished run');
		await endOwnFundraiser(db, fundraiser.supporterId, fundraiser.pageId, LIVE_AT);
		const token = await recordGift({
			formId: fundraiser.formId,
			supporterPageId: fundraiser.pageId
		});

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: {
				url: `${ORIGIN}/`,
				message: `Donate to ${ORG_NAME}`
			},
			subject: 'donate-page'
		});
	});

	it('falls back to / when a live supporter fundraiser has passed its planned end date', async () => {
		const fundraiser = await liveFundraiser('Scheduled run');
		await db
			.update(supporterPage)
			.set({ endsAt: new Date(END_PAST), endsZone: 'UTC' })
			.where(eq(supporterPage.id, fundraiser.pageId));
		const token = await recordGift({
			formId: fundraiser.formId,
			supporterPageId: fundraiser.pageId
		});

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: {
				url: `${ORIGIN}/`,
				message: `Donate to ${ORG_NAME}`
			},
			subject: 'donate-page'
		});
	});

	it('shares a published running campaign with its share message on the pinned origin when set', async () => {
		const pageId = await insertPage(
			db,
			'campaign',
			{
				...defaultCampaign(),
				heading: 'Coats for Kids',
				shareMessage: 'Help keep kids warm this winter',
				endsAt: END_FUTURE,
				endsZone: 'UTC'
			},
			{ published: true }
		);
		const campaign = await pageRow(pageId);
		const token = await recordGift({ formId: campaign.formId });

		const result = await shareOf(token, PINNED_ENV);

		expect(result).toEqual({
			sharing: {
				url: `${PINNED_ORIGIN}/${campaign.slug}`,
				message: 'Help keep kids warm this winter'
			},
			subject: 'campaign'
		});
	});

	it('falls back to the campaign heading when shareMessage is whitespace-only', async () => {
		const campaign = await pageRow(
			await insertPage(
				db,
				'campaign',
				{ ...defaultCampaign(), heading: 'Warm shelter drive', shareMessage: '   ' },
				{ published: true }
			)
		);

		const result = await shareOf(await recordGift({ formId: campaign.formId }));

		expect(result).toEqual({
			sharing: { url: `${ORIGIN}/${campaign.slug}`, message: 'Warm shelter drive' },
			subject: 'campaign'
		});
	});

	it('uses the campaign heading, or its name when blank, when shareMessage is unset', async () => {
		const withHeading = await pageRow(
			await insertPage(
				db,
				'campaign',
				{ ...defaultCampaign(), heading: 'Spring pantry drive' },
				{ published: true }
			)
		);
		const withoutHeading = await pageRow(
			await insertPage(db, 'campaign', { ...defaultCampaign(), heading: '' }, { published: true })
		);

		const headed = await shareOf(await recordGift({ formId: withHeading.formId }));
		const named = await shareOf(await recordGift({ formId: withoutHeading.formId }));

		expect(headed).toEqual({
			sharing: { url: `${ORIGIN}/${withHeading.slug}`, message: 'Spring pantry drive' },
			subject: 'campaign'
		});
		expect(named).toEqual({
			sharing: { url: `${ORIGIN}/${withoutHeading.slug}`, message: withoutHeading.name },
			subject: 'campaign'
		});
	});

	it('falls back from an ended campaign to / when there is no active program', async () => {
		const ended = await pageRow(
			await insertPage(
				db,
				'campaign',
				{ ...defaultCampaign(), endsAt: END_PAST, endsZone: 'UTC' },
				{ published: true }
			)
		);
		const token = await recordGift({ formId: ended.formId });

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: { url: `${ORIGIN}/`, message: `Donate to ${ORG_NAME}` },
			subject: 'donate-page'
		});
	});

	it('falls back from an ended campaign to an active program when the gift names one', async () => {
		const active = await insertProgram('Mobile pantry');
		const ended = await pageRow(
			await insertPage(
				db,
				'campaign',
				{ ...defaultCampaign(), endsAt: END_PAST, endsZone: 'UTC' },
				{ published: true }
			)
		);
		const token = await recordGift({ formId: ended.formId, programId: active.id });

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: { url: `${ORIGIN}/programs/${active.id}`, message: 'Give to Mobile pantry' },
			subject: 'program'
		});
	});

	it('falls back from an unpublished campaign to /', async () => {
		const draft = await pageRow(
			await insertPage(db, 'campaign', defaultCampaign(), { published: false })
		);
		const token = await recordGift({ formId: draft.formId });

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: { url: `${ORIGIN}/`, message: `Donate to ${ORG_NAME}` },
			subject: 'donate-page'
		});
	});

	it('prefers a live fundraiser or running published campaign over an active program on the same gift', async () => {
		const active = await insertProgram('Winter shelter');
		const fundraiser = await liveFundraiser('Maya’s 10k for Greenfield');
		const fundraiserToken = await recordGift({
			formId: fundraiser.formId,
			supporterPageId: fundraiser.pageId,
			programId: active.id
		});
		const campaign = await pageRow(
			await insertPage(
				db,
				'campaign',
				{
					...defaultCampaign(),
					heading: 'Coats for Kids',
					endsAt: END_FUTURE,
					endsZone: 'UTC'
				},
				{ published: true }
			)
		);
		const campaignToken = await recordGift({ formId: campaign.formId, programId: active.id });

		expect(await shareOf(fundraiserToken)).toEqual({
			sharing: {
				url: `${ORIGIN}/f/${fundraiser.slug}`,
				message: 'Maya’s 10k for Greenfield'
			},
			subject: 'campaign'
		});
		expect(await shareOf(campaignToken)).toEqual({
			sharing: {
				url: `${ORIGIN}/${campaign.slug}`,
				message: 'Coats for Kids'
			},
			subject: 'campaign'
		});
	});

	it('shares an active program gift on the donation page form at /programs/{id} on the pinned origin when set', async () => {
		const active = await insertProgram('School breakfasts');
		const donationPage = await ensureDonationPage(db);
		const token = await recordGift({ formId: donationPage.formId, programId: active.id });

		const result = await shareOf(token, PINNED_ENV);

		expect(result).toEqual({
			sharing: {
				url: `${PINNED_ORIGIN}/programs/${active.id}`,
				message: 'Give to School breakfasts'
			},
			subject: 'program'
		});
	});

	it('falls back to / when the gift program is archived', async () => {
		const archived = await insertProgram('Retired pantry', true);
		const donationPage = await ensureDonationPage(db);
		const token = await recordGift({ formId: donationPage.formId, programId: archived.id });

		const result = await shareOf(token);

		expect(result).toEqual({
			sharing: { url: `${ORIGIN}/`, message: `Donate to ${ORG_NAME}` },
			subject: 'donate-page'
		});
	});

	it('uses the Donation page share message for plain, embedded and staff gifts', async () => {
		await insertPage(db, 'donation_page', {
			...defaultDonationPage(),
			shareMessage: 'Join Greenfield in feeding neighbors'
		});
		const donationPage = await pageRow(
			(await db.select({ id: page.id }).from(page).where(eq(page.type, 'donation_page')))[0]!.id
		);
		const [embedded] = await db
			.insert(form)
			.values({ name: 'Homepage embed', revenueAccountId: FUND, currency: 'USD', status: 'live' })
			.returning({ id: form.id });
		if (!embedded) throw new Error('inserting embedded form returned no row');

		for (const formId of [donationPage.formId, embedded.id, null]) {
			const token = await recordGift({ formId });
			const result = await shareOf(token);
			expect(result).toEqual({
				sharing: {
					url: `${ORIGIN}/`,
					message: 'Join Greenfield in feeding neighbors'
				},
				subject: 'donate-page'
			});
		}
	});

	it('uses the Donation page heading, falling back to Donate to {orgName} on blank content or missing page, on the pinned origin when set', async () => {
		await insertPage(db, 'donation_page', {
			...defaultDonationPage(),
			heading: 'Feed Cincinnati with us',
			shareMessage: '   '
		});
		const headed = await shareOf(await recordGift(), PINNED_ENV);
		expect(headed).toEqual({
			sharing: { url: `${PINNED_ORIGIN}/`, message: 'Feed Cincinnati with us' },
			subject: 'donate-page'
		});

		await insertPage(db, 'donation_page', {
			...defaultDonationPage(),
			heading: ''
		});
		const blankHeading = await shareOf(await recordGift());
		expect(blankHeading).toEqual({
			sharing: { url: `${ORIGIN}/`, message: `Donate to ${ORG_NAME}` },
			subject: 'donate-page'
		});

		await run(stmt('delete from page'));
		const bare = await shareOf(await recordGift());
		expect(bare).toEqual({
			sharing: { url: `${ORIGIN}/`, message: `Donate to ${ORG_NAME}` },
			subject: 'donate-page'
		});
	});
});
