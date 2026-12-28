import { describe, expect, it } from 'vitest';
import { frequencyOf, originOf } from './listed';

// the words the gifts list says a gift's origin and frequency in, written out rather than read off the
// module. the batch itself is covered by ../../../routes/_app.admin.donations._index.db.spec.ts.

describe('originOf()', () => {
	it.each([
		['form', 'Donation form'],
		['donation_page', 'Donation page'],
		['campaign', 'Campaign'],
		['supporter_page', 'Supporter campaign']
	] as const)('says a gift made on a %s as %s, with that one’s own name', (kind, label) => {
		expect(originOf({ origin: { kind, name: 'Spring' }, source: null })).toEqual({
			label,
			name: 'Spring'
		});
	});

	it('says what staff typed for a gift they added, and nothing where nobody said', () => {
		expect(originOf({ origin: null, source: 'Gala table' })).toEqual({
			label: 'Gala table',
			name: null
		});
		expect(originOf({ origin: null, source: null })).toBe(null);
	});
});

describe('frequencyOf()', () => {
	const card = { method: 'card', provider: 'stripe' } as const;

	it.each([
		['given once', null, card, 'One-time'],
		['charged every month', 'monthly', card, 'Monthly'],
		['charged every year', 'yearly', card, 'Yearly'],
		// a repeating gift whose first charge has not settled has neither a plan nor an attempt.
		['nothing has been attempted on', null, null, null]
	] as const)('says how often a gift %s is given', (_, interval, rail, said) => {
		expect(frequencyOf({ interval, rail })).toBe(said);
	});
});
