import { describe, expect, it } from 'vitest';
import { hasEnded, stateAt } from './ended';
import { endOfDay } from './end-date';

// node pool: what state a page is in is its stored facts and its end date against a clock the test
// holds.

const END = Date.parse('2026-12-31T04:59:59.999Z');
const FIRST_PUBLISHED = new Date('2026-01-01T00:00:00Z');

const page = (
	content: object,
	{ published = true, firstPublishedAt = FIRST_PUBLISHED as Date | null } = {}
) => ({ content: JSON.stringify(content), published, firstPublishedAt });

const ENDING = { endsAt: END, endsZone: 'America/New_York' };

describe('the state of a campaign', () => {
	it('is live up to its end instant, and ended from it', () => {
		expect(stateAt(page(ENDING), END - 1)).toBe('live');
		expect(stateAt(page(ENDING), END)).toBe('ended');
	});

	it('ends at the midnight of the zone its end date was set in, read on a UTC clock', () => {
		const set = endOfDay({ day: '2026-12-31', timeZone: 'Pacific/Auckland', now: 0 });
		if (!set.ok) throw new Error(set.reason);
		const campaign = page({ endsAt: set.endsAt, endsZone: 'Pacific/Auckland' });
		// auckland is UTC+13 in December: its new year is 11:00 on Dec 31 in UTC.
		expect(stateAt(campaign, Date.parse('2026-12-31T10:59:59Z'))).toBe('live');
		expect(stateAt(campaign, Date.parse('2026-12-31T11:00:00Z'))).toBe('ended');
	});

	it('never ends by itself without an end date', () => {
		expect(stateAt(page({}), Number.MAX_SAFE_INTEGER)).toBe('live');
	});

	it('stays unpublished past its end while it is not published', () => {
		const unpublished = page(ENDING, { published: false });
		expect(hasEnded(unpublished, END)).toBe(true);
		expect(stateAt(unpublished, END)).toBe('unpublished');
	});

	it('stays never published past its end where it never was', () => {
		const never = page(ENDING, { published: false, firstPublishedAt: null });
		expect(stateAt(never, END)).toBe('never_published');
	});
});
