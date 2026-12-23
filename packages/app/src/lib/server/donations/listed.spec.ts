import { describe, expect, it } from 'vitest';
import { originOf } from './listed';

// the words the gifts list says a gift's origin in, written out rather than read off the
// module. the batch itself is covered by ../../../routes/_app.admin.donations._index.db.spec.ts.

describe('originOf()', () => {
	it.each([
		['form', 'Donation form'],
		['donation_page', 'Donation page'],
		['campaign', 'Campaign'],
		['supporter_page', 'Supporter page']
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
