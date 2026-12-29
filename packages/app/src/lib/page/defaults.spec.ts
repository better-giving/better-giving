import { describe, expect, it } from 'vitest';
import { parsePage } from './catalog';
import { defaultCampaign, defaultDonationPage } from './defaults';

// node pool, no database: each default is a page the rule accepts for its own type.

describe('the default Donation page', () => {
	it('passes the rule for the Donation page', () => {
		const page = defaultDonationPage();
		expect(parsePage('donation_page', page)).toEqual({ ok: true, page });
	});
});

describe('the clean default campaign', () => {
	it('passes the rule for a campaign', () => {
		const page = defaultCampaign();
		expect(parsePage('campaign', page)).toEqual({ ok: true, page });
	});
});
