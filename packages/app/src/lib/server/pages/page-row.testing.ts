import { eq } from 'drizzle-orm';
import type { Page } from '../../page/catalog';
import { defaultCampaign, defaultDonationPage } from '../../page/defaults';
import type { PageType } from '../../page/keys';
import { postableId } from '../db/accounts';
import type { Db } from '../db/client';
import { form, page } from '../db/schema';
import { ensureDonationPage } from './donation-page';
import { endCampaign, readPage } from './queries';
import { run, stmt } from '$lib/server/db/database.testing';

// a page and its owned settings row, put in for a spec that needs one. not a spec itself — no
// project's `include` matches this name — and nothing in the app imports it.

export const SETTINGS = {
	revenueAccountId: postableId('donationsDeductible'),
	minMinor: 500,
	maxMinor: 100_000,
	currency: 'USD',
	programMode: 'none',
	programId: null,
	suggestedAmounts: [2500, 5000],
	allowedOrigins: [],
	benefitDescription: null,
	benefitValueMinor: null
} as const satisfies Page['settings'];

export const CAMPAIGN_NAME = 'Winter coat drive';

let sequence = 0;

/** a campaign document whose cover photo is `imageId`, and which places no other photo. */
export function heroShowing(imageId: string): Page {
	return { ...defaultCampaign(), settings: SETTINGS, hero: { imageId, alt: null } };
}

/**
 * a page of `type` whose draft is `draft`, published as `live` where that is given. the Donation
 * page is always live, and there is one, so it replaces any other.
 */
export async function insertPage(
	db: Db,
	type: PageType,
	draft: Page = { ...defaultCampaign(), settings: SETTINGS },
	live: Page | null = type === 'donation_page' ? draft : null
): Promise<string> {
	if (type === 'donation_page') {
		await run(stmt("delete from page where type = 'donation_page'"));
	}
	sequence += 1;
	const [owned] = await db
		.insert(form)
		.values({
			name: `settings ${sequence}`,
			revenueAccountId: SETTINGS.revenueAccountId,
			currency: 'USD'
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
			state: live === null ? 'never_published' : 'live',
			formId: owned.id,
			draft: JSON.stringify(draft),
			published: live === null ? null : JSON.stringify(live)
		})
		.returning({ id: page.id });
	if (!row) throw new Error('inserting the fixture page returned no row');
	return row.id;
}

/** the Donation page made where there is none, live and drafted alike as the default with `over` on it. */
export async function donationPageShowing(db: Db, over: Partial<Page>): Promise<void> {
	const { id } = await ensureDonationPage(db);
	const document = JSON.stringify({ ...defaultDonationPage(), ...over });
	await db.update(page).set({ draft: document, published: document }).where(eq(page.id, id));
}

/**
 * a campaign in `state` put over the existing settings row `formId`, for a spec whose row is already
 * written and which needs a page to own it.
 */
export async function campaignOwning(
	formId: string,
	state: 'never_published' | 'ended'
): Promise<void> {
	await run(
		stmt(
			`insert into page (id, type, name, slug, state, form_id, draft, published, created_at, updated_at)
		 values (?, 'campaign', ?, ?, ?, ?, '{}', ?, 0, 0)`,
			crypto.randomUUID(),
			CAMPAIGN_NAME,
			`winter-coats-${(sequence += 1)}`,
			state,
			formId,
			state === 'ended' ? '{}' : null
		)
	);
}

/** ends the live campaign `pageId` as End does, at the version it stands at; throws where it did not. */
export async function endAsItStands(db: Db, pageId: string): Promise<void> {
	const row = await readPage(db, pageId);
	if (row === null || !(await endCampaign(db, pageId, row.updatedAt))) {
		throw new Error(`the fixture campaign ${pageId} did not end`);
	}
}
