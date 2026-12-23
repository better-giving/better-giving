import { describe, expect, it } from 'vitest';
import { EDITABLE_FORM_STATUSES, FORM_STATUSES, FORM_STATUS_LABELS } from './statuses';

// node pool, no database: this module is a vocabulary and imports nothing.

describe('the form status vocabulary', () => {
	it('names every status a row can hold', () => {
		// totality is the claim, not the words. the map is keyed by `FormStatus`, so a fourth
		// status is already a type error — what this catches is the array and the map being
		// edited apart, which the compiler cannot see once a key is merely spare.
		expect(Object.keys(FORM_STATUS_LABELS).sort()).toEqual([...FORM_STATUSES].sort());
	});

	it('offers an operator draft and live, and never archived', () => {
		// `FORM_STATUSES` and `archived_at` are two representations of one fact, so a `<select>`
		// writing `archived` without the timestamp leaves a form that reads archived on a screen
		// and live to `readForms`. archiving is its own action against its own query.
		expect([...EDITABLE_FORM_STATUSES]).toEqual(['draft', 'live']);
	});

	it('calls a form taking gifts Active and one that is not Inactive', () => {
		expect(FORM_STATUS_LABELS).toMatchObject({ live: 'Active', draft: 'Inactive' });
	});
});
