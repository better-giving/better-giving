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

function mountBanner(initial: {
	state: BannerState;
	copyUrl?: string;
	noun?: 'campaign' | 'Home page';
}) {
	let setProps:
		| ((next: { state: BannerState; copyUrl?: string; noun?: 'campaign' | 'Home page' }) => void)
		| undefined;
	function Host() {
		const [props, updateProps] = useState(initial);
		setProps = updateProps;
		return createElement(PublishBanner, {
			state: props.state,
			version: 1,
			noun: props.noun ?? 'Home page',
			address: 'give.example.org/',
			livePath: '/',
			preview: '/preview/d1',
			unpublishable: false,
			undoable: false,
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
		update(next: { state: BannerState; copyUrl?: string; noun?: 'campaign' | 'Home page' }) {
			act(() => setProps?.(next));
		}
	};
}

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

	it('reveals a monospace read-only URL box, announces wayOut, selects on focus, and hides on state leave', async () => {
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
		expect(shown?.className).toContain('ds-field-input-mono');
		expect(mounted.root.querySelector('[aria-live="polite"]')?.textContent).toContain(
			'The link is shown below this banner, to copy by hand.'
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

	it('labels the fallback URL box as Campaign link for campaigns and hides it when copyUrl changes', async () => {
		vi.useFakeTimers();
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const writeText = vi.fn().mockRejectedValue(new Error('denied'));
		stubClipboard(writeText);

		const mounted = mountBanner({
			state: 'public',
			noun: 'campaign',
			copyUrl: 'https://give.example.org/winter-coats'
		});
		const copyButton = mounted.root.querySelector<HTMLButtonElement>(
			'button[aria-label="Copy link"]'
		);

		await act(async () => {
			copyButton?.click();
			await vi.advanceTimersByTimeAsync(10);
		});

		const shown = mounted.root.querySelector<HTMLInputElement>('input[aria-label="Campaign link"]');
		expect(shown?.value).toBe('https://give.example.org/winter-coats');

		mounted.update({
			state: 'public',
			noun: 'campaign',
			copyUrl: 'https://give.example.org/spring-drive'
		});
		expect(mounted.root.querySelector('input[aria-label="Campaign link"]')).toBeNull();
	});
});
