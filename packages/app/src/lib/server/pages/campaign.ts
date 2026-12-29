import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { titleHeading } from '../../donate/page-view';
import type { WayToHelp } from '../../donate/sections/types';
import { NEW_FORM } from '../../forms/new-form';
import { defaultCampaign } from '../../page/defaults';
import { endDayOf } from '../../page/end-date';
import { hasEnded, stateAt } from '../../page/ended';
import { imageSrc } from '../../page/image-src';
import type { PageState } from '../../page/keys';
import { freeSlug } from '../../page/slug';
import type { Db } from '../db/client';
import { form, page, type Page } from '../db/schema';
import { formInputValuesFrom, type ParsedForm, parseFormInput } from '../forms/form-input';
import { ownedFormInsert } from '../forms/queries';
import { readContent } from './document';
import { ensureDonationPage } from './donation-page';
import { raisedByCampaignForm, smartGoal } from './goal';
import { campaignName } from './page-writer';
import { addressTaken, heldAddresses, ownedName, readOwnedRow, SLUG_ATTEMPTS } from './queries';

// a campaign's reads and its making. New campaign makes one page and the settings row it owns in
// one `batch()`:
// - the settings are the Donation page's live row copied (made first where there is none yet,
//   ./donation-page.ts), with the program left for the campaign to choose and the row not live, so
//   it takes no gift before the campaign is published and `deleteNeverPublishedCampaign`
//   (./queries.ts) can still take it away.
// - the page is the clean default campaign (`defaultCampaign` in ../../page/defaults.ts) under
//   the name, of no campaign type, never published, at the address its name suggests or the first
//   free `-2`, `-3`.

/** a campaign that answers at its address: `page_name_check` holds every campaign to a name. */
export type ServedCampaign = Page & {
	readonly name: string;
	/** its end has come, so its page says so in place of taking gifts. */
	readonly ended: boolean;
};

/**
 * the published campaign at `slug`, or `null` where none answers there: a campaign not published
 * holds its slug and answers nothing at it, ended or not. `ended` is as of `now`.
 */
export async function readServedCampaign(
	db: Db,
	slug: string,
	now: number
): Promise<ServedCampaign | null> {
	const [row] = await db
		.select()
		.from(page)
		.where(and(eq(page.type, 'campaign'), eq(page.slug, slug), eq(page.published, true)));
	if (!row) return null;
	return { ...row, name: campaignName(row), ended: hasEnded(row, now) };
}

/**
 * the campaigns a donor page lists: every one `readServedCampaign` finds at its address and not
 * ended as of `now`, newest first by `first_published_at`. with `programId`, only those whose
 * donation form gives to that program alone. one the read rule refuses is left out: its title and
 * photo can't be read.
 *
 * nothing here reads the form's served config. what refuses a campaign's config refuses the page
 * this list stands on too, and then no list is drawn. the exception is a campaign whose own ways to
 * give or benefit leave nothing to pay with: it is listed, and its page says it takes no gifts.
 */
export async function readRunningCampaigns(
	db: Db,
	now: number,
	programId?: string
): Promise<WayToHelp[]> {
	const rows = await db
		.select({ page })
		.from(page)
		.innerJoin(form, eq(form.id, page.formId))
		.where(
			and(
				eq(page.type, 'campaign'),
				eq(page.published, true),
				isNotNull(page.slug),
				...(programId === undefined
					? []
					: [eq(form.programMode, 'pinned'), eq(form.programId, programId)])
			)
		)
		.orderBy(desc(page.firstPublishedAt), desc(page.id));
	return rows.flatMap(({ page: row }) => {
		// before the read rule: a campaign that ended stays published, and there are more every year.
		if (hasEnded(row, now)) return [];
		const read = readContent(row);
		if (!read.ok) return [];
		const { heading, hero } = read.page;
		const name = campaignName(row);
		return [
			{
				href: `/${row.slug}`,
				// the title its own page draws; a campaign always has a name, so it never falls to `org`'s
				name: titleHeading(heading, { type: 'campaign', pageName: name, org: { name } }),
				photoSrc: hero === undefined ? null : imageSrc(hero.imageId)
			}
		];
	});
}

/** a campaign as the Campaigns list reads it: its row, its gifts' total, and its page's goal, banner and end. */
export type CampaignListing = Pick<Page, 'id' | 'formId' | 'slug' | 'updatedAt'> & {
	name: string;
	state: PageState;
	/** what its goal bar says it has raised. */
	raisedMinor: number;
	/** the goal its bar states, a smart one at the step its gifts have reached; null for none. */
	goalMinor: number | null;
	/** the address of its banner; null where it has none. */
	banner: string | null;
	/** its end, and the day it closes on in the zone it was chosen in; null for no end. */
	end: { readonly at: number; readonly day: string } | null;
	/** the read rule refuses its content, so a null goal or banner here is one not known. */
	unreadable: boolean;
};

/**
 * every campaign, newest first, its `state` as of `now`. the Donation page is no campaign and is
 * not among them. content the read rule refuses is listed without its goal, banner and end, and
 * logged, so one broken page leaves every other campaign on the list and its own editor reachable.
 */
export async function readCampaigns(db: Db, now: number): Promise<CampaignListing[]> {
	const [rows, raised] = await Promise.all([
		db
			.select()
			.from(page)
			.where(eq(page.type, 'campaign'))
			.orderBy(desc(page.createdAt), desc(page.id)),
		raisedByCampaignForm(db)
	]);
	return rows.map((row) => {
		// absent only for a campaign made between the two reads, which has raised nothing.
		const raisedMinor = raised.get(row.formId) ?? 0;
		const listed = {
			id: row.id,
			formId: row.formId,
			slug: row.slug,
			updatedAt: row.updatedAt,
			name: campaignName(row),
			state: stateAt(row, now),
			raisedMinor
		};
		const read = readContent(row);
		if (!read.ok) return { ...listed, goalMinor: null, banner: null, end: null, unreadable: true };
		const { goalMinor, goalSmart, hero, endsAt } = read.page;
		const day = endDayOf(read.page);
		return {
			...listed,
			goalMinor: goalSmart ? smartGoal(raisedMinor) : (goalMinor ?? null),
			banner: hero === undefined ? null : imageSrc(hero.imageId),
			end: endsAt === undefined || day === null ? null : { at: endsAt, day },
			unreadable: false
		};
	});
}

export type NewCampaign = { name: string };

/** makes a campaign from New campaign's name, and names its page. */
export async function createCampaign(db: Db, request: NewCampaign): Promise<{ pageId: string }> {
	const donationPage = await ensureDonationPage(db);
	const copied = await readOwnedRow(db, donationPage);
	const settings = parseFormInput({
		...formInputValuesFrom(copied),
		name: ownedName(request.name),
		status: NEW_FORM.status,
		program_mode: NEW_FORM.program_mode,
		program_id: NEW_FORM.program_id
	});
	if (!settings.ok) {
		throw new Error(
			`the Donation page's settings fail the form rule: ${JSON.stringify(settings.errors)}`
		);
	}
	const pageId = await insertCampaign(db, { name: request.name, settings: settings.value });
	return { pageId };
}

/**
 * the page and its owned settings row in one `batch()`, at the first address free when read. a
 * campaign or fundraiser taking that address between the read and the batch fails it whole
 * (`addressTaken`), and the next attempt reads the addresses again.
 */
async function insertCampaign(
	db: Db,
	campaign: NewCampaign & { settings: ParsedForm }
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
						formId: owned.id,
						content: JSON.stringify(defaultCampaign()),
						published: false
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
