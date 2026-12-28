import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { withToasts } from '$lib/admin/toasts.testing';
import { chosen } from '$lib/forms/giving-choice.testing';
import Payments from './_app.admin.payments._index';

// the list of services on Payments, mounted in a stub with the loader's answer handed in: what each
// card says, where it goes, and what stands around them. the order and frequencies under the cards
// are $lib/admin/payments/site-ways-to-give.dom.spec.tsx's.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Drawn = Parameters<typeof Payments>[0]['loaderData'];

/** a site where nothing at all is set up. */
const NOTHING: Drawn = {
	processors: [
		{ processor: 'stripe', label: 'Stripe', standing: 'not_set_up' },
		{ processor: 'paypal', label: 'PayPal', standing: 'not_set_up' },
		{ processor: 'chariot', label: 'Chariot', standing: 'not_set_up' },
		{ processor: 'nowpayments', label: 'NOWPayments', standing: 'not_set_up' }
	],
	stocks: 'not_set_up',
	ira: 'not_set_up',
	offer: { methods: [], frequencies: ['one_time'], choice: null, wallets: [] },
	forms: []
};

function screen(drawn: Partial<Drawn> = {}): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/payments',
			Component: () =>
				createElement(Payments as never, {
					loaderData: { ...NOTHING, ...drawn },
					actionData: undefined,
					params: {},
					matches: []
				})
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() =>
		mounted.render(withToasts(createElement(Stub, { initialEntries: ['/admin/payments'] })))
	);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/** each card as its address and the word beside its name, or `null` where it carries none. */
const cards = (root: HTMLElement) =>
	[...root.querySelectorAll('a[href^="/admin/payments/"]')].map((card) => [
		card.getAttribute('href'),
		card.querySelector('.ds-badge')?.textContent ?? null
	]);

it('lists every service with its own page, each saying it is not set up', () => {
	const root = screen();

	expect(cards(root)).toEqual([
		['/admin/payments/stripe', 'Not set up'],
		['/admin/payments/paypal', 'Not set up'],
		['/admin/payments/chariot', 'Not set up'],
		['/admin/payments/nowpayments', 'Not set up'],
		['/admin/payments/stocks', 'Not set up'],
		['/admin/payments/ira', 'Not set up']
	]);
	expect(root.querySelector('.adm-banner')?.textContent).toContain(
		'Donation forms can’t take gifts yet'
	);
});

it('says only what needs a person of a processor that is set up', () => {
	const root = screen({
		processors: [
			{ processor: 'stripe', label: 'Stripe', standing: null },
			{ processor: 'paypal', label: 'PayPal', standing: 'notices_failing' },
			{ processor: 'chariot', label: 'Chariot', standing: 'not_taking' },
			{ processor: 'nowpayments', label: 'NOWPayments', standing: 'not_set_up' }
		],
		stocks: 'on',
		ira: 'off'
	});

	expect(cards(root).map(([, word]) => word)).toEqual([
		null,
		'Notices not arriving',
		'Not taking gifts',
		'Not set up',
		null,
		'Off'
	]);
	expect(root.querySelector('.adm-banner')).toBeNull();
});

it('draws the order and frequencies once a method can be offered, the one a form rests on held', () => {
	expect(screen().textContent).not.toContain('Order and how often');

	const root = screen({
		offer: { ...NOTHING.offer, methods: ['card', 'paypal'] },
		forms: [
			{
				id: 'gala',
				name: 'Gala',
				campaignId: null,
				givingChoice: chosen(['paypal']),
				givesBack: false
			}
		]
	});
	const rows = [...root.querySelectorAll('li')].filter((row) =>
		row.querySelector('[data-ds-name]')
	);

	expect(root.textContent).toContain('Order and how often');
	expect(
		rows.map((row) => [
			row.querySelector('[data-ds-name]')?.textContent,
			row.querySelector('input')?.getAttribute('aria-disabled') === 'true'
		])
	).toEqual([
		['Card', false],
		['PayPal', true]
	]);
});
