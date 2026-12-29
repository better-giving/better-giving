import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { envLine, RECREATE_APP, setupWebhookCommand } from '@better-giving/operator/deploy-split';
import { describe, expect, it, onTestFinished } from 'vitest';
import { withToasts } from '$lib/admin/toasts.testing';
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
	const slabs = (root: HTMLElement) =>
		[...root.querySelectorAll('pre')].map((slab) => slab.textContent);

	it('says so beside its name, with the values and the commands that set it up', () => {
		const { root } = page({ processor: 'stripe', label: 'Stripe', card: null });

		expect(root.querySelector('.ds-badge')?.textContent).toBe('Not set up');
		expect(root.querySelector('h2')?.textContent).toBe('For whoever runs the server');
		expect(slabs(root)).toEqual([
			'STRIPE_SECRET_KEY=',
			'STRIPE_PUBLISHABLE_KEY=',
			setupWebhookCommand('stripe'),
			RECREATE_APP
		]);
	});

	it.each([
		['paypal', 'PayPal', ['PAYPAL_CLIENT_ID=', 'PAYPAL_CLIENT_SECRET=']],
		['chariot', 'Chariot', ['CHARIOT_API_KEY=']]
	] as const)('gives %s its values and the commands that set it up', (processor, label, values) => {
		const { root } = page({ processor, label, card: null });

		expect(slabs(root)).toEqual([...values, setupWebhookCommand(processor), RECREATE_APP]);
	});

	it('gives NOWPayments no notices command, its IPN secret being one of the values', () => {
		const { root } = page({ processor: 'nowpayments', label: 'NOWPayments', card: null });

		expect(slabs(root)).toEqual([
			'NOWPAYMENTS_API_KEY=',
			'NOWPAYMENTS_IPN_SECRET=',
			'NOWPAYMENTS_OUTCOME_CURRENCY=',
			RECREATE_APP
		]);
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

	it('says which reads it lost and the port’s sentence, and draws the rest', () => {
		const stripe = screen({
			...STRIPE,
			rails: null,
			wallets: null,
			unreadable: {
				says: ['which ways of paying it can take', 'which sites draw wallet buttons'],
				detail: 'Stripe refused `STRIPE_SECRET_KEY`.'
			}
		}).root;

		expect(stripe.textContent).toContain(
			'This site couldn’t read your Stripe account, so it can’t say which ways of paying it can take or which sites draw wallet buttons.'
		);
		expect(stripe.querySelector('code')?.textContent).toBe('STRIPE_SECRET_KEY');
		expect(block(stripe, 'Donation methods')).toBeUndefined();
		expect(block(stripe, 'Recurring donations')).toBeDefined();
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
	/** the commands a banner under Payment notices hands whoever runs the server. */
	const commands = (notices: HTMLElement | null | undefined) =>
		[...(notices?.querySelectorAll('pre') ?? [])].map((slab) => slab.textContent);

	it('says notices aren’t set up where the value is not in .env, with the setup script', () => {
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
		expect(commands(banner)).toEqual([setupWebhookCommand('stripe'), RECREATE_APP]);
	});

	it('keeps an endpoint Stripe already lists, sending the deployer to its secret and not the script', () => {
		const notices = block(
			screen({ ...STRIPE, notices: 'unset', endpointListed: true }).root,
			'Payment notices'
		);

		expect(notices?.querySelector('.adm-banner__body')?.textContent).toContain(
			`Stripe’s dashboard lists an endpoint for this address under Webhooks in Workbench. Keep it: switch it on there if it is off, reveal its signing secret, put it in .env as ${envLine('STRIPE_WEBHOOK_SECRET')}, then recreate the app:`
		);
		expect(commands(notices)).toEqual([RECREATE_APP]);
	});

	it('offers the script only where Stripe lists no endpoint, where the account could not say', () => {
		const notices = block(
			screen({ ...STRIPE, notices: 'unset', endpointListed: null }).root,
			'Payment notices'
		);

		const ways = [
			...(notices?.querySelectorAll('.adm-banner__body p, .adm-banner__body pre') ?? [])
		].map((one) => one.textContent);
		expect(ways).toEqual([
			`If Stripe’s dashboard lists an endpoint for this address under Webhooks in Workbench, keep it. Reveal its signing secret, put it in .env as ${envLine('STRIPE_WEBHOOK_SECRET')}, and recreate the app:`,
			RECREATE_APP,
			'Only if none is listed, run this, put the line it prints in .env, and recreate the app:',
			setupWebhookCommand('stripe'),
			RECREATE_APP
		]);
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
		expect(notices?.querySelector('.adm-banner__body h3')?.textContent).toBe(
			'For whoever runs the server'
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

	it('says what an unset IPN secret costs crypto gifts, and sends the deployer to generate one', () => {
		const nowpayments = screen({ ...NOWPAYMENTS, notices: 'unset' }).root;
		const notices = block(nowpayments, 'Payment notices');
		expect(notices?.querySelector('.adm-banner')?.textContent).toContain(
			'Donation forms leave NOWPayments out until it can tell this site about payments.'
		);
		expect(notices?.querySelector('.adm-banner__body')?.textContent).toContain(
			`Generate an IPN secret under Instant Payment Notifications in your NOWPayments dashboard and put it in .env as ${envLine('NOWPAYMENTS_IPN_SECRET')}. NOWPayments shows it once, and generating a new one replaces the old. Then recreate the app:`
		);
		expect(commands(notices)).toEqual([RECREATE_APP]);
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
	['paypal', 'PayPal'],
	['chariot', 'Chariot']
] as const)('says donation forms leave %s out where its notices are unset', (processor, label) => {
	const { root } = screen({
		...STRIPE,
		processor,
		label,
		rails: null,
		wallets: null,
		notices: 'unset'
	});

	expect(block(root, 'Payment notices')?.querySelector('.adm-banner')?.textContent).toContain(
		`Donation forms leave ${label} out until it can tell this site about payments.`
	);
});

// PayPal captures a one-time gift only when its notice arrives, and marking a fund gift received
// reaches this site only as a notice, so neither can say what Stripe's page says.
it.each([
	[
		'paypal',
		'One-time gifts aren’t being charged. Recurring gifts are, but they aren’t recorded as paid here.'
	],
	[
		'chariot',
		'Fund gifts stay pending here, even once you mark them received in Chariot’s dashboard.'
	]
] as const)('says what notices not arriving from %s costs', (processor, cost) => {
	const { root } = screen({ ...STRIPE, processor, wallets: null, notices: 'failing' });

	expect(block(root, 'Payment notices')?.querySelector('.adm-banner')?.textContent).toContain(cost);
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

	it('says it could not, with the processor’s sentence, where the press failed', async () => {
		const { root } = screen(ABSENT, {
			recurring: {
				label: 'Stripe',
				outcome: 'failed',
				detail: 'Stripe holds an archived product.'
			}
		});
		const recurring = block(root, 'Recurring donations');

		await press(recurring, 'Set up recurring gifts');

		expect(recurring?.textContent).toContain(
			'This site couldn’t set up recurring gifts on your Stripe account, and nothing was changed.'
		);
		expect(recurring?.textContent).toContain('Stripe holds an archived product.');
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

	it('states the charity rate as .env sets it', () => {
		const approved = screen(PAYPAL).root;
		expect(lines(approved, 'Charity rate')).toEqual([['Approved by PayPal', '']]);

		const standard = screen({ ...PAYPAL, charityRate: false }).root;
		expect(lines(standard, 'Charity rate')).toEqual([['Standard rate', '']]);
		expect(block(standard, 'Charity rate')?.textContent).toContain('PAYPAL_CHARITY_RATE_APPROVED');
	});

	it('draws no charity rate on a processor that has none', () => {
		expect(block(screen(STRIPE).root, 'Charity rate')).toBeUndefined();
	});
});
