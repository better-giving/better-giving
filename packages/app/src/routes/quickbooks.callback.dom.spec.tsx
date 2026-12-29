import { createElement, type ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { expect, it } from 'vitest';
import QuickbooksCallback from './quickbooks.callback';
import QuickbooksConnect from './quickbooks.connect';

// the pages the QuickBooks round trip ends on, drawn: the start's two refusals and every arm the
// callback answers with. the round trip begins on the dashboard's QuickBooks screen, so every one of
// them is a way back there.

/** what one page draws, rendered as a document would serve it. */
function page<T>(Page: ComponentType<never>, loaderData: T): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/quickbooks/page',
			Component: () => createElement(Page, { loaderData, params: {}, matches: [] } as never)
		}
	]);
	const held = document.createElement('div');
	held.innerHTML = renderToString(createElement(Stub, { initialEntries: ['/quickbooks/page'] }));
	return held;
}

/** the way back to QuickBooks a page draws, by its words. */
function backToQuickBooks(held: HTMLElement): HTMLAnchorElement | undefined {
	return [...held.querySelectorAll('a')].find((a) => a.textContent === 'Back to QuickBooks');
}

it.each([
	[
		'connected',
		{ outcome: 'connected', companyName: 'Riverbank Trust' },
		'Riverbank Trust is connected',
		[]
	],
	[
		'connected (unnamed)',
		{ outcome: 'connected', companyName: null },
		'QuickBooks is connected',
		[]
	],
	[
		'switched',
		{ outcome: 'switched', previousCompanyName: 'Old Books', companyName: 'New Books' },
		'QuickBooks is connected to a different company',
		[
			'The connection moved from Old Books to New Books.',
			'Sync is paused until you choose the accounts again.'
		]
	],
	[
		'refused: state',
		{ outcome: 'refused', refusal: 'state' },
		'This link has already been used or has expired',
		[]
	],
	[
		'refused: cancelled',
		{ outcome: 'refused', refusal: 'cancelled' },
		'QuickBooks isn’t connected',
		['You cancelled at Intuit.']
	],
	[
		'refused: unavailable',
		{ outcome: 'refused', refusal: 'unavailable' },
		'QuickBooks isn’t connected',
		['Intuit is having trouble.', 'Try again in a few minutes.']
	],
	[
		'refused: request',
		{ outcome: 'refused', refusal: 'request' },
		'QuickBooks isn’t connected',
		['Intuit turned the connection down.']
	],
	[
		'refused: exchange',
		{ outcome: 'refused', refusal: 'exchange' },
		'QuickBooks isn’t connected',
		['Intuit turned the connection down.']
	]
])(
	'draws the callback’s %s page with its heading, explanation, and way back to QuickBooks',
	(_, data, heading, paragraphs) => {
		const held = page(QuickbooksCallback as ComponentType<never>, data);

		expect(held.querySelector('h1')?.textContent).toBe(heading);
		expect([...held.querySelectorAll('p')].map((p) => p.textContent)).toEqual(paragraphs);
		expect(backToQuickBooks(held)?.getAttribute('href')).toBe('/admin/integrations/quickbooks');
	}
);

it('draws the expired-link heading and links back to QuickBooks when the sign-in link is refused', () => {
	const held = page(QuickbooksConnect as ComponentType<never>, { refusal: 'link' });

	expect(held.querySelector('h1')?.textContent).toBe('This link has expired');
	expect([...held.querySelectorAll('p')]).toHaveLength(0);
	expect(backToQuickBooks(held)?.getAttribute('href')).toBe('/admin/integrations/quickbooks');
});

it('says the server’s Intuit settings are missing or wrong in one sentence, and leaves the steps to the QuickBooks page', () => {
	const held = page(QuickbooksConnect as ComponentType<never>, { refusal: 'setup' });

	expect(held.querySelector('h1')?.textContent).toBe('QuickBooks can’t be connected');
	expect([...held.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
		'Some of the server’s Intuit settings are missing or incorrect.'
	]);
	expect(backToQuickBooks(held)?.getAttribute('href')).toBe('/admin/integrations/quickbooks');
});
