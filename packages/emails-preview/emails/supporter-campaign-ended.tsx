import { supporterCampaignEnded } from '@better-giving/emails';

export default function SupporterCampaignEnded() {
	return supporterCampaignEnded.template({
		orgName: 'Harbor Light Community Rescue and Family Services Network',
		campaignTitle: 'Run for the shelter',
		endedAt: new Date('2026-11-11T15:00:00.000Z'),
		timeZone: 'America/New_York',
		raisedMinor: 125_000,
		donors: 3,
		currency: 'USD',
		pageUrl: 'https://give.example.org/f/run-for-the-shelter'
	}).node;
}
