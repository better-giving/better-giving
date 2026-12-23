import { describe, expect, it } from 'vitest';
import type { OrgProfile } from '../db/schema';
import { type GrantNoticeInput, renderGrantReceived, renderGrantRequested } from './grant';

// pins that the sponsor reaches each notice's template. what they say is
// packages/emails/src/templates/grant-requested.spec.tsx's and grant-received.spec.tsx's.

const ORG: OrgProfile = {
	id: 'default',
	legalName: 'Hope Foundation',
	taxId: '12-3456789',
	addressLine1: '1 Charity Way',
	addressLine2: null,
	city: 'Springfield',
	region: 'IL',
	postalCode: '62701',
	country: 'United States',
	createdAt: new Date('2026-01-01T00:00:00Z'),
	updatedAt: new Date('2026-01-01T00:00:00Z'),
	deductibilityStatement: null,
	mission: null,
	vision: null,
	brandColour: null,
	socialLinks: [],
	logoImageId: null,
	bannerImageId: null,
	supporterFundraisersEnabled: true
};

function input(overrides: Partial<GrantNoticeInput> = {}): GrantNoticeInput {
	return {
		org: ORG,
		donorName: 'Ada Lovelace',
		amountMinor: 50_000,
		currency: 'USD',
		tribute: null,
		sponsor: null,
		...overrides
	};
}

describe('a sponsored grant', () => {
	it.each([
		[
			'request',
			renderGrantRequested,
			'Your grant request to Better Giving for Hope Foundation is on its way'
		],
		['thank-you', renderGrantReceived, 'Better Giving received your gift for Hope Foundation']
	] as const)(
		'hands the sponsor to the %s, so the mail names who the fund pays',
		async (_, render, subject) => {
			const result = await render(
				input({ sponsor: { legalName: 'Better Giving', ein: '87-3758939' } })
			);
			if (!result.ok) throw new Error(result.detail);
			expect(result.message.subject).toBe(subject);
		}
	);
});
