import { act } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { mount, render } from '../render.testing';
import { Tab, TabList, TabPanel, Tabs } from './Tabs.jsx';

// a tab row operated from the keyboard and the pointer: the arrows walk the focus and choose
// nothing, Enter or Space chooses the tab the focus stands on, once. a tab given an address is a
// link the browser can open elsewhere, and choosing it in place is one navigation, never two.
//
// happy-dom fires no click for a key the way a browser does, so `activate` plays the browser's part:
// Enter on a button or a link, and Space on a button, are a click when the keydown was not
// cancelled. Space on a link is no click in a browser, so it plays nothing there.

type RowProps = { value: string; onValueChange: (value: string) => void; hrefs?: boolean };

function Row({ value, onValueChange, hrefs = false }: RowProps) {
	return (
		<Tabs value={value} onValueChange={onValueChange}>
			<TabList label="Campaigns">
				<Tab value="campaigns" href={hrefs ? '/admin/campaigns' : undefined}>
					Campaigns
				</Tab>
				<Tab value="supporters" href={hrefs ? '/admin/campaigns?tab=supporters' : undefined}>
					Supporter pages
				</Tab>
			</TabList>
			<TabPanel value="campaigns">campaign list</TabPanel>
			<TabPanel value="supporters">supporter list</TabPanel>
		</Tabs>
	);
}

/** the row's two tabs, in order. */
function tabs(root: HTMLElement): [HTMLElement, HTMLElement] {
	const [first, second, ...rest] = root.querySelectorAll<HTMLElement>('[role="tab"]');
	if (first === undefined || second === undefined || rest.length > 0) {
		throw new Error('the case drew no row of two tabs');
	}
	return [first, second];
}

/** a keydown wherever focus stands, and whether something cancelled it. */
async function press(key: string): Promise<boolean> {
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
	await act(async () => {
		document.activeElement?.dispatchEvent(event);
	});
	return event.defaultPrevented;
}

/** a key on the focused tab, with the click a browser fires for it. */
async function activate(key: 'Enter' | ' '): Promise<void> {
	const target = document.activeElement as HTMLElement;
	const cancelled = await press(key);
	const clicks = key === 'Enter' || target.tagName === 'BUTTON';
	if (clicks && !cancelled) await act(async () => target.click());
}

async function focus(tab: HTMLElement): Promise<void> {
	await act(async () => tab.focus());
}

/** a click as the pointer makes it, and whether the browser's own follow was cancelled. */
async function click(tab: HTMLElement, init: MouseEventInit = {}): Promise<boolean> {
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
	await act(async () => {
		tab.dispatchEvent(event);
	});
	return event.defaultPrevented;
}

describe('a tab row mounted into a document', () => {
	it('moves the focus along the row with the arrows and chooses nothing', async () => {
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange });
		const [first, second] = tabs(root);

		await focus(first);
		await press('ArrowRight');
		await act(async () => new Promise(requestAnimationFrame));

		expect(document.activeElement).toBe(second);
		expect(onValueChange).not.toHaveBeenCalled();
		expect(first.getAttribute('aria-selected')).toBe('true');
	});

	it.each([
		['Enter', 'Enter'],
		['Space', ' ']
	] as const)('chooses the focused button tab once on %s', async (_, key) => {
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange });

		await focus(tabs(root)[1]);
		await activate(key);

		expect(onValueChange).toHaveBeenCalledTimes(1);
		expect(onValueChange).toHaveBeenCalledWith('supporters');
	});

	it.each([
		['Enter', 'Enter'],
		['Space', ' ']
	] as const)('chooses the focused link tab once on %s', async (_, key) => {
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange, hrefs: true });

		await focus(tabs(root)[1]);
		await activate(key);

		expect(onValueChange).toHaveBeenCalledTimes(1);
		expect(onValueChange).toHaveBeenCalledWith('supporters');
	});

	it('draws a tab given an address as a link to it, keeping the tab role', () => {
		const root = render(Row, { value: 'campaigns', onValueChange: () => {}, hrefs: true });
		const [first, second] = tabs(root);

		expect(second.tagName).toBe('A');
		expect(second.getAttribute('href')).toBe('/admin/campaigns?tab=supporters');
		expect(second.className).toBe('ds-tab');
		expect(first.getAttribute('aria-selected')).toBe('true');
		expect(second.getAttribute('aria-selected')).toBe('false');
	});

	it('keeps one tab stop when its tabs are links', () => {
		const root = render(Row, { value: 'supporters', onValueChange: () => {}, hrefs: true });

		expect(tabs(root).map((tab) => tab.tabIndex)).toEqual([-1, 0]);
	});

	it('draws a tab with no address as a button', () => {
		const root = render(Row, { value: 'campaigns', onValueChange: () => {} });

		expect(tabs(root).map((tab) => tab.tagName)).toEqual(['BUTTON', 'BUTTON']);
		expect(tabs(root)[0].hasAttribute('href')).toBe(false);
	});

	it('chooses a link tab in place on a plain click, the browser not following it too', async () => {
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange, hrefs: true });

		const followCancelled = await click(tabs(root)[1]);

		expect(onValueChange).toHaveBeenCalledTimes(1);
		expect(followCancelled).toBe(true);
	});

	it('leaves a ctrl click on a link tab to the browser off a mac, choosing nothing', async () => {
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange, hrefs: true });

		const followCancelled = await click(tabs(root)[1], { ctrlKey: true });

		expect(onValueChange).not.toHaveBeenCalled();
		expect(followCancelled).toBe(false);
	});

	it('leaves a meta click on a link tab to the browser on a mac, choosing nothing', async () => {
		vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange, hrefs: true });

		const followCancelled = await click(tabs(root)[1], { metaKey: true });

		expect(onValueChange).not.toHaveBeenCalled();
		expect(followCancelled).toBe(false);
	});

	it('chooses a link tab in place on a meta click off a mac, the browser not following it too', async () => {
		const onValueChange = vi.fn();
		const root = render(Row, { value: 'campaigns', onValueChange, hrefs: true });

		const followCancelled = await click(tabs(root)[1], { metaKey: true });

		expect(onValueChange).toHaveBeenCalledTimes(1);
		expect(followCancelled).toBe(true);
	});

	it('follows no link of its own when the chosen tab changes from outside', async () => {
		const onValueChange = vi.fn();
		const { root, again } = mount(Row, { value: 'campaigns', onValueChange, hrefs: true });
		const followed = vi.fn();
		// the click ark's `navigate` makes does not bubble, so it is heard on the link itself
		tabs(root)[1].addEventListener('click', followed);

		again({ value: 'supporters', onValueChange, hrefs: true });
		await act(async () => new Promise((done) => setTimeout(done, 0)));

		expect(followed).not.toHaveBeenCalled();
		expect(onValueChange).not.toHaveBeenCalled();
		expect(tabs(root)[1].getAttribute('aria-selected')).toBe('true');
	});
});

// happy-dom lays nothing out, so the boxes are stated here: four tabs of `tab` width side by side in
// a row 300 wide, moved by what the row has scrolled, and a fade of 28 at each end.
describe('a row that scrolls', () => {
	const ROW = 300;
	const FADE = '28px';
	const VALUES = ['one', 'two', 'three', 'four'];

	function Long({ value }: { value: string }) {
		return (
			<Tabs value={value} onValueChange={() => {}}>
				<TabList label="Which settings" scroll>
					{VALUES.map((it) => (
						<Tab key={it} value={it}>
							{it}
						</Tab>
					))}
				</TabList>
			</Tabs>
		);
	}

	/** the boxes a browser would hand back, the tabs' width the case's to change. */
	function lay(tab: number) {
		const boxes = { tab };
		const scrolled: ScrollToOptions[] = [];
		const isRow = (el: Element) => el.classList.contains('ds-tabs-scroll');
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(ROW);
		vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(
			() => boxes.tab * VALUES.length
		);
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			if (isRow(this)) return new DOMRect(0, 0, ROW, 38);
			const at = VALUES.indexOf(this.textContent ?? '');
			const row = this.closest('.ds-tabs-scroll');
			return new DOMRect(at * boxes.tab - (row?.scrollLeft ?? 0), 0, boxes.tab, 38);
		});
		vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(function (this: Element, to) {
			scrolled.push(to as ScrollToOptions);
			this.scrollLeft = (to as ScrollToOptions).left ?? 0;
		});
		vi.spyOn(window, 'getComputedStyle').mockReturnValue({
			scrollPaddingLeft: FADE,
			scrollPaddingRight: FADE
		} as CSSStyleDeclaration);
		return { boxes, scrolled };
	}

	/** a face still on its way, and what lands it. */
	function faces() {
		const ready = Promise.withResolvers<void>();
		Object.defineProperty(document, 'fonts', { configurable: true, value: ready });
		Object.defineProperty(ready, 'ready', { value: ready.promise });
		onTestFinished(() => {
			Reflect.deleteProperty(document, 'fonts');
		});
		return async () => act(async () => ready.resolve());
	}

	it('stands the chosen tab in the middle on load, and again once its face has landed', async () => {
		const land = faces();
		const { boxes, scrolled } = lay(200);
		render(Long, { value: 'three' });
		// the third tab is 400 to 600, so its middle is 350 past the row's.
		expect(scrolled).toEqual([{ left: 350, behavior: 'instant' }]);

		boxes.tab = 220;
		await land();
		expect(scrolled.at(-1)).toEqual({ left: 400, behavior: 'instant' });
	});

	it('moves only as far as shows a tab chosen since, clear of the fade', () => {
		const { scrolled } = lay(200);
		const { again } = mount(Long, { value: 'one' });
		scrolled.length = 0;

		again({ value: 'two' });
		expect(scrolled).toEqual([{ left: 128, behavior: 'auto' }]);

		again({ value: 'one' });
		expect(scrolled.at(-1)).toEqual({ left: -28, behavior: 'auto' });
	});

	it('stays where it is when its tabs fit', () => {
		const { scrolled } = lay(70);
		const { again } = mount(Long, { value: 'one' });
		again({ value: 'four' });

		expect(scrolled).toEqual([]);
	});
});
