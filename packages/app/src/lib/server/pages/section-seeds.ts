import { groupedEntry } from '../../forms/amounts';
import type { Page as PageDocument } from '../../page/catalog';
import type {
	CampaignGeneralSeed,
	CampaignGoalSeed,
	CampaignGivingSeed,
	CampaignBenefitSeed,
	CampaignEndSeed,
	CampaignMediaSeed,
	CampaignSettingsSeed,
	DonationPageAboutSeed,
	DonationPageGeneralSeed,
	DonationPageGivingSeed,
	DonationPageSettingsSeed,
	PageStatus,
	PlacedPhoto
} from '../../page/edit-forms';
import { endDayOf } from '../../page/end-date';
import { hasEnded, stateAt } from '../../page/ended';
import { imageSrc } from '../../page/image-src';
import { shownVideos, type VideoCardSeed, VIDEOS_MAX } from '../../page/videos';
import type { RichTextDocument } from '../../rich-text/document';
import type { Db } from '../db/client';
import type { Page } from '../db/schema';
import { readableContent } from './document';
import { readEditorSettings } from './editor';
import { readOwnedRow } from './queries';

// what a page's edit screen is drawn with: each section card's seed ($lib/page/edit-forms.ts) and
// where the page stands, read from the page row and the settings row it owns.
//
// the seeds read content the read rule passes, so a loader asks `isUnreadable` in ./editor.ts
// first and draws its notice in their place where the rule refuses it.

const BLANK_STORY: RichTextDocument = { type: 'doc', content: [{ type: 'paragraph' }] };

const DONATION_PAGE_ADDRESS = '/';

const placed = (imageId: string | undefined): PlacedPhoto | null =>
	imageId === undefined ? null : { imageId, src: imageSrc(imageId) };

function videoSeed(content: Pick<PageDocument, 'videos'>): VideoCardSeed {
	const videos = shownVideos(content.videos);
	return { videos, count: videos.length, cap: VIDEOS_MAX };
}

/**
 * a campaign's cards' seeds. what the site can take is read off `origin`, the origin the request
 * arrived on (`readEditorSettings`).
 */
export async function readCampaignEditSeeds(
	db: Db,
	env: unknown,
	row: Page,
	origin: string
): Promise<{
	general: CampaignGeneralSeed;
	media: CampaignMediaSeed;
	videos: VideoCardSeed;
	goal: CampaignGoalSeed;
	giving: CampaignGivingSeed;
	benefit: CampaignBenefitSeed;
	end: CampaignEndSeed;
	settings: CampaignSettingsSeed;
}> {
	const content = readableContent(row);
	const read = await readEditorSettings(db, env, row, origin);
	const { suggestedAmounts: amounts } = await readOwnedRow(db, row);
	const labelOf = new Map(
		(content.amountLabels ?? []).map((each) => [each.amountMinor, each.label])
	);
	return {
		general: {
			boxes: { name: row.name ?? '', slug: row.slug ?? '' }
		},
		media: {
			boxes: {
				hero_image_id: content.hero?.imageId ?? '',
				share_message: content.shareMessage ?? ''
			},
			hero: placed(content.hero?.imageId),
			story: content.story ?? BLANK_STORY
		},
		videos: videoSeed(content),
		goal: {
			boxes: {
				goal_mode: content.goalSmart ? 'smart' : content.goalMinor === undefined ? 'none' : 'fixed',
				goal_amount:
					content.goalMinor === undefined ? '' : groupedEntry(content.goalMinor, read.currency)
			},
			currency: read.currency
		},
		giving: {
			boxes: {
				min_minor: read.boxes.min_minor,
				max_minor: read.boxes.max_minor,
				amount: amounts.map((minor) => groupedEntry(minor, read.currency)),
				amount_label: amounts.map((minor) => labelOf.get(minor) ?? '')
			},
			currency: read.currency
		},
		settings: {
			...donationBox(read),
			giving: read.giving,
			hasBenefit: read.boxes.benefit_value_minor !== ''
		},
		benefit: {
			boxes: {
				benefit_description: read.boxes.benefit_description,
				benefit_value_minor: read.boxes.benefit_value_minor
			},
			currency: read.currency
		},
		end: { boxes: { end_date: endDayOf(content) ?? '' } }
	};
}

function donationBox(
	read: Awaited<ReturnType<typeof readEditorSettings>>
): DonationPageSettingsSeed {
	return {
		boxes: {
			program_mode: read.boxes.program_mode,
			program_id: read.boxes.program_id,
			...read.switches
		},
		programs: read.programs,
		retired: read.retired,
		monthlyOff: read.monthlyOff
	};
}

/** the Donation page's cards' seeds, `origin` read as `readCampaignEditSeeds` reads it. */
export async function readDonationPageEditSeeds(
	db: Db,
	env: unknown,
	row: Page,
	origin: string
): Promise<{
	general: DonationPageGeneralSeed;
	about: DonationPageAboutSeed;
	giving: DonationPageGivingSeed;
	settings: DonationPageSettingsSeed;
	videos: VideoCardSeed;
}> {
	const content = readableContent(row);
	const read = await readEditorSettings(db, env, row, origin);
	return {
		general: {
			boxes: {
				heading: content.heading,
				banner_image_id: content.bannerImageId ?? '',
				share_message: content.shareMessage ?? ''
			},
			banner: placed(content.bannerImageId)
		},
		about: { boxes: { mission: content.mission ?? '', vision: content.vision ?? '' } },
		giving: {
			boxes: {
				min_minor: read.boxes.min_minor,
				max_minor: read.boxes.max_minor,
				suggested_amounts: read.boxes.suggested_amounts
			},
			currency: read.currency
		},
		settings: donationBox(read),
		videos: videoSeed(content)
	};
}

/** where a page stands as of `now` (../../page/ended.ts), for the presses its editor draws. */
export function pageStatus(row: Page, now: number): PageStatus {
	const state = stateAt(row, now);
	const ended = row.published ? state === 'ended' : hasEnded(row, now);
	return {
		state,
		ended,
		published: row.published,
		address:
			row.type === 'donation_page'
				? DONATION_PAGE_ADDRESS
				: row.slug === null
					? null
					: `/${row.slug}`,
		preview: `/preview/${row.id}`,
		endable: row.type === 'campaign' && row.firstPublishedAt !== null && !ended,
		deletable: row.type === 'campaign' && row.firstPublishedAt === null
	};
}
