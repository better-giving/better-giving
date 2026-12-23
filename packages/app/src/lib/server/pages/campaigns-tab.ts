import { dayWords } from '../../page/end-date';
import type { Db } from '../db/client';
import { loadFailed } from '../db/load-failure';
import { type CampaignListing, readCampaigns } from './campaign';
import { raisedByCampaignForm } from './goal';

// the campaigns tab of the Campaigns screen (../../../routes/_app.admin.campaigns._index.tsx): the
// read its loader makes for the organization's own campaigns.
//
// what is raised is the campaign's goal bar's figure, read at the ledger on every load of the tab
// for the whole list at once (`raisedByCampaignForm`). a live campaign past its published end date
// is an ended one here, as everywhere ($lib/page/ended.ts).
//
// the banner, goal and end date are the draft's, which is what the editor shows, except that a
// live campaign past its published end date is dated by that end, as is one whose draft the read
// rule refuses, and one stored as ended shows no end day, since which day it ended is not stored.
// an end date is the day chosen, in the zone it was chosen in ($lib/page/end-date.ts's
// `endDayOf`), so every operator reads the same day wherever they are.

/**
 * the line saying when a campaign ends. null where that is not known: a refused draft with no
 * published end to go by, and one stored as ended, since the day it ended is not stored and an end
 * date it has, come or still ahead, may not be it.
 */
function endLine(
	{ state, end, endDayUnknown, draftRefused }: CampaignListing,
	now: number
): string | null {
	if (end === null) return draftRefused || state === 'ended' ? null : 'No end date';
	const past = end.at <= now;
	if (endDayUnknown || (state === 'ended' && !past)) return null;
	const over = state === 'ended' || (state === 'unpublished' && past);
	return `${over ? 'Ended' : 'Ends'} ${dayWords(end.day)}`;
}

/** your campaigns as their rows draw them. */
export async function readCampaignsTab(db: Db) {
	const now = Date.now();
	let listed: CampaignListing[];
	let raised: ReadonlyMap<string, number>;
	try {
		[listed, raised] = await Promise.all([readCampaigns(db, now), raisedByCampaignForm(db)]);
	} catch (e) {
		console.error('loading the campaigns page failed:', e);
		loadFailed('This page');
	}
	return listed.map((campaign) => ({
		id: campaign.id,
		name: campaign.name,
		state: campaign.state,
		banner: campaign.banner,
		// nothing answers at the address of one never published or taken down.
		viewHref:
			campaign.slug !== null && (campaign.state === 'live' || campaign.state === 'ended')
				? `/${campaign.slug}`
				: null,
		// absent only for a campaign made between the two reads, which has raised nothing.
		raisedMinor: raised.get(campaign.formId) ?? 0,
		goalMinor: campaign.goalMinor,
		ends: endLine(campaign, now)
	}));
}
