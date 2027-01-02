import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { withToasts } from '$lib/admin/toasts.testing';
import { configurationDocUrl } from '$lib/deployment-wording';
import Processor, { handle } from './_app.admin.payments.$processor';

// what one processor's page says, mounted in a stub with the loader's answer handed in. what is
// asserted is the words a reader meets, scoped to the part of the page each belongs to, and what a
// press posts.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** mounts `tree` into a document that lives as long as the case, and hands back its root element. */
function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

type Drawn = Parameters<typeof Processor>[0]['loaderData'];
type Card = NonNullable<Drawn['card']>;

/** a working Stripe account: every reading in, nothing to do. */
const STRIPE: Card = {
	processor: 'stripe',
	label: 'Stripe',
	unreadable: null,
	rails: [
		{ rail: 'card', label: 'Card', standing: 'approved', note: null },
		{ rail: 'ach', label: 'Bank account', standing: 'never_requested', note: null }
	],
	wallets: 'everywhere',
	notices: 'working',
	endpointListed: true,
	recurring: 'ready',
	charityRate: null,
	attention: null
};

/** the page of `card`'s processor, with every press recorded as the body it posted. */
function screen(card: Card, answer: unknown = null) {
	return page({ processor: card.processor, label: card.label, card }, answer);
}

function page(drawn: Drawn, answer: unknown = null) {
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			path: '/admin/payments/:processor',
			handle,
			action: async ({ request }) => {
				posted.push(await request.formData());
				return answer;
			},
			Component: () =>
				createElement(Processor as never, {
					loaderData: drawn,
					actionData: undefined,
					params: { processor: drawn.processor },
					matches: []
				})
		}
	]);
	const at = `/admin/payments/${drawn.processor}`;
	return { root: mount(withToasts(createElement(Stub, { initialEntries: [at] }))), posted };
}

describe('a processor that is not set up', () => {
	it.each([
		['stripe', 'Stripe'],
		['paypal', 'PayPal'],
		['chariot', 'Chariot'],
		['nowpayments', 'NOWPayments']
	] as const)('marks %s not set up and links to its setup guide', (processor, label) => {
		const { root } = page({ processor, label, card: null });

		expect(root.querySelector('.ds-badge')?.textContent).toBe('Not set up');
		const external = [...root.querySelectorAll('a')].find(
			(link) => link.getAttribute('href') === configurationDocUrl(processor)
		);
		expect(external).toBeDefined();
	});

	it('links Chariot setup to Organization for the EIN', () => {
		const { root } = page({ processor: 'chariot', label: 'Chariot', card: null });

		expect(
			[...root.querySelectorAll('a')].some(
				(link) => link.getAttribute('href') === '/admin/settings/organisation'
			)
		).toBe(true);
	});
});

/** the words of each line on the ledger under `heading`, as label then word. */
function lines(root: HTMLElement, heading: string): string[][] {
	const block = [...root.querySelectorAll<HTMLElement>('.adm-named')].find(
		(named) => named.querySelector('h2')?.textContent === heading
	);
	if (block === undefined) throw new Error(`the page drew nothing under ${heading}`);
	return [...block.querySelectorAll('.adm-status__head')].map((head) => [
		head.querySelector('.adm-status__label')?.textContent ?? '',
		head.querySelector('.adm-status__word')?.textContent ?? ''
	]);
}

/** the part of the page under `heading`, or `undefined` where it draws none. */
function block(root: HTMLElement, heading: string): HTMLElement | undefined {
	return [...root.querySelectorAll<HTMLElement>('.adm-named')].find(
		(named) => named.querySelector('h2')?.textContent === heading
	);
}

describe('Stripe’s page', () => {
	it('draws the ways of paying, the notices, the repeating gifts and the events Stripe reports', () => {
		const stripe = screen(STRIPE).root;
		expect(stripe.querySelector('.ds-badge')).toBeNull();
		expect(lines(stripe, 'Donation methods')).toEqual([
			['Card', ''],
			['Bank account', 'Not asked for'],
			['Wallet buttons', '']
		]);
		expect(block(stripe, 'Payment notices')?.textContent).toContain(
			'Stripe tells this site each time a gift is paid.'
		);
		expect(lines(stripe, 'Recurring donations')).toEqual([
			['Monthly', ''],
			['Yearly', '']
		]);
		expect(block(stripe, 'Webhooks')?.querySelector('summary')?.textContent).toBe('16 events');
		expect(stripe.querySelector('.adm-banner')).toBeNull();
		expect([...stripe.querySelectorAll('button')].map((one) => one.textContent)).not.toContain(
			'Register all sites'
		);
	});

	it('offers Register all sites where the wallet buttons are not showing everywhere, and posts that form', async () => {
		const { root, posted } = screen(
			{ ...STRIPE, wallets: 'not_everywhere' },
			{ wallets: { state: 'levelled', failed: [] } }
		);
		const methods = block(root, 'Donation methods');
		expect(lines(root, 'Donation methods').at(-1)).toEqual([
			'Wallet buttons',
			'Not showing everywhere'
		]);
		expect(methods?.textContent).toContain(
			'Apple Pay and Google Pay show only on sites registered with Stripe.'
		);

		await press(methods, 'Register all sites');

		expect(posted.map((body) => Object.fromEntries(body))).toEqual([
			{ __form_id__: 'payments-wallets' }
		]);
	});

	it('names each site the press could not register', async () => {
		const { root } = screen(
			{ ...STRIPE, wallets: 'not_everywhere' },
			{
				wallets: {
					state: 'levelled',
					failed: [{ host: 'www.hope.example', detail: 'Stripe refused it.' }]
				}
			}
		);
		const methods = block(root, 'Donation methods');

		await press(methods, 'Register all sites');

		expect(methods?.textContent).toContain('www.hope.example Stripe refused it.');
	});

	it('says which reads it lost, renders plain failure detail with a setup guide link, and draws the rest', () => {
		const stripe = screen({
			...STRIPE,
			rails: null,
			wallets: null,
			unreadable: {
				says: ['which ways of paying it can take', 'which sites draw wallet buttons'],
				detail: 'Stripe rejected this site’s credentials.',
				docSection: 'stripe'
			}
		}).root;

		expect(stripe.textContent).toContain(
			'This site couldn’t read your Stripe account, so it can’t say which ways of paying it can take or which sites draw wallet buttons.'
		);
		expect(stripe.textContent).toContain('Stripe rejected this site’s credentials.');
		const guide = [...stripe.querySelectorAll('a')].find(
			(link) => link.getAttribute('href') === configurationDocUrl('stripe-keys')
		);
		expect(guide?.textContent).toContain('Stripe setup guide');
		expect(block(stripe, 'Donation methods')).toBeUndefined();
		expect(block(stripe, 'Recurring donations')).toBeDefined();
	});

	it.each([
		{
			processor: 'stripe' as const,
			label: 'Stripe',
			section: 'stripe-keys' as const
		},
		{
			processor: 'paypal' as const,
			label: 'PayPal',
			section: 'paypal-credentials-and-api-url' as const
		},
		{
			processor: 'chariot' as const,
			label: 'Chariot',
			section: 'chariot-credentials-and-api-url' as const
		},
		{
			processor: 'nowpayments' as const,
			label: 'NOWPayments',
			section: 'nowpayments-credentials-and-payout-currency' as const
		}
	])(
		'links $label unreadable credential errors straight to #$section',
		({ processor, label, section }) => {
			const root = screen({
				...STRIPE,
				processor,
				label,
				rails: null,
				wallets: null,
				unreadable: {
					says: ['which ways of paying it can take'],
					detail: `${label} rejected this site’s credentials.`,
					docSection: processor
				}
			}).root;

			const guide = [...root.querySelectorAll('a')].find(
				(link) => link.getAttribute('href') === configurationDocUrl(section)
			);
			expect(guide?.textContent).toContain(`${label} setup guide`);
		}
	);

	it('links to the Stripe setup guide when wallet registration fails on credentials', async () => {
		const { root } = screen(
			{ ...STRIPE, wallets: 'not_everywhere' },
			{
				wallets: {
					state: 'unreadable',
					detail: 'Stripe rejected this site’s credentials.',
					docSection: 'stripe'
				}
			}
		);
		const methods = block(root, 'Donation methods');

		await press(methods, 'Register all sites');

		expect(methods?.textContent).toContain('Stripe rejected this site’s credentials.');
		expect(methods?.querySelector('a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-keys')
		);
	});
});

/** clicks the button named `name` inside `within`, and lets the press and its answer land. */
async function press(within: HTMLElement | undefined, name: string): Promise<void> {
	const button = [...(within?.querySelectorAll('button') ?? [])].find(
		(one) => one.textContent === name
	);
	if (button === undefined) throw new Error(`no ${name} button`);
	await act(async () => {
		button.click();
	});
	await act(async () => {
		await new Promise((settle) => setTimeout(settle, 0));
	});
}

describe('payment notices', () => {
	it('says notices aren’t set up and links to the Stripe setup guide', () => {
		const stripe = screen({ ...STRIPE, notices: 'unset', endpointListed: false }).root;
		const notices = block(stripe, 'Payment notices');
		const banner = notices?.querySelector<HTMLElement>('.adm-banner');
		expect(banner?.querySelector('.adm-banner__word')?.textContent).toBe(
			'Payment notices: Not set up'
		);
		expect(banner?.textContent).toContain(
			'Donation forms leave Stripe out until it can tell this site about payments.'
		);
		expect(banner?.textContent).not.toContain('Donors are being charged');
		expect(banner?.querySelector('a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-payment-notices')
		);
	});

	it('tells the deployer to keep an existing Stripe endpoint and links to the payment notices guide', () => {
		const notices = block(
			screen({ ...STRIPE, notices: 'unset', endpointListed: true }).root,
			'Payment notices'
		);

		expect(notices?.querySelector('.adm-banner__body')?.textContent).toContain(
			'Stripe already lists a payment-notice endpoint for this address.'
		);
		expect(notices?.querySelector('.adm-banner__body a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-payment-notices')
		);
	});

	it('warns before creating a duplicate endpoint when Stripe could not say whether one exists', () => {
		const notices = block(
			screen({ ...STRIPE, notices: 'unset', endpointListed: null }).root,
			'Payment notices'
		);

		expect(notices?.querySelector('.adm-banner__body')?.textContent).toContain(
			'This site couldn’t check whether Stripe already lists a payment-notice endpoint for this address.'
		);
		expect(notices?.querySelector('.adm-banner__body a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-payment-notices')
		);
	});

	it('says notices are not arriving where they fail at the processor', () => {
		const stripe = screen({ ...STRIPE, notices: 'failing', endpointListed: false }).root;
		const notices = block(stripe, 'Payment notices');

		expect(notices?.querySelector('.adm-banner__word')?.textContent).toBe(
			'Payment notices: Not arriving'
		);
		expect(notices?.textContent).toContain(
			'Donors are being charged, but their gifts stay pending here until Stripe confirms them.'
		);
		expect(notices?.querySelector('.adm-banner__body')?.textContent).toContain(
			'repair payment notices'
		);
		expect(notices?.querySelector('.adm-banner__body a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-payment-notices')
		);
	});

	const NOWPAYMENTS: Card = {
		...STRIPE,
		processor: 'nowpayments',
		label: 'NOWPayments',
		rails: null,
		wallets: null,
		recurring: null,
		endpointListed: null
	};

	it('says what an unset IPN secret costs crypto gifts and links to the NOWPayments IPN guide', () => {
		const nowpayments = screen({ ...NOWPAYMENTS, notices: 'unset' }).root;
		const notices = block(nowpayments, 'Payment notices');
		expect(notices?.querySelector('.adm-banner')?.textContent).toContain(
			'Donation forms leave NOWPayments out until it can tell this site about payments.'
		);
		expect(notices?.querySelector('.adm-banner__body a')?.getAttribute('href')).toBe(
			configurationDocUrl('nowpayments-ipn-secret')
		);
	});

	it('draws a set IPN secret no notice has confirmed as a note, not a warning', () => {
		const nowpayments = screen({ ...NOWPAYMENTS, notices: 'unconfirmed' }).root;
		const notices = block(nowpayments, 'Payment notices');

		expect(notices?.querySelector('.adm-banner')).toBeNull();
		expect(lines(nowpayments, 'Payment notices')).toEqual([['Not confirmed yet', '']]);
		expect(notices?.textContent).toContain(
			'The IPN secret is set. It’s confirmed the first time NOWPayments tells this site a crypto gift was paid within half an hour of the donor starting it.'
		);
	});
});

it.each([
	['paypal', 'PayPal', 'paypal-payment-notices'],
	['chariot', 'Chariot', 'chariot-payment-notices']
] as const)(
	'says donation forms leave %s out where its notices are unset',
	(processor, label, docSection) => {
		const { root } = screen({
			...STRIPE,
			processor,
			label,
			rails: null,
			wallets: null,
			notices: 'unset'
		});

		const notices = block(root, 'Payment notices')?.querySelector('.adm-banner');
		expect(notices?.textContent).toContain(
			`Donation forms leave ${label} out until it can tell this site about payments.`
		);
		expect(notices?.querySelector('a')?.getAttribute('href')).toBe(configurationDocUrl(docSection));
	}
);

// PayPal captures a one-time gift only when its notice arrives, and marking a fund gift received
// reaches this site only as a notice, so neither can say what Stripe's page says.
it.each([
	[
		'paypal',
		'One-time gifts aren’t being charged. Recurring gifts are, but they aren’t recorded as paid here.',
		'paypal-payment-notices'
	],
	[
		'chariot',
		'Fund gifts stay pending here, even once you mark them received in Chariot’s dashboard.',
		'chariot-payment-notices'
	]
] as const)('says what notices not arriving from %s costs', (processor, cost, docSection) => {
	const { root } = screen({ ...STRIPE, processor, wallets: null, notices: 'failing' });
	const notices = block(root, 'Payment notices')?.querySelector('.adm-banner');

	expect(notices?.textContent).toContain(cost);
	expect(notices?.querySelector('a')?.getAttribute('href')).toBe(configurationDocUrl(docSection));
});

describe('Set up recurring gifts', () => {
	const ABSENT: Card = { ...STRIPE, recurring: 'absent' };

	it('is offered where the account holds nothing, and posts that form', async () => {
		const { root, posted } = screen(ABSENT, {
			recurring: { label: 'Stripe', outcome: 'set_up', detail: null }
		});
		const recurring = block(root, 'Recurring donations');
		expect(lines(root, 'Recurring donations')).toEqual([
			['Monthly', 'Not set up'],
			['Yearly', 'Not set up']
		]);

		await press(recurring, 'Set up recurring gifts');

		expect(posted.map((body) => Object.fromEntries(body))).toEqual([
			{ __form_id__: 'payments-recurring' }
		]);
		expect(recurring?.querySelector('[role="status"]')?.textContent).toBe(
			'Your Stripe account can now collect recurring gifts.'
		);
	});

	it('says it could not, with the processor’s sentence and setup guide link when credentials fail', async () => {
		const { root } = screen(ABSENT, {
			recurring: {
				label: 'Stripe',
				outcome: 'failed',
				detail: 'Stripe rejected this site’s credentials. Stripe said: Invalid API Key',
				docSection: 'stripe'
			}
		});
		const recurring = block(root, 'Recurring donations');

		await press(recurring, 'Set up recurring gifts');

		expect(recurring?.textContent).toContain(
			'This site couldn’t set up recurring gifts on your Stripe account, and nothing was changed.'
		);
		expect(recurring?.textContent).toContain(
			'Stripe rejected this site’s credentials. Stripe said: Invalid API Key. See the Stripe setup guide'
		);
		expect(recurring?.querySelector('a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-keys')
		);
	});

	it('links to the Stripe setup guide beside a per-host wallet registration refusal', async () => {
		const { root } = screen(
			{ ...STRIPE, wallets: 'not_everywhere' },
			{
				wallets: {
					state: 'levelled',
					failed: [
						{
							host: 'give.example',
							detail: 'Stripe rejected this site’s credentials. Stripe said: Invalid API Key',
							docSection: 'stripe'
						}
					]
				}
			}
		);
		const methods = block(root, 'Donation methods');
		await press(methods, 'Register all sites');

		expect(methods?.textContent).toContain(
			'give.example Stripe rejected this site’s credentials. Stripe said: Invalid API Key. See the Stripe setup guide'
		);
		expect(methods?.querySelector('a')?.getAttribute('href')).toBe(
			configurationDocUrl('stripe-keys')
		);
	});

	it('is not offered where the account already holds it', () => {
		const recurring = block(screen(STRIPE).root, 'Recurring donations');

		expect(recurring?.querySelector('button')).toBeNull();
	});
});

describe('PayPal’s page', () => {
	const PAYPAL: Card = {
		...STRIPE,
		processor: 'paypal',
		label: 'PayPal',
		rails: null,
		wallets: null,
		charityRate: true
	};

	it('draws no Donation methods where it has no ledger, and no Webhooks', () => {
		const paypal = screen(PAYPAL).root;

		expect(block(paypal, 'Donation methods')).toBeUndefined();
		expect(block(paypal, 'Webhooks')).toBeUndefined();
	});

	it('states the charity rate and links to the PayPal setup guide when standard rate applies', () => {
		const approved = screen(PAYPAL).root;
		expect(lines(approved, 'Charity rate')).toEqual([['Approved by PayPal', '']]);

		const standard = screen({ ...PAYPAL, charityRate: false }).root;
		expect(lines(standard, 'Charity rate')).toEqual([['Standard rate', '']]);
		const charity = block(standard, 'Charity rate');
		expect(charity?.querySelector('a')?.getAttribute('href')).toBe(
			configurationDocUrl('paypal-charity-rate')
		);
	});

	it('draws no charity rate on a processor that has none', () => {
		expect(block(screen(STRIPE).root, 'Charity rate')).toBeUndefined();
	});
});
