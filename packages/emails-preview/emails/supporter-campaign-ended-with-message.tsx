import { supporterCampaignEnded } from '@better-giving/emails';

// a supporter campaign ended by staff with a message. the arm without one is
// ./supporter-campaign-ended.tsx.
export default function SupporterCampaignEndedWithMessage() {
	return supporterCampaignEnded.template({
		orgName: 'Harbor Light Community Rescue and Family Services Network',
		campaignTitle: 'Run for the shelter',
		endedAt: new Date('2026-11-11T15:00:00.000Z'),
		message: 'Thank you for raising money for the shelter this fall.\nWe appreciate your support.',
		raisedMinor: 125_000,
		donors: 3,
		currency: 'USD',
		pageUrl: 'https://give.example.org/f/run-for-the-shelter'
	}).node;
}
