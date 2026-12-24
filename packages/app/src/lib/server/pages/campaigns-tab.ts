import { dayWords } from '../../page/end-date';
import type { Db } from '../db/client';
import { loadFailed } from '../db/load-failure';
import { type CampaignListing, readCampaigns } from './campaign';
import { raisedByCampaignForm } from './goal';

// the campaigns tab of the Campaigns screen (../../../routes/_app.admin.campaigns._index.tsx): the
// read its loader makes for the organization's own campaigns.
//
// what is raised is the campaign's goal bar's figure, read at the ledger on every load of the tab
// for the whole list at once (`raisedByCampaignForm`). a published campaign past its end is an ended
// one here, as everywhere ($lib/page/ended.ts).
//
// an end date is the day chosen, in the zone it was chosen in ($lib/page/end-date.ts's
// `endDayOf`), so every operator reads the same day wherever they are.

/** the line saying when a campaign ends; null where its page cannot be read. */
function endLine({ end, unreadable }: CampaignListing, now: number): string | null {
	if (unreadable) return null;
	if (end === null) return 'No end date';
	return `${end.at <= now ? 'Ended' : 'Ends'} ${dayWords(end.day)}`;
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
