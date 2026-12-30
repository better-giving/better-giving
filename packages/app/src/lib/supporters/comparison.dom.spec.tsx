import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { Comparison, type ReviewFields } from './comparison';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIVE: ReviewFields = {
	title: 'Pantry trucks',
	story: 'The Thursday route.\n\nIt feeds forty homes.\n\nThank you.',
	goalMinor: 50_000,
	goalSmart: false,
	photoId: null,
	endDate: ''
};

/** the marked words of each row a review of `change` draws, as [row, removed, added]. */
function marked(change: Partial<ReviewFields>) {
	const host = document.createElement('div');
	const root = createRoot(host);
	act(() =>
		root.render(<Comparison live={LIVE} proposed={{ ...LIVE, ...change }} currency="USD" />)
	);
	onTestFinished(() => act(() => root.unmount()));
	const words = (row: Element, tag: string) =>
		[...row.querySelectorAll(tag)].map((node) => node.textContent);
	return {
		text: host.textContent,
		rows: [...host.querySelectorAll('.adm-review-pair')].map((row) => [
			row.querySelector('h3')?.textContent,
			words(row, 'del'),
			words(row, 'ins')
		])
	};
}

it('marks only a paragraph added in the middle of a story, not the unchanged ones after it', () => {
	const story = 'The Thursday route.\n\nNew this year.\n\nIt feeds forty homes.\n\nThank you.';
	expect(marked({ story }).rows).toEqual([['Story', [], ['New this year.']]]);
});

it('marks only a paragraph taken out of a story', () => {
	const story = 'The Thursday route.\n\nThank you.';
	expect(marked({ story }).rows).toEqual([['Story', ['It feeds forty homes.'], []]]);
});

it('marks the changed word of a paragraph beside one that was added', () => {
	const story = 'New this year.\n\nThe Thursday route.\n\nIt feeds fifty homes.\n\nThank you.';
	expect(marked({ story }).rows).toEqual([['Story', ['forty'], ['New this year.', 'fifty']]]);
});

it('shows only the fields that changed, each with what it was and what it would be', () => {
	expect(marked({ title: 'Pantry vans', goalSmart: true, goalMinor: null }).rows).toEqual([
		['Campaign name', ['trucks'], ['vans']],
		['Goal', ['$500'], ['Smart']]
	]);
});

it('says so when a request changes nothing', () => {
	const same = marked({});
	expect(same.rows).toEqual([]);
	expect(same.text).toContain('No changes to the live campaign.');
});
