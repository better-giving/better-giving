import { receipt } from '@better-giving/emails';

// the receipt for a gift given in crypto: the coins that arrived and their network, over their
// approximate dollar value. every other part of the receipt is ./receipt.tsx's to show.
export default function CryptoReceipt() {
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
		donorAddress: null,
		message: null,
		contribution: {
			totalMinor: 25_000,
			coveredFeeMinor: 0,
			nonDeductibleMinor: 0,
			currency: 'USD',
			receivedAt: new Date('2026-09-18T09:30:00Z')
		},
		goodsOrServices: { kind: 'none' },
		tribute: null,
		program: null,
		crypto: { coinName: 'Tether USD (Tron)', network: 'Tron', coinAmount: '250.314207' }
	}).node;
}
