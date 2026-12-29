import { receipt } from '@better-giving/emails';

// the donor's receipt, at its fullest: the charity's own message, a covered processing fee over a
// total, a dedication and a program, and something given back on a payment over §6115's $75
// threshold, so the disclosure prints. the cases that drop something — an unnamed donor, a gift
// given for nobody, an address with no region or postcode — are in
// packages/emails/src/templates/receipt.spec.tsx; this is the one that shows every part at once.
export default function Receipt() {
	return receipt.template({
		org: {
			legalName: 'Hope Foundation',
			taxId: '12-3456789',
			addressLine1: '1 Charity Way',
			addressLine2: null,
			city: 'Springfield',
			region: 'IL',
			postalCode: '62701',
			country: 'United States'
		},
		transactionId: '01a2b300-4c1e-7d52-9a36-5f0c81e2b7d4',
		donorName: 'Ada Lovelace',
		donorAddress: {
			street: '410 Congress Ave',
			city: 'Austin',
			state: 'TX',
			postalCode: '78701',
			country: 'United States'
		},
		message:
			'Thank you for standing with us this winter.\n\n' +
			'Come and see the new well: we open the doors every first Saturday.',
		contribution: {
			totalMinor: 20_629,
			coveredFeeMinor: 629,
			nonDeductibleMinor: 6_000,
			currency: 'USD',
			receivedAt: new Date('2026-01-05T12:00:00Z')
		},
		goodsOrServices: { kind: 'provided', description: 'two gala tickets' },
		tribute: { label: 'In memory of', honoree: 'Margaret Chen' },
		program: 'Clean water',
		crypto: null,
		giftPageUrl: 'https://giving.example.org/gift/7Qk3-mVx9Lr2NpA4',
		repeats: 'monthly'
	}).node;
}
