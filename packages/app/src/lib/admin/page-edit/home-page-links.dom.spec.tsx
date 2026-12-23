import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { HomePageLinks } from './home-page-links';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const URL_SHOWN = 'https://give.example.org/';

function stubClipboard(writeText: (text: string) => Promise<void>) {
	const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText }
	});
	onTestFinished(() => {
		if (prior === undefined) Reflect.deleteProperty(navigator, 'clipboard');
		else Object.defineProperty(navigator, 'clipboard', prior);
	});
}

function mount() {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(<HomePageLinks url={URL_SHOWN} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	const copy = root.querySelector<HTMLButtonElement>('button[aria-label="Copy link"]');
	if (copy === null) throw new Error('no Copy link button');
	return { root, copy };
}

describe('the Home page’s links', () => {
	it('opens the live page in a new tab', () => {
		const { root } = mount();

		const open = root.querySelector('a');
		expect(open?.getAttribute('href')).toBe('/');
		expect(open?.getAttribute('target')).toBe('_blank');
	});

	it('copies the page’s full address and says so', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		stubClipboard(writeText);
		const { root, copy } = mount();

		await act(async () => {
			copy.click();
		});

		expect(writeText).toHaveBeenCalledWith(URL_SHOWN);
		expect(copy.getAttribute('aria-label')).toBe('Link copied');
		expect(copy.getAttribute('data-done')).toBe('true');
		expect(root.querySelector('input')).toBeNull();
	});

	it('shows the address to copy by hand where the clipboard is blocked, selected on focus', async () => {
		vi.useFakeTimers();
		onTestFinished(() => {
			vi.useRealTimers();
		});
		stubClipboard(vi.fn().mockRejectedValue(new Error('denied')));
		const { root, copy } = mount();

		await act(async () => {
			copy.click();
			await vi.advanceTimersByTimeAsync(10);
		});

		const shown = root.querySelector<HTMLInputElement>('input[aria-label="Home page link"]');
		expect(shown?.value).toBe(URL_SHOWN);
		expect(shown?.readOnly).toBe(true);
		expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain(
			'The link is shown below, to copy by hand.'
		);
		shown?.focus();
		expect(shown?.selectionStart).toBe(0);
		expect(shown?.selectionEnd).toBe(URL_SHOWN.length);
	});
});
