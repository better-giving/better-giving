import { describe, expect, it } from 'vitest';
import { renderEmail } from '../render';
import * as supporterCampaignEnded from './supporter-campaign-ended';
import type { SupporterCampaignEndedData } from './supporter-campaign-ended';

const ORG = 'Harbor Light Community Rescue';
const ENDED_AT = new Date('2026-11-11T15:00:00.000Z');
const PAGE_URL = 'https://give.example.org/f/run-for-the-shelter';

function data(overrides: Partial<SupporterCampaignEndedData> = {}): SupporterCampaignEndedData {
	return {
		orgName: ORG,
		campaignTitle: 'Run for the shelter',
		endedAt: ENDED_AT,
		raisedMinor: 125_000,
		donors: 3,
		currency: 'USD',
		pageUrl: PAGE_URL,
		...overrides
	};
}

function rendered(overrides: Partial<SupporterCampaignEndedData> = {}) {
	return renderEmail(supporterCampaignEnded.template(data(overrides)));
}

describe('supporterCampaignEnded.template', () => {
	it('renders the notice without a message, with raised summary and page link in both arms', async () => {
		const message = await rendered();
		expect(message.subject).toBe('Your campaign has ended: Run for the shelter');
		for (const arm of [message.text, message.html]) {
			expect(arm).toContain(`${ORG} ended your campaign on November 11, 2026.`);
			expect(arm).not.toContain('sent you this message');
			expect(arm).toContain('Your campaign takes no more gifts and can’t be reopened.');
			expect(arm).toContain(
				`Your page raised USD 1,250.00 from 3 donors for ${ORG}. Anyone with the link can still see it.`
			);
			expect(arm).toContain(ORG);
		}
		expect(message.text).toContain(`View your page: ${PAGE_URL}`);
		expect(message.html).toContain(`href="${PAGE_URL}"`);
		expect(message.html).toContain('>View your page</a>');
	});

	it('shows a non-blank message verbatim in text and neutralized against auto-linkers in HTML', async () => {
		const message = await rendered({
			message: 'Thank you!\r\nVisit https://example.org/help or mail help@example.org.'
		});
		expect(message.text).toContain(
			`${ORG} ended your campaign on November 11, 2026 and sent you this message:\n\nThank you!\nVisit https://example.org/help or mail help@example.org.`
		);
		expect(message.html).toContain(
			`${ORG} ended your campaign on November 11, 2026 and sent you this message:`
		);
		expect(message.html).toContain('Thank you!<br/>Visit https:\u2060//example\u2060.org/help');
		expect(message.html).toContain('mail help@\u2060example\u2060.org.');
		expect(message.html).not.toContain('href="https://example.org/help"');
		expect(message.html).not.toContain('mailto:help@example.org');
	});

	it('formats endedAt in the provided timeZone and defaults to UTC when omitted or null', async () => {
		// 2026-11-12T03:00:00Z is November 12 in UTC, November 11 in America/New_York.
		const at = new Date('2026-11-12T03:00:00.000Z');
		const ny = await rendered({ endedAt: at, timeZone: 'America/New_York' });
		for (const arm of [ny.text, ny.html]) {
			expect(arm).toContain(`${ORG} ended your campaign on November 11, 2026.`);
		}

		const utcDefault = await rendered({ endedAt: at, timeZone: null });
		for (const arm of [utcDefault.text, utcDefault.html]) {
			expect(arm).toContain(`${ORG} ended your campaign on November 12, 2026.`);
		}
	});

	it('treats blank or whitespace-only message as absent', async () => {
		const message = await rendered({ message: '   \r\n  ' });
		for (const arm of [message.text, message.html]) {
			expect(arm).toContain(`${ORG} ended your campaign on November 11, 2026.`);
			expect(arm).not.toContain('sent you this message');
		}
	});

	it('uses singular donor wording for 1 donor and omits the raised sentence when 0 donors', async () => {
		const single = await rendered({ donors: 1, raisedMinor: 5_000 });
		for (const arm of [single.text, single.html]) {
			expect(arm).toContain(
				`Your page raised USD 50.00 from 1 donor for ${ORG}. Anyone with the link can still see it.`
			);
		}

		const none = await rendered({ donors: 0, raisedMinor: 0 });
		for (const arm of [none.text, none.html]) {
			expect(arm).not.toContain('Your page raised');
			expect(arm).toContain('Anyone with the link can still see it.');
		}
	});

	it('omits the page link and visibility clause when pageUrl is null', async () => {
		const withGifts = await rendered({ pageUrl: null });
		for (const arm of [withGifts.text, withGifts.html]) {
			expect(arm).toContain(`Your page raised USD 1,250.00 from 3 donors for ${ORG}.`);
			expect(arm).not.toContain('Anyone with the link');
			expect(arm).not.toContain('View your page');
		}

		const empty = await rendered({ pageUrl: null, donors: 0, raisedMinor: 0 });
		for (const arm of [empty.text, empty.html]) {
			expect(arm).not.toContain('Your page raised');
			expect(arm).not.toContain('Anyone with the link');
			expect(arm).not.toContain('View your page');
		}
	});

	it('folds newlines and runs of whitespace in the subject line', async () => {
		const message = await rendered({ campaignTitle: 'Run\r\nfor\u0085the   shelter' });
		expect(message.subject).toBe('Your campaign has ended: Run for the shelter');
	});
});
