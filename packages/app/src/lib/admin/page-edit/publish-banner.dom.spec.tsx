import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BannerState } from '$lib/page/edit-forms';
import { PublishBanner } from './publish-banner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderBanner(state: BannerState, copyUrl?: string) {
	const Stub = createRoutesStub([
		{
			path: '/admin/donation-page',
			Component: () =>
				createElement(PublishBanner, {
					state,
					version: 1,
					noun: 'Home page',
					address: 'give.example.org/',
					livePath: '/',
					preview: '/preview/d1',
					unpublishable: false,
					undoable: false,
					liveLink: 'Open donation page',
					copyUrl
				})
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: ['/admin/donation-page'] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

describe('PublishBanner copy link', () => {
	it.each(['public', 'changed'] as const)(
		'offers Copy link beside Open donation page in %s state and copies copyUrl',
		async (state) => {
			const writeText = vi.fn().mockResolvedValue(undefined);
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: { writeText }
			});

			const root = renderBanner(state, 'https://give.example.org/');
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

	it('reveals a read-only URL box below the banner when clipboard copy is blocked', async () => {
		const writeText = vi.fn().mockRejectedValue(new Error('denied'));
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText }
		});

		const root = renderBanner('public', 'https://give.example.org/');
		const copyButton = root.querySelector<HTMLButtonElement>('button[aria-label="Copy link"]');

		await act(async () => {
			copyButton?.click();
		});

		const shown = root.querySelector<HTMLInputElement>('input[aria-label="Home page link"]');
		expect(shown?.value).toBe('https://give.example.org/');
		expect(shown?.readOnly).toBe(true);
	});

	it.each(['not_public', 'ended'] as const)('omits Copy link when state is %s', (state) => {
		const root = renderBanner(state, 'https://give.example.org/');

		expect(root.querySelector('button[aria-label="Copy link"]')).toBeNull();
	});

	it('omits Copy link when copyUrl is not provided', () => {
		const root = renderBanner('public');

		expect(root.querySelector('button[aria-label="Copy link"]')).toBeNull();
	});
});
