import { eq } from 'drizzle-orm';
import { run, stmt } from '$lib/server/db/database.testing';
import type { Page } from '../../page/catalog';
import { defaultCampaign, defaultDonationPage } from '../../page/defaults';
import type { PageType } from '../../page/keys';
import { postableId } from '../db/accounts';
import type { Db } from '../db/client';
import { form, page } from '../db/schema';
import { ensureDonationPage } from './donation-page';
import { endCampaign } from './end';

// a page and its owned settings row, put in for a spec that needs one. not a spec itself — no
// project's `include` matches this name — and nothing in the app imports it.

/** the donation settings of a page `insertPage` puts in, as its settings row holds them. */
export const SETTINGS = {
	revenueAccountId: postableId('donationsDeductible'),
	minMinor: 500,
	maxMinor: 100_000,
	currency: 'USD',
	programMode: 'none',
	programId: null,
	suggestedAmounts: '[2500,5000]',
	benefitDescription: null,
	benefitValueMinor: null
} as const satisfies Partial<typeof form.$inferInsert>;

export const CAMPAIGN_NAME = 'Winter coat drive';

let sequence = 0;

/** a campaign document whose cover photo is `imageId`, and which places no other photo. */
export function heroShowing(imageId: string): Page {
	return { ...defaultCampaign(), hero: { imageId, alt: null } };
}

/**
 * a page of `type` holding `content`, published where `published` says so, with `settings` over
 * `SETTINGS` on its settings row. the Home page is always published, and there is one, so it
 * replaces any other.
 */
export async function insertPage(
	db: Db,
	type: PageType,
	content: Page = defaultCampaign(),
	{
		published = type === 'donation_page',
		settings = {}
	}: { published?: boolean; settings?: Partial<typeof form.$inferInsert> } = {}
): Promise<string> {
	if (type === 'donation_page') {
		await run(stmt("delete from page where type = 'donation_page'"));
	}
	sequence += 1;
	const [owned] = await db
		.insert(form)
		.values({
			...SETTINGS,
			name: `settings ${sequence}`,
			status: published ? 'live' : 'draft',
			...settings
		})
		.returning({ id: form.id });
	if (!owned) throw new Error('inserting the fixture form returned no row');
	const campaign = type === 'campaign';
	const [row] = await db
		.insert(page)
		.values({
			type,
			name: campaign ? CAMPAIGN_NAME : null,
			slug: campaign ? `winter-coats-${sequence}` : null,
			formId: owned.id,
			content: JSON.stringify(content),
			published,
			firstPublishedAt: published ? new Date() : null
		})
		.returning({ id: page.id });
	if (!row) throw new Error('inserting the fixture page returned no row');
	return row.id;
}

/** the Home page made where there is none, holding the default with `over` on it. */
export async function donationPageShowing(db: Db, over: Partial<Page>): Promise<void> {
	const { id } = await ensureDonationPage(db);
	const content = JSON.stringify({ ...defaultDonationPage(), ...over });
	await db.update(page).set({ content }).where(eq(page.id, id));
}

/**
 * a campaign in `state` put over the existing settings row `formId`, for a spec whose row is already
 * written and which needs a page to own it.
 */
export async function campaignOwning(
	formId: string,
	state: 'never_published' | 'ended'
): Promise<void> {
	const ended = state === 'ended';
	await run(
		stmt(
			`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
			 values (?, 'campaign', ?, ?, ?, ?, ?, ?, 0, 0)`,
			crypto.randomUUID(),
			CAMPAIGN_NAME,
			`winter-coats-${(sequence += 1)}`,
			formId,
			JSON.stringify({ ...defaultCampaign(), ...(ended ? { endsAt: 1, endsZone: 'UTC' } : {}) }),
			ended ? 1 : 0,
			ended ? 0 : null
		)
	);
}

/** ends the published campaign `pageId` as End does; throws where it did not. */
export async function endAsItStands(db: Db, pageId: string): Promise<void> {
	const outcome = await endCampaign(db, pageId, 'current', Date.now());
	if (outcome !== 'ended') {
		throw new Error(`the fixture campaign ${pageId} did not end: ${outcome}`);
	}
}
