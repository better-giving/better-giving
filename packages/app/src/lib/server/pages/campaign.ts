import { and, desc, eq, inArray } from 'drizzle-orm';
import { NEW_FORM } from '../../forms/new-form';
import type { Page as PageDocument } from '../../page/catalog';
import { defaultCampaign } from '../../page/defaults';
import { endDayOf } from '../../page/end-date';
import { imageSrc } from '../../page/image-src';
import { stateAt } from '../../page/ended';
import { MAX_FORM_NAME } from '../../forms/input-schema';
import { freeSlug } from '../../page/slug';
import type { Db } from '../db/client';
import { page, type Page } from '../db/schema';
import { formInputValuesFrom, type ParsedForm, parseFormInput } from '../forms/form-input';
import { ownedFormInsert, readForm } from '../forms/queries';
import { readDocument } from './document';
import { ensureDonationPage } from './donation-page';
import { addressTaken, heldAddresses, SLUG_ATTEMPTS } from './queries';

// a campaign's reads and its making. New campaign makes one page and the settings row it owns in
// one `batch()`:
// - the settings are the Donation page's live row copied (made first where there is none yet,
//   ./donation-page.ts), with the program left for the campaign to choose — by hand or at the
//   first publish — and the row not live, so it takes no gift before that publish and
//   `deleteNeverPublishedCampaign` (./queries.ts) can still take it away. the draft carries the
//   same settings, since publish is what copies a draft's onto the row.
// - the page is the clean default campaign (`defaultCampaign` in ../../page/defaults.ts) under
//   the name, of no campaign type, never published, at the address its name suggests or the first
//   free `-2`, `-3`.

/** a campaign that answers at its address: `page_name_check` holds every campaign to a name. */
export type ServedCampaign = Page & {
	readonly name: string;
	readonly state: 'live' | 'ended';
};

/**
 * the campaign at `slug` — live, drawn from its published page, or ended, drawn as having ended —
 * or `null` where none answers there. a never-published campaign's slug is held but answers nothing.
 * `state` is as of `now`: `ended` too for a live campaign past its published end (`isEnded`).
 */
export async function readServedCampaign(
	db: Db,
	slug: string,
	now: number
): Promise<ServedCampaign | null> {
	const [row] = await db
		.select()
		.from(page)
		.where(
			and(eq(page.type, 'campaign'), eq(page.slug, slug), inArray(page.state, ['live', 'ended']))
		);
	if (!row) return null;
	return { ...row, state: stateAt(row, now) } as ServedCampaign;
}

/**
 * the name donors were last shown: the published document's, which a rename reaches at Publish,
 * or the row's where the published page names none or no longer reads.
 */
export function publishedName(row: ServedCampaign): string {
	if (row.published === null) return row.name;
	const read = readDocument(row, 'published', row.published);
	return read.ok ? (read.page.name ?? row.name) : row.name;
}

/** a campaign as the Campaigns list reads it: its row, and its draft's goal, banner and end. */
export type CampaignListing = Pick<Page, 'id' | 'formId' | 'slug' | 'state' | 'updatedAt'> & {
	name: string;
	goalMinor: number | null;
	/** the address of the draft's banner; null where it has none. */
	banner: string | null;
	/**
	 * the draft's end — or, for a campaign ended by its end date or whose draft is refused, the
	 * published one — and the day it closes on in the zone it was chosen in; null for no end.
	 */
	end: { readonly at: number; readonly day: string } | null;
	/**
	 * it is stored as ended, by End or by another campaign taking its address after its end date
	 * (`planSlugMove` in ./queries.ts). the day it ended is not stored, and `end` may not be it.
	 */
	endDayUnknown: boolean;
	/** the read rule refuses its draft, so a null goal, banner or end here is one not known. */
	draftRefused: boolean;
};

/**
 * every campaign, newest first. the Donation page is no campaign and is not among them. a draft
 * the read rule refuses is listed without its goal and banner, on its published end, and logged, so
 * one broken draft leaves every other campaign on the list and its own editor reachable. `state` is
 * as of `now`: `ended` too for a live campaign past its published end (`isEnded`).
 */
export async function readCampaigns(db: Db, now: number): Promise<CampaignListing[]> {
	const rows = await db
		.select({
			id: page.id,
			formId: page.formId,
			name: page.name,
			slug: page.slug,
			state: page.state,
			updatedAt: page.updatedAt,
			draft: page.draft,
			published: page.published
		})
		.from(page)
		.where(eq(page.type, 'campaign'))
		.orderBy(desc(page.createdAt), desc(page.id));
	return rows.map(({ draft, published, name, ...stored }) => {
		const row = {
			...stored,
			state: stateAt({ ...stored, published }, now),
			endDayUnknown: stored.state === 'ended'
		};
		// unreachable: `page_name_check` refuses a campaign without a name.
		if (name === null) throw new Error(`campaign ${row.id} has no name`);
		const parsed = readDocument({ id: row.id, type: 'campaign' }, 'draft', draft);
		if (!parsed.ok) {
			const end = publishedEnd(row.id, published);
			return { ...row, name, goalMinor: null, banner: null, end, draftRefused: true };
		}
		const endedOn =
			stored.state === 'live' && row.state === 'ended' ? publishedEnd(row.id, published) : null;
		const hero = parsed.page.hero?.imageId;
		return {
			...row,
			name,
			goalMinor: parsed.page.goalMinor ?? null,
			banner: hero === undefined ? null : imageSrc(hero),
			end: endedOn ?? endOf(parsed.page),
			draftRefused: false
		};
	});
}

/** a page document's end and the day it closes on, in the zone it was chosen in; null for none. */
function endOf(document: PageDocument): CampaignListing['end'] {
	const day = endDayOf(document);
	return document.endsAt === undefined || day === null ? null : { at: document.endsAt, day };
}

/** the published document's end, where the document passes the read rule; null otherwise. */
function publishedEnd(id: string, published: string | null): CampaignListing['end'] {
	if (published === null) return null;
	const parsed = readDocument({ id, type: 'campaign' }, 'published', published);
	return parsed.ok ? endOf(parsed.page) : null;
}

export type NewCampaign = { name: string };

/** makes a campaign from New campaign's name, and names its page. */
export async function createCampaign(db: Db, request: NewCampaign): Promise<{ pageId: string }> {
	const donationPage = await ensureDonationPage(db);
	const copied = await readForm(db, donationPage.formId);
	if (copied === null) {
		throw new Error(`the Donation page's settings row ${donationPage.formId} is gone`);
	}
	const settings = parseFormInput({
		...formInputValuesFrom(copied),
		name: request.name.slice(0, MAX_FORM_NAME),
		status: NEW_FORM.status,
		program_mode: NEW_FORM.program_mode,
		program_id: NEW_FORM.program_id
	});
	if (!settings.ok) {
		throw new Error(
			`the Donation page's settings fail the form rule: ${JSON.stringify(settings.errors)}`
		);
	}
	const draft: PageDocument = {
		...defaultCampaign(),
		name: request.name,
		settings: {
			revenueAccountId: copied.revenueAccountId,
			minMinor: copied.minMinor,
			maxMinor: copied.maxMinor,
			currency: copied.currency,
			programMode: settings.value.programMode,
			programId: settings.value.programId,
			suggestedAmounts: copied.suggestedAmounts,
			allowedOrigins: copied.allowedOrigins,
			benefitDescription: settings.value.benefitDescription,
			benefitValueMinor: settings.value.benefitValueMinor
		}
	};
	const pageId = await insertCampaign(db, {
		name: request.name,
		settings: settings.value,
		draft: JSON.stringify(draft)
	});
	return { pageId };
}

/**
 * the page and its owned settings row in one `batch()`, at the first address free when read. a
 * campaign or fundraiser taking that address between the read and the batch fails it whole
 * (`addressTaken`), and the next attempt reads the addresses again.
 */
async function insertCampaign(
	db: Db,
	campaign: NewCampaign & { settings: ParsedForm; draft: string }
): Promise<string> {
	for (let attempt = 1; ; attempt += 1) {
		const held = await heldAddresses(db);
		const owned = ownedFormInsert(db, campaign.settings);
		try {
			const [, [made]] = await db.batch([
				owned.statement,
				db
					.insert(page)
					.values({
						type: 'campaign',
						name: campaign.name,
						slug: freeSlug(campaign.name, held),
						state: 'never_published',
						formId: owned.id,
						draft: campaign.draft
					})
					.returning({ id: page.id })
			]);
			if (!made) throw new Error('inserting the campaign returned no row');
			return made.id;
		} catch (error) {
			if (attempt === SLUG_ATTEMPTS || !addressTaken(error)) {
				throw error;
			}
		}
	}
}
