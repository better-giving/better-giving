import type { ShouldRevalidateFunctionArgs } from 'react-router';
import { describe, expect, it } from 'vitest';
import { shouldRevalidate } from './_app.admin.books';
import { shouldRevalidate as revalidateQuickBooks } from './_app.admin.integrations.quickbooks';

/** the arguments the router hands over after a press of the form `formId`. */
function pressed(
	formId: string,
	defaultShouldRevalidate = true,
	actionStatus = 200
): ShouldRevalidateFunctionArgs {
	const screen = new URL(
		formId === 'correction' ? '/admin/books' : '/admin/integrations/quickbooks',
		'https://give.example'
	);
	const formData = new FormData();
	formData.set('__form_id__', formId);
	return {
		currentUrl: screen,
		currentParams: {},
		nextUrl: screen,
		nextParams: {},
		formMethod: 'POST',
		formAction: screen.pathname,
		formData,
		actionStatus,
		defaultShouldRevalidate
	};
}

describe('shouldRevalidate', () => {
	it('reads nothing again after the start-date preview, which writes nothing', () => {
		expect(revalidateQuickBooks(pressed('quickbooks-start-date-preview'))).toBe(false);
	});

	it.each([
		['a disconnect', 'quickbooks-disconnect'],
		['a retry', 'quickbooks-retry'],
		['an accounts save', 'quickbooks-accounts'],
		['a start-date move', 'quickbooks-start-date']
	])('reads the screen again after %s, which wrote what it shows', (_, formId) => {
		expect(revalidateQuickBooks(pressed(formId))).toBe(true);
	});

	it('leaves a refused press to the router, which reads nothing again after one', () => {
		expect(shouldRevalidate(pressed('correction', false, 400))).toBe(false);
	});

	it('reads the entries again when a correction is told its earlier try was posted', () => {
		expect(shouldRevalidate(pressed('correction', false, 409))).toBe(true);
	});
});
