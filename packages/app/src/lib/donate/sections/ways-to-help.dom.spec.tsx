import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { WayToHelp } from './types';
import { WaysToHelp } from './ways-to-help';

// the list of campaigns and programs, mounted: what a press of Show all does, and what stands where
// a photo is missing. its columns are the registry's and ../page.css's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom loads no picture and calls each one settled with no width, which is a failed load. here
// each is on its way until a case says it has settled.
let settled = false;
beforeEach(() => {
	settled = false;
	vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(() => settled);
});

/** `count` ways, the first `photos` of them with one. */
const ways = (count: number, photos = count): WayToHelp[] =>
	Array.from({ length: count }, (_, n) => ({
		href: `/campaign-${n + 1}`,
		name: `Campaign ${n + 1}`,
		photoSrc: n < photos ? `/image/photo-${n + 1}` : null
	}));

function mount(shown: readonly WayToHelp[]): HTMLElement {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() =>
		root.render(
			<WaysToHelp heading="Ways to help" noun="ways to help" ways={shown} logoSrc="/image/logo" />
		)
	);
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return host;
}

const names = (root: HTMLElement) => [...root.querySelectorAll('a')].map((a) => a.textContent);
const links = (root: HTMLElement) =>
	[...root.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
const pictures = (root: HTMLElement) =>
	[...root.querySelectorAll('img')].map((img) => img.getAttribute('src'));

describe('Show all', () => {
	it('draws the rest after the first six, and moves focus to the first of them', () => {
		const root = mount(ways(9));
		expect(names(root)).toHaveLength(6);
		const press = root.querySelector('button');
		expect(press?.textContent).toContain('9');

		press?.focus();
		act(() => press?.click());
		expect(links(root)).toEqual(ways(9).map(({ name, href }) => [name, href]));
		expect(root.querySelector('button')).toBeNull();
		expect(document.activeElement?.textContent).toBe('Campaign 7');
	});

	it('is not offered for six', () => {
		expect(mount(ways(6)).querySelector('button')).toBeNull();
	});
});

describe('the photos', () => {
	it('give way to the logo where one is missing or fails to load', () => {
		const root = mount(ways(2, 1));
		expect(pictures(root)).toEqual(['/image/photo-1', '/image/logo']);

		act(() => {
			root.querySelector('img')?.dispatchEvent(new Event('error'));
		});
		expect(pictures(root)).toEqual(['/image/logo', '/image/logo']);
	});

	it('give way to the logo where one had failed before the page was live', () => {
		settled = true;
		expect(pictures(mount(ways(1)))).toEqual(['/image/logo']);
	});

	it('stay where one had loaded before the page was live', () => {
		settled = true;
		vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1600);
		expect(pictures(mount(ways(1)))).toEqual(['/image/photo-1']);
	});

	it('are left out for every item where fewer than half of those first drawn have one', () => {
		// the seventh and eighth have photos, and Show all brings them in as names alone too.
		const late = [...ways(6, 2), ...ways(8).slice(6)];
		const root = mount(late);
		expect(pictures(root)).toEqual([]);
		act(() => root.querySelector('button')?.click());
		expect(names(root)).toHaveLength(8);
		expect(pictures(root)).toEqual([]);
		expect(document.activeElement?.textContent).toBe('Campaign 7');
	});
});

it('links a lone one with no photo to its page', () => {
	expect(links(mount(ways(1, 0)))).toEqual([['Campaign 1', '/campaign-1']]);
});

it('draws nothing where nothing is live', () => {
	expect(mount([]).innerHTML).toBe('');
});
