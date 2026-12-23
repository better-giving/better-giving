import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BannerState } from '$lib/page/edit-forms';
import { PublishBanner } from './publish-banner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

type Drawn = { state: BannerState; copyUrl?: string; donateUrl?: string; undoable?: boolean };

function mountBanner(initial: Drawn) {
	let setProps: ((next: Drawn) => void) | undefined;
	function Host() {
		const [props, updateProps] = useState(initial);
		setProps = updateProps;
		return createElement(PublishBanner, {
			state: props.state,
			version: 1,
			noun: 'Home page',
			livePath: '/',
			preview: '/preview/d1',
			unpublishable: false,
			undoable: props.undoable ?? false,
			liveLink: 'Open Home page',
			copyUrl: props.copyUrl,
			donateUrl: props.donateUrl
		});
	}
	const Stub = createRoutesStub([{ path: '/admin/donation-page', Component: Host }]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: ['/admin/donation-page'] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return {
		root,
		update(next: Drawn) {
			act(() => setProps?.(next));
		}
	};
}

describe('PublishBanner on the home page', () => {
	it('draws the presses with no banner while it is public, and the banner while changes wait', () => {
		const mounted = mountBanner({ state: 'public' });
		expect(mounted.root.querySelector('.adm-banner')).toBeNull();
		expect(mounted.root.querySelector('.adm-actions')?.textContent).toBe('Open Home page');

		mounted.update({ state: 'changed' });
		expect(mounted.root.querySelector('.adm-banner__word')?.textContent).toBe(
			'Changes not public yet'
		);
	});

	it('keeps the focus on Undo publish as the banner comes and goes', () => {
		const mounted = mountBanner({ state: 'public', undoable: true });
		const undo = mounted.root.querySelector('button');
		expect(undo?.textContent).toBe('Undo publish');
		undo?.focus();

		mounted.update({ state: 'changed', undoable: true });
		expect(mounted.root.querySelector('.adm-banner')).not.toBeNull();
		expect(document.activeElement).toBe(undo);

		mounted.update({ state: 'public', undoable: true });
		expect(document.activeElement).toBe(undo);
	});
});

describe('PublishBanner copy link', () => {
	it.each(['public', 'changed'] as const)(
		'offers Copy link beside Open Home page in %s state and copies copyUrl',
		async (state) => {
			const writeText = vi.fn().mockResolvedValue(undefined);
			stubClipboard(writeText);

			const { root } = mountBanner({ state, copyUrl: 'https://give.example.org/' });
			const copyButton = root.querySelector<HTMLButtonElement>('button[aria-label="Copy link"]');
			expect(copyButton).not.toBeNull();
			expect(copyButton?.textContent).toContain('Copy link');

			await act(async () => {
				copyButton?.click();
			});

			expect(writeText).toHaveBeenCalledWith('https://give.example.org/');
			expect(copyButton?.getAttribute('aria-label')).toBe('Link copied');
			expect(copyButton?.getAttribute('data-done')).toBe('true');
		}
	);

	it('reveals a read-only URL box, announces wayOut, and selects on focus', async () => {
		vi.useFakeTimers();
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const writeText = vi.fn().mockRejectedValue(new Error('denied'));
		stubClipboard(writeText);

		const mounted = mountBanner({ state: 'public', copyUrl: 'https://give.example.org/' });
		const copyButton = mounted.root.querySelector<HTMLButtonElement>(
			'button[aria-label="Copy link"]'
		);
		expect(copyButton).not.toBeNull();

		await act(async () => {
			copyButton?.click();
			await vi.advanceTimersByTimeAsync(10);
		});

		const shown = mounted.root.querySelector<HTMLInputElement>(
			'input[aria-label="Home page link"]'
		);
		expect(shown?.value).toBe('https://give.example.org/');
		expect(shown?.readOnly).toBe(true);
		expect(mounted.root.querySelector('[aria-live="polite"]')?.textContent).toContain(
			'The link is shown below, to copy by hand.'
		);
		shown?.focus();
		expect(shown?.selectionStart).toBe(0);
		expect(shown?.selectionEnd).toBe(shown?.value.length);
	});

	const LINKS = {
		copyUrl: 'https://give.example.org/',
		donateUrl: 'https://give.example.org/donate'
	};

	it('offers Copy donate link after Copy link, copying the donate form’s address', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		stubClipboard(writeText);
		const { root } = mountBanner({ state: 'public', ...LINKS });
		const presses = [...root.querySelectorAll('button')];
		expect(presses.map((one) => one.getAttribute('aria-label'))).toEqual([
			'Copy link',
			'Copy donate link'
		]);

		await act(async () => presses[1]?.click());

		expect(writeText).toHaveBeenCalledExactlyOnceWith('https://give.example.org/donate');
		expect(presses[1]?.getAttribute('aria-label')).toBe('Donate link copied');
		expect(presses[0]?.getAttribute('aria-label')).toBe('Copy link');
	});

	it('shows each address whose copy was refused, under its own name', async () => {
		vi.useFakeTimers();
		onTestFinished(() => {
			vi.useRealTimers();
		});
		stubClipboard(vi.fn().mockRejectedValue(new Error('denied')));
		const { root } = mountBanner({ state: 'public', ...LINKS });

		for (const name of ['Copy donate link', 'Copy link']) {
			await act(async () => {
				root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)?.click();
				await vi.advanceTimersByTimeAsync(10);
			});
		}

		const shown = [...root.querySelectorAll('input')].map((box) => [
			box.getAttribute('aria-label'),
			box.value
		]);
		expect(shown).toHaveLength(2);
		expect(shown).toEqual(
			expect.arrayContaining([
				['Home page link', LINKS.copyUrl],
				['Donate link', LINKS.donateUrl]
			])
		);
	});
});
