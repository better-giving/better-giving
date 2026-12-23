import { grantRequested } from '@better-giving/emails';

// the same notice on a sponsored gift: the fund pays the fiscal sponsor, and the gift is
// recommended for the organisation.
export default function GrantRequestedSponsored() {
	return grantRequested.template({
		legalName: 'Hope Foundation',
		donorName: 'Ada Lovelace',
		amountMinor: 50_000,
		currency: 'USD',
		dedication: { label: 'In memory of', honoree: 'Grace Hopper' },
		sponsor: { legalName: 'Better Giving', ein: '87-3758939' }
	}).node;
}
