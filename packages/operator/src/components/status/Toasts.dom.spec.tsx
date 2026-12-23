import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../render.testing';
import { type ShowToast, ToastProvider, useToast } from './Toasts.jsx';

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

/** a page under the provider, with a box to stand in, and the press that puts a toast up. */
function page() {
	let show: ShowToast = () => {
		throw new Error('nothing drew the press');
	};
	function Screen() {
		show = useToast();
		return <input aria-label="Name" />;
	}
	const root = render(
		() => (
			<ToastProvider>
				<Screen />
			</ToastProvider>
		),
		{}
	);
	return { root, show: (...args: Parameters<ShowToast>) => act(() => show(...args)) };
}

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function region(): HTMLElement {
	const [found, ...more] = document.querySelectorAll<HTMLElement>('body > .ds-toasts');
	if (found === undefined || more.length > 0) throw new Error('not one toast region');
	return found;
}

const standing = () =>
	Array.from(
		region().querySelectorAll('.ds-toast:not([hidden]) > .ds-toast-text'),
		(text) => text.textContent
	);

function dismissal(): HTMLButtonElement {
	const press = region().querySelector<HTMLButtonElement>('.ds-toast:not([hidden]) > button');
	if (press === null) throw new Error('no toast to dismiss');
	return press;
}

describe('the region', () => {
	it('is on the page and empty before any toast, so the first one is a change', () => {
		page();
		expect(region().getAttribute('aria-live')).toBe('polite');
		expect(region().getAttribute('aria-label')).toBe('Notifications');
		expect(region().childElementCount).toBe(0);
	});
});

describe('a toast', () => {
	it('waits for a dialog closing under the press before it goes up', () => {
		const { show } = page();
		show('Changes saved');
		pass(99);
		expect(standing()).toEqual([]);
		pass(1);
		expect(standing()).toEqual(['Changes saved']);
	});

	it.each([
		{ tone: 'success', stands: 2000, drawn: 'ds-toast-success', named: null },
		{ tone: 'error', stands: 5000, drawn: 'ds-toast-error', named: 'Error' },
		{ tone: 'info', stands: 5000, drawn: 'ds-toast-info', named: null }
	] as const)('of $tone leaves after $stands ms', ({ tone, stands, drawn, named }) => {
		const { show } = page();
		show('Said', tone);
		pass(100);
		const toast = region().querySelector(`.ds-toast.${drawn}`);
		expect(toast?.querySelector('svg')?.getAttribute('aria-label')).toBe(named);
		pass(stands - 1);
		expect(standing()).toEqual(['Said']);
		pass(1);
		expect(standing()).toEqual([]);
		// kept, hidden, for the sheet to fade.
		expect(toast?.isConnected).toBe(true);
	});

	it('says the same words again as a toast of its own', () => {
		const { show } = page();
		show('Changes saved');
		show('Changes saved');
		pass(100);
		expect(standing()).toEqual(['Changes saved', 'Changes saved']);
	});

	it('takes the closed ones off the page when the next goes up', () => {
		const { show } = page();
		show('First');
		pass(100);
		pass(2000);
		show('Second');
		pass(100);
		expect(region().childElementCount).toBe(1);
		expect(standing()).toEqual(['Second']);
	});

	it('stays while focus is on any toast, and leaves once it has gone', () => {
		const { root, show } = page();
		show('First');
		show('Second');
		pass(100);
		act(() => dismissal().focus());
		pass(10_000);
		expect(standing()).toEqual(['First', 'Second']);
		act(() => root.querySelector('input')?.focus());
		pass(1000);
		expect(standing()).toEqual([]);
	});
});

describe('Dismiss notification', () => {
	it('closes its own toast, and from the keyboard gives focus back', () => {
		const { root, show } = page();
		const box = root.querySelector('input');
		act(() => box?.focus());
		show('First');
		show('Second');
		pass(100);
		const press = dismissal();
		expect(press.getAttribute('aria-label')).toBe('Dismiss notification');
		act(() => press.focus());
		expect(press.matches(':focus-visible')).toBe(true);
		act(() => press.click());
		expect(standing()).toEqual(['Second']);
		expect(document.activeElement).toBe(box);
	});
});

describe('useToast', () => {
	it('refuses to say nothing on a page with no region', () => {
		const Lost = () => {
			useToast();
			return null;
		};
		vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(() => render(Lost, {})).toThrow('no ToastProvider');
		vi.restoreAllMocks();
	});
});
