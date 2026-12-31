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
function marked(change: Partial<ReviewFields>, live = LIVE) {
	const host = document.createElement('div');
	const root = createRoot(host);
	act(() =>
		root.render(<Comparison live={live} proposed={{ ...live, ...change }} currency="USD" />)
	);
	onTestFinished(() => act(() => root.unmount()));
	const words = (row: Element, tag: string) =>
		[...row.querySelectorAll(tag)].map((node) => node.textContent);
	return {
		text: host.textContent,
		photos: [...host.querySelectorAll('img')].map((img) => [img.alt, img.getAttribute('src')]),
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

it('shows a new end date beside none', () => {
	expect(marked({ endDate: '2027-01-02' }).rows).toEqual([['End date', ['None'], ['Jan 2, 2027']]]);
});

it('shows a story row when a link grows over bold text beside it', () => {
	const href = 'https://pantry.example/race';
	const story = (linked: readonly ('Race ' | 'map')[]) =>
		JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{
							type: 'text',
							text: 'Race ',
							marks: [
								{ type: 'bold' },
								...(linked.includes('Race ') ? [{ type: 'link', attrs: { href } }] : [])
							]
						},
						{
							type: 'text',
							text: 'map',
							marks: [{ type: 'link', attrs: { href } }]
						}
					]
				}
			]
		});
	const changed = marked({ story: story(['Race ', 'map']) }, { ...LIVE, story: story(['map']) });
	expect(changed.rows.map(([row]) => row)).toEqual(['Story']);
	expect(changed.text).not.toContain('No changes to the live campaign.');
});

it('shows the live photo beside the proposed one', () => {
	const changed = marked({ photoId: 'new' }, { ...LIVE, photoId: 'old' });
	expect(changed.rows).toEqual([['Photo', [], []]]);
	expect(changed.photos).toEqual([
		['Live campaign photo', '/image/old'],
		['Proposed campaign photo', '/image/new']
	]);
});

it.each([
	['nothing', {}],
	[
		'only a blank line',
		{
			story: JSON.stringify({
				type: 'doc',
				content: ['The Thursday route.', '', 'It feeds forty homes.', 'Thank you.'].map((text) => ({
					type: 'paragraph',
					content: text ? [{ type: 'text', text }] : []
				}))
			})
		}
	]
])('says so when a request changes %s', (_, change) => {
	const same = marked(change);
	expect(same.rows).toEqual([]);
	expect(same.text).toContain('No changes to the live campaign.');
});
