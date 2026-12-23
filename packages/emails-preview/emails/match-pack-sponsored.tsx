import { matchPack } from '@better-giving/emails';

// the pack on a sponsored gift: the donor files under the fiscal sponsor's details, with the
// organisation as the grant's beneficiary. the sponsor mails the receipt, so no receipt row prints.
export default function MatchPackSponsored() {
	return matchPack.template({
		donorName: 'Maya Reyes',
		employer: 'Northwind Logistics',
		filer: {
			legalName: 'Better Giving, Inc.',
			shortName: 'Better Giving',
			ein: '87-3758939',
			address: '18 Cottekill Rd, Rosendale, NY 12472',
			giftId: '6f0c1a52-3d0e-4b7e-9a51-2f8f0f1f7c11',
			beneficiary: 'Greenfield Food Bank Inc.'
		},
		amountMinor: 15_000,
		givenMinor: 15_000,
		currency: 'USD',
		givenAt: new Date('2026-11-12T15:00:00Z'),
		receiptSentAt: null,
		giftPageUrl: 'https://giving.greenfieldfoodbank.example/gift/7Qk3-mVx9Lr2NpA4',
		reminds: true
	}).node;
}
