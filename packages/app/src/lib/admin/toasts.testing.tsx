import { ToastProvider } from '@better-giving/operator/components/status/Toasts';
import { act, type ReactNode } from 'react';

// a screen's toast as a dom spec reads it: the screen under the region the admin's frame gives it
// (../../routes/_app.tsx), and what stands in that region.

/** `tree` under the page's toast region. */
export function withToasts(tree: ReactNode): ReactNode {
	return <ToastProvider>{tree}</ToastProvider>;
}

/** longer than a toast waits before it goes up (`SETTLE_MS` in the component). */
const UP_MS = 150;

/** closes every toast standing, as its button does, so the next words read are a later press's. */
export async function dismissToasts(): Promise<void> {
	await act(async () => {
		for (const button of document.querySelectorAll<HTMLButtonElement>(
			'.ds-toast:not([hidden]) > button'
		)) {
			button.click();
		}
	});
}

/** the words of every toast standing, once one put up just now has had time to stand. */
export async function toasts(): Promise<(string | null)[]> {
	await act(() => new Promise((resolve) => setTimeout(resolve, UP_MS)));
	return Array.from(
		document.querySelectorAll('.ds-toast:not([hidden]) > .ds-toast-text'),
		(text) => text.textContent
	);
}
