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

type Drawn = { state: BannerState; copyUrl?: string; undoable?: boolean };

function mountBanner(initial: Drawn) {
	let setProps: ((next: Drawn) => void) | undefined;
	function Host() {
		const [props, updateProps] = useState(initial);
		setProps = updateProps;
		return createElement(PublishBanner, {
			state: props.state,
			version: 1,
			noun: 'Home page',
			address: null,
			livePath: '/',
			preview: '/preview/d1',
			unpublishable: false,
			undoable: props.undoable ?? false,
			liveLink: 'Open donation page',
			copyUrl: props.copyUrl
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
		expect(mounted.root.querySelector('.adm-actions')?.textContent).toBe('Open donation page');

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

	it('tells a screen reader the page is public once a Publish lands', () => {
		const mounted = mountBanner({ state: 'changed' });
		const status = mounted.root.querySelector('p[role="status"]');
		expect(status?.textContent).toBe('');

		mounted.update({ state: 'public' });
		expect(mounted.root.querySelector('p[role="status"]')).toBe(status);
		expect(status?.textContent).toBe('Your Home page is public');
		expect(status?.className).toBe('adm-vh');
	});
});

describe('PublishBanner copy link', () => {
	it.each(['public', 'changed'] as const)(
		'offers Copy link beside Open donation page in %s state and copies copyUrl',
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

	it('reveals a read-only URL box, announces wayOut, selects on focus, and hides on state leave', async () => {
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

		mounted.update({ state: 'not_public', copyUrl: 'https://give.example.org/' });
		expect(mounted.root.querySelector('input[aria-label="Home page link"]')).toBeNull();
	});

	it.each(['not_public', 'ended'] as const)('omits Copy link when state is %s', (state) => {
		const { root } = mountBanner({ state, copyUrl: 'https://give.example.org/' });

		expect(root.querySelector('button[aria-label="Copy link"]')).toBeNull();
	});

	it('omits Copy link when copyUrl is not provided', () => {
		const { root } = mountBanner({ state: 'public' });

		expect(root.querySelector('button[aria-label="Copy link"]')).toBeNull();
	});
});
