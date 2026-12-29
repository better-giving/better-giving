import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ShareButton, ShareCard } from './share';

// the share button and its dialog, and the inline share card, mounted: the dialog it opens and each
// way to close it, what each channel does, and what Copy link says of a copy and of a refusal.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactNode) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => root.render(node));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return host;
}

const URL_SHARED = 'https://give.example.org/coats';

function share() {
	const host = mount(
		<ShareButton
			sharing={{ message: 'Help us get every kid a coat.', url: URL_SHARED }}
			subject="campaign"
		/>
	);
	const named = (name: string) =>
		[...host.querySelectorAll<HTMLElement>('button, dialog a')].find(
			(one) => (one.getAttribute('aria-label') ?? one.textContent) === name
		);
	const press = (name: string) =>
		act(async () => {
			const control = named(name);
			if (control === undefined) throw new Error(`nothing named ${name} to press`);
			control.click();
		});
	return {
		host,
		named,
		press,
		dialog: () => host.querySelector('dialog'),
		status: () => host.querySelector('dialog [role="status"]'),
		address: () => host.querySelector('textarea')
	};
}

function card(subject: 'campaign' | 'page' | 'donate-page' = 'campaign') {
	const host = mount(
		<ShareCard
			sharing={{ message: 'Help us get every kid a coat.', url: URL_SHARED }}
			subject={subject}
		/>
	);
	const named = (name: string) =>
		[...host.querySelectorAll<HTMLElement>('section button, section a')].find(
			(one) => (one.getAttribute('aria-label') ?? one.textContent) === name
		);
	const press = (name: string) =>
		act(async () => {
			const control = named(name);
			if (control === undefined) throw new Error(`nothing named ${name} to press`);
			control.click();
		});
	return {
		host,
		named,
		press,
		section: () => host.querySelector('section'),
		status: () => host.querySelector('section [role="status"]'),
		address: () => host.querySelector('textarea')
	};
}

const EXPECTED_LINKS = [
	{
		ariaLabel: null,
		text: 'Email',
		href: 'mailto:?body=Help%20us%20get%20every%20kid%20a%20coat.%20https%3A%2F%2Fgive.example.org%2Fcoats',
		target: null,
		rel: null,
		mark: false
	},
	{
		ariaLabel: 'Facebook, opens in a new tab',
		text: 'Facebook',
		href: 'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fgive.example.org%2Fcoats',
		target: '_blank',
		rel: 'noopener noreferrer',
		mark: true
	},
	{
		ariaLabel: 'WhatsApp, opens in a new tab',
		text: 'WhatsApp',
		href: 'https://wa.me/?text=Help%20us%20get%20every%20kid%20a%20coat.%20https%3A%2F%2Fgive.example.org%2Fcoats',
		target: '_blank',
		rel: 'noopener noreferrer',
		mark: true
	},
	{
		ariaLabel: 'LinkedIn, opens in a new tab',
		text: 'LinkedIn',
		href: 'https://www.linkedin.com/feed/?shareActive=true&text=Help%20us%20get%20every%20kid%20a%20coat.%20https%3A%2F%2Fgive.example.org%2Fcoats',
		target: '_blank',
		rel: 'noopener noreferrer',
		mark: true
	},
	{
		ariaLabel: 'X, opens in a new tab',
		text: '',
		href: 'https://x.com/intent/tweet?text=Help%20us%20get%20every%20kid%20a%20coat.&url=https%3A%2F%2Fgive.example.org%2Fcoats',
		target: '_blank',
		rel: 'noopener noreferrer',
		mark: true
	}
];

function describeLink(a: Element) {
	return {
		ariaLabel: a.getAttribute('aria-label'),
		text: a.textContent,
		href: a.getAttribute('href'),
		target: a.getAttribute('target'),
		rel: a.getAttribute('rel'),
		mark: Boolean(a.querySelector('img')?.getAttribute('src'))
	};
}

/** a pointer going down on `from` and up on `to`, which is a click on what holds both. */
function drag(from: Element, to: Element, at: { clientX: number; clientY: number }) {
	const holds = from.contains(to) ? from : to;
	act(() => {
		from.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, ...at }));
		holds.dispatchEvent(new MouseEvent('click', { bubbles: true, ...at }));
	});
}

function clipboard(writeText: () => Promise<void>) {
	const spy = vi.fn(writeText);
	vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: spy } });
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});
	return spy;
}

const refuse = async () => {
	throw new Error('denied');
};

beforeEach(() => {
	vi.useFakeTimers();
	onTestFinished(() => {
		vi.useRealTimers();
	});
});

describe('the dialog', () => {
	it('opens on a press, named for the page, with focus on Copy link', async () => {
		const { dialog, named, press } = share();
		expect(dialog()).toBeNull();
		await press('Share');
		const title = dialog()?.getAttribute('aria-labelledby') ?? '';
		expect(document.getElementById(title)?.textContent).toBe('Share this campaign');
		expect(document.activeElement).toBe(named('Copy link'));
	});

	it.each([
		['Close', (one: ReturnType<typeof share>) => one.press('Close')],
		[
			'Escape',
			async (one: ReturnType<typeof share>) =>
				act(() => {
					one.dialog()?.dispatchEvent(new Event('cancel', { cancelable: true }));
				})
		],
		[
			'a press on the dimmed page',
			async (one: ReturnType<typeof share>) => {
				const dialog = one.dialog() as Element;
				drag(dialog, dialog, { clientX: 5, clientY: 5 });
			}
		]
	] as const)('closes on %s and hands focus back to the share button', async (_, close) => {
		const one = share();
		await one.press('Share');
		await close(one);
		expect(one.dialog()).toBeNull();
		expect(document.activeElement).toBe(one.named('Share'));
	});

	it('stays open when text is dragged out of it onto the dimmed page', async () => {
		const { dialog, press } = share();
		await press('Share');
		const title = dialog()?.querySelector('h2') as Element;
		drag(title, dialog() as Element, { clientX: 5, clientY: 5 });
		expect(dialog()).not.toBeNull();
	});

	it('links each channel to its share address, a network’s in a new tab its name announces', async () => {
		const { dialog, press } = share();
		await press('Share');
		const links = [...(dialog()?.querySelectorAll('a') ?? [])];
		expect(links.map(describeLink)).toEqual(EXPECTED_LINKS);
	});
});

describe('Copy link', () => {
	it('says the link is copied for two seconds, on the row and in the status region', async () => {
		const writeText = clipboard(async () => {});
		const { host, named, press, status } = share();
		await press('Share');
		const region = status();
		expect(region?.textContent).toBe('');
		await press('Copy link');
		expect(writeText).toHaveBeenCalledWith(URL_SHARED);
		expect(named('Link copied')).toBeDefined();
		expect(status()).toBe(region);
		expect(region?.textContent).toBe('Link copied');
		act(() => vi.advanceTimersByTime(1999));
		expect(named('Link copied')).toBeDefined();
		act(() => vi.advanceTimersByTime(1));
		expect(named('Copy link')).toBeDefined();
		expect(region?.textContent).toBe('');
		expect(host.querySelector('dialog')).not.toBeNull();
	});

	it('answers a refusal with the address to copy by hand, and keeps it there', async () => {
		clipboard(refuse);
		const { address, named, press, status } = share();
		await press('Share');
		expect(address()).toBeNull();
		await press('Copy link');
		expect(named('Copy link')).toBeDefined();
		expect(named('Link copied')).toBeUndefined();
		expect([...(status()?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([
			'Couldn’t copy the link',
			'Select the address and copy it.'
		]);
		expect(address()?.value).toBe(URL_SHARED);
		expect(address()?.getAttribute('aria-label')).toBe('Link to this campaign');
		act(() => vi.advanceTimersByTime(20_000));
		expect(address()).not.toBeNull();
	});

	it('answers a browser with no clipboard, as on a plain http page, the same way', async () => {
		vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		const { address, named, press } = share();
		await press('Share');
		await press('Copy link');
		expect(named('Link copied')).toBeUndefined();
		expect(address()?.value).toBe(URL_SHARED);
	});

	it('selects the whole address on focus', async () => {
		clipboard(refuse);
		const { address, press } = share();
		await press('Share');
		await press('Copy link');
		act(() => address()?.focus());
		expect([address()?.selectionStart, address()?.selectionEnd]).toEqual([0, URL_SHARED.length]);
	});

	// a screen reader announces a node added to the region, and says nothing of one left as it was.
	it('says a second refusal as new words in the region', async () => {
		clipboard(refuse);
		const { press, status } = share();
		await press('Share');
		await press('Copy link');
		const first = status()?.firstChild;
		await press('Copy link');
		expect(status()?.childNodes).toHaveLength(1);
		expect(status()?.firstChild).not.toBe(first);
	});

	it('takes the refusal down once a copy lands', async () => {
		const writeText = clipboard(refuse);
		const { address, named, press, status } = share();
		await press('Share');
		await press('Copy link');
		writeText.mockResolvedValueOnce();
		await press('Copy link');
		expect(address()).toBeNull();
		expect(status()?.textContent).toBe('Link copied');
		expect(named('Link copied')).toBeDefined();
	});

	it('opens afresh after a refusal', async () => {
		clipboard(refuse);
		const { address, press, status } = share();
		await press('Share');
		await press('Copy link');
		await press('Close');
		await press('Share');
		expect(address()).toBeNull();
		expect(status()?.textContent).toBe('');
	});
});

const EXPECTED_INLINE_LINKS = EXPECTED_LINKS.map((link) => ({
	...link,
	ariaLabel: link.ariaLabel ?? 'Email',
	text: ''
}));

const EXPECTED_INLINE_TIPS = ['Copy link', 'Email', 'Facebook', 'WhatsApp', 'LinkedIn', 'X'];

describe('the inline share card', () => {
	it('renders all channels inline as icon-only buttons with tooltips, named by its heading, with no dialog', () => {
		const { host, section, status } = card();
		expect(host.querySelector('dialog')).toBeNull();
		const title = section()?.getAttribute('aria-labelledby') ?? '';
		expect(document.getElementById(title)?.textContent).toBe('Share this campaign');
		const row = section()?.querySelector('.page-share-inline');
		expect(row).not.toBeNull();
		const region = status();
		expect(
			Boolean(
				row && region && row.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING
			)
		).toBe(true);
		const controls = [...(row?.querySelectorAll('button, a') ?? [])];
		expect(controls.map((control) => control.className)).toEqual(
			Array.from({ length: 6 }, () => 'ds-btn ds-btn-secondary ds-btn-icon')
		);
		expect(controls[0]?.tagName).toBe('BUTTON');
		expect(controls[0]?.textContent).toBe('');
		expect(controls[0]?.getAttribute('aria-label')).toBe('Copy link');
		expect(controls.slice(1).map(describeLink)).toEqual(EXPECTED_INLINE_LINKS);
		const tipIds = controls.map((control) => control.getAttribute('data-ds-tip') ?? '');
		expect(new Set(tipIds).size).toBe(6);
		expect(
			tipIds.map((id) => {
				const tip = document.getElementById(id);
				return {
					className: tip?.className,
					popover: tip?.getAttribute('popover'),
					role: tip?.getAttribute('role'),
					ariaHidden: tip?.getAttribute('aria-hidden'),
					text: tip?.textContent
				};
			})
		).toEqual(
			EXPECTED_INLINE_TIPS.map((text) => ({
				className: 'ds-tip page-tip',
				popover: 'manual',
				role: 'tooltip',
				ariaHidden: 'true',
				text
			}))
		);
	});

	it('names the heading and refusal address label for the page and donate-page subjects', async () => {
		clipboard(refuse);
		const onPage = card('page');
		const pageTitle = onPage.section()?.getAttribute('aria-labelledby') ?? '';
		expect(document.getElementById(pageTitle)?.textContent).toBe('Share this page');
		await onPage.press('Copy link');
		expect(onPage.address()?.value).toBe(URL_SHARED);
		expect(onPage.address()?.getAttribute('aria-label')).toBe('Link to this page');

		const fromGift = card('donate-page');
		const giftTitle = fromGift.section()?.getAttribute('aria-labelledby') ?? '';
		expect(document.getElementById(giftTitle)?.textContent).toBe('Share the donate page');
		await fromGift.press('Copy link');
		expect(fromGift.address()?.value).toBe(URL_SHARED);
		expect(fromGift.address()?.getAttribute('aria-label')).toBe('Link to the donate page');
	});

	it('says the link is copied for two seconds, on the button, its tooltip, and the status region', async () => {
		const writeText = clipboard(async () => {});
		const { named, press, status } = card();
		const region = status();
		expect(region?.textContent).toBe('');
		await press('Copy link');
		expect(writeText).toHaveBeenCalledWith(URL_SHARED);
		const copyButton = named('Link copied');
		expect(copyButton).toBeDefined();
		expect(copyButton?.getAttribute('data-done')).toBe('true');
		expect(
			document.getElementById(copyButton?.getAttribute('data-ds-tip') ?? '')?.textContent
		).toBe('Link copied');
		expect(status()).toBe(region);
		expect(region?.textContent).toBe('Link copied');
		act(() => vi.advanceTimersByTime(1999));
		expect(named('Link copied')).toBeDefined();
		act(() => vi.advanceTimersByTime(1));
		const reset = named('Copy link');
		expect(reset).toBeDefined();
		expect(reset?.getAttribute('data-done')).toBe('false');
		expect(document.getElementById(reset?.getAttribute('data-ds-tip') ?? '')?.textContent).toBe(
			'Copy link'
		);
		expect(region?.textContent).toBe('');
	});

	it('ignores a second press while Link copied is still showing', async () => {
		const writeText = clipboard(async () => {});
		const { named, press } = card();
		await press('Copy link');
		expect(writeText).toHaveBeenCalledTimes(1);
		await press('Link copied');
		expect(writeText).toHaveBeenCalledTimes(1);
		expect(named('Link copied')).toBeDefined();
	});
});
