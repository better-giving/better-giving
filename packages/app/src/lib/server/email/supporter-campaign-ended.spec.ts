import { describe, expect, it } from 'vitest';
import type { EmailMessage, EmailProvider, SendResult } from './provider';
import {
	sendSupporterCampaignEndedEmail,
	type SupporterCampaignEndedInput
} from './supporter-campaign-ended';

function recording(result: SendResult = { ok: true }) {
	const sent: EmailMessage[] = [];
	const email: EmailProvider = {
		async send(message) {
			sent.push(message);
			return result;
		}
	};
	return { sent, email };
}

function input(overrides: Partial<SupporterCampaignEndedInput> = {}): SupporterCampaignEndedInput {
	return {
		to: 'maya@example.org',
		orgName: 'Harbor Light',
		campaignTitle: 'Run for the shelter',
		endedAt: new Date('2026-11-11T15:00:00.000Z'),
		message: 'Thank you for your help.',
		raisedMinor: 10_000,
		donors: 2,
		currency: 'USD',
		pageUrl: 'https://give.example.org/f/run-for-the-shelter',
		...overrides
	};
}

describe('sendSupporterCampaignEndedEmail', () => {
	it('sends one rendered email to the supporter with subject, text and HTML', async () => {
		const mail = recording();
		const result = await sendSupporterCampaignEndedEmail({ email: mail.email }, input());

		expect(result).toEqual({ ok: true });
		expect(mail.sent).toHaveLength(1);
		const [message] = mail.sent;
		expect(message?.to).toBe('maya@example.org');
		expect(message?.subject).toBe('Your campaign has ended: Run for the shelter');
		expect(message?.text).toContain('Thank you for your help.');
		expect(message?.html).toContain('Thank you for your help.');
	});
});
