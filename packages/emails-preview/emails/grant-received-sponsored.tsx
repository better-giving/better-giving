import { grantReceived } from '@better-giving/emails';

// the same thank-you on a sponsored gift: the fund paid the fiscal sponsor.
export default function GrantReceivedSponsored() {
	return grantReceived.template({
		legalName: 'Hope Foundation',
		donorName: 'Ada Lovelace',
		amountMinor: 50_000,
		currency: 'USD',
		dedication: null,
		sponsor: { legalName: 'Better Giving', ein: '87-3758939' }
	}).node;
}
