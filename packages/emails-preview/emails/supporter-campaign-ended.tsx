import { supporterCampaignEnded } from '@better-giving/emails';

// a supporter campaign ended by staff without a message. the arm carrying staff's note is
// ./supporter-campaign-ended-with-message.tsx.
export default function SupporterCampaignEnded() {
	return supporterCampaignEnded.template({
		orgName: 'Harbor Light Community Rescue and Family Services Network',
		campaignTitle: 'Run for the shelter',
		endedAt: new Date('2026-11-11T15:00:00.000Z'),
		raisedMinor: 125_000,
		donors: 3,
		currency: 'USD',
		pageUrl: 'https://give.example.org/f/run-for-the-shelter'
	}).node;
}
