import { act } from 'react';
import { describe, expect, it, onTestFinished } from 'vitest';
import { mount, render } from '../render.testing';
import { PageState } from './PageState.jsx';

// what a page shows in place of its content, on page-state-css: the empty state under a page's
// header, the 404 and 500 as the page itself, and loading as a polite status.

describe('a page state', () => {
	it('empty: an h2 under the page header, with no code', () => {
		const root = render(PageState, {
			variant: 'empty',
			title: 'No gifts yet',
			body: 'Gifts show up here as soon as a donor gives, or when you add one by hand.'
		});

		const state = root.querySelector('.ds-page-state');
		expect(state?.className).toBe('ds-page-state adm-pagestate');
		expect(state?.querySelector('.ds-page-state-title')?.tagName).toBe('H2');
		expect(state?.querySelector('.ds-page-state-code')).toBeNull();
		expect(state?.querySelector('.ds-page-state-actions')).toBeNull();
		expect(state?.querySelector('[role]')).toBeNull();
	});

	it('not found: the 404 code, an h1 and its one way on', () => {
		const root = render(PageState, {
			variant: 'not-found',
			title: 'Page not found',
			body: 'We couldn’t find what you’re looking for.',
			action: (
				<a className="ds-btn ds-btn-primary" href="/admin">
					Go back
				</a>
			)
		});

		expect(root.querySelector('.ds-page-state-code')?.textContent).toBe('404');
		expect(root.querySelector('h1.ds-page-state-title')?.textContent).toBe('Page not found');
		expect(root.querySelector('.ds-page-state-actions a')?.getAttribute('href')).toBe('/admin');
	});

	it('error: the 500 code outside an alert holding the title and body, and its retry under it', () => {
		const root = render(PageState, {
			variant: 'error',
			title: 'Something went wrong',
			body: 'Something went wrong on our end. Please try again.',
			action: <button type="button">Try again</button>
		});

		const state = root.querySelector('.ds-page-state');
		expect(state?.className).toBe('ds-page-state ds-page-state-error adm-pagestate');
		expect(state?.firstElementChild?.textContent).toBe('500');
		const alert = state?.querySelector('[role="alert"]');
		expect(alert?.className).toBe('ds-page-state-message');
		expect(alert?.querySelector('h1')?.textContent).toBe('Something went wrong');
		expect(alert?.querySelector('.ds-page-state-body')?.textContent).toBe(
			'Something went wrong on our end. Please try again.'
		);
		expect(alert?.querySelector('button')).toBeNull();
		expect(state?.querySelector('.ds-page-state-actions button')?.textContent).toBe('Try again');
		expect(state?.hasAttribute('aria-busy')).toBe(false);
	});

	it('error: says it is busy while the retry runs', () => {
		const root = render(PageState, { variant: 'error', title: 'Something went wrong', busy: true });

		expect(root.querySelector('.ds-page-state')?.getAttribute('aria-busy')).toBe('true');
	});

	it('takes focus on its title where the caller says a navigation landed on it', () => {
		const root = render(PageState, {
			variant: 'not-found',
			title: 'Page not found',
			focusTitle: true
		});

		const title = root.querySelector('.ds-page-state-title');
		expect(title?.getAttribute('tabindex')).toBe('-1');
		expect(document.activeElement).toBe(title);
		// the hook ../../styles/adm.css takes base.css's ring off by (../../styles/page-state.spec.ts).
		expect(title?.className).toBe('ds-page-state-title adm-pagestate__title');
	});

	it('takes focus again for each arrival its caller keys, even one that reads the same', () => {
		const state = mount(PageState, {
			variant: 'not-found',
			title: 'Page not found',
			focusTitle: 'first-arrival'
		});
		const elsewhere = document.createElement('button');
		document.body.append(elsewhere);
		onTestFinished(() => elsewhere.remove());
		act(() => elsewhere.focus());

		state.again({ variant: 'not-found', title: 'Page not found', focusTitle: 'first-arrival' });
		expect(document.activeElement).toBe(elsewhere);

		state.again({ variant: 'not-found', title: 'Page not found', focusTitle: 'second-arrival' });
		expect(document.activeElement).toBe(state.root.querySelector('.ds-page-state-title'));
	});

	it('takes focus again when the state changes in place under one arrival', () => {
		const state = mount(PageState, {
			variant: 'not-found',
			title: 'Page not found',
			focusTitle: true
		});
		const elsewhere = document.createElement('button');
		document.body.append(elsewhere);
		onTestFinished(() => elsewhere.remove());
		act(() => elsewhere.focus());

		state.again({ variant: 'error', title: 'Something went wrong', focusTitle: true });

		expect(document.activeElement).toBe(state.root.querySelector('.ds-page-state-title'));
	});

	it('loading: a polite status whose line is written once it is on the page', async () => {
		const root = render(PageState, { variant: 'loading', label: 'Loading gifts…' });
		await act(async () => {});

		const state = root.querySelector('.ds-page-state-loading');
		expect(state?.classList.contains('adm-pagestate')).toBe(true);
		expect(state?.getAttribute('role')).toBe('status');
		expect(state?.getAttribute('aria-live')).toBe('polite');
		expect(state?.querySelector('.ds-spinner')?.getAttribute('aria-hidden')).toBe('true');
		expect(state?.textContent).toBe('Loading gifts…');
	});
});
