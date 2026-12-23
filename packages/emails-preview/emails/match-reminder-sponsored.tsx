import { matchReminder } from '@better-giving/emails';

// the reminder on a sponsored gift, which repeats who received it: the fiscal sponsor.
export default function MatchReminderSponsored() {
	return matchReminder.template({
		displayName: 'Greenfield Food Bank Inc.',
		donorName: 'Maya Reyes',
		employer: 'Northwind Logistics',
		amountMinor: 15_000,
		givenMinor: 15_000,
		currency: 'USD',
		givenAt: new Date('2026-11-12T15:00:00Z'),
		giftPageUrl: 'https://giving.greenfieldfoodbank.example/gift/7Qk3-mVx9Lr2NpA4',
		sponsor: {
			legalName: 'Better Giving, Inc.',
			shortName: 'Better Giving',
			ein: '87-3758939',
			address: '18 Cottekill Rd, Rosendale, NY 12472',
			giftId: '6f0c1a52-3d0e-4b7e-9a51-2f8f0f1f7c11',
			beneficiary: 'Greenfield Food Bank Inc.'
		}
	}).node;
}
