import { describe, expect, it } from 'vitest';
import type { Quote } from '../v1';
import type { ConfirmResult } from './outcome';
import {
	createWalletButton,
	type ExpressCheckoutClickLike,
	type ExpressCheckoutConfirmLike,
	type ExpressCheckoutElementLike,
	type ExpressCheckoutReadyLike,
	type WalletButtonOptions,
	type WalletSheet,
	type WalletStripeLike
} from './wallet-button';

// the dom pool, and a provider that is a plain object: what is asserted is what this button asks
// the SDK for and when it lets a sheet through, and neither needs a network or a wallet.

const SHEET: WalletSheet = {
	method: 'apple_pay',
	currency: 'USD',
	lines: [
		{ name: 'Donation', amountMinor: 2500 },
		{ name: 'Processing fee', amountMinor: 106 }
	],
	totalMinor: 2606,
	quote: null
};

/** a tick, so each awaited step in the button runs before the next assertion. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function kit(
	confirm: () => Promise<ConfirmResult> = async () => ({
		paymentIntent: { status: 'succeeded' }
	})
) {
	const created: Record<string, unknown>[] = [];
	const groups: Record<string, unknown>[] = [];
	const groupUpdates: Record<string, unknown>[] = [];
	const updates: Record<string, unknown>[] = [];
	const confirmations: Record<string, unknown>[] = [];
	/** every confirmation made on a setup intent. */
	const setups: Record<string, unknown>[] = [];
	/** each element's own handlers, in the order the elements were created. */
	const handlers: Record<string, (event: never) => void>[] = [];
	/** the node each element was mounted in, in the same order. */
	const mounted: HTMLElement[] = [];
	const element = (): ExpressCheckoutElementLike => {
		const own: Record<string, (event: never) => void> = {};
		handlers.push(own);
		return {
			mount: (node: HTMLElement) => void mounted.push(node),
			update: (options: Record<string, unknown>) => void updates.push(options),
			on: (event: string, handler: (payload: never) => void) => {
				own[event] = handler;
			},
			destroy: () => {}
		} as ExpressCheckoutElementLike;
	};
	const stripe: WalletStripeLike = {
		elements: (options) => {
			groups.push(options);
			return {
				create: (_type, options) => {
					created.push(options);
					return element();
				},
				update: async (options) => void groupUpdates.push(options),
				submit: async () => ({})
			};
		},
		confirmPayment: async (options) => {
			confirmations.push(options);
			return confirm();
		},
		confirmSetup: async (options) => {
			setups.push(options);
			return { setupIntent: { status: 'succeeded' } };
		}
	};
	/** `event` from the element created `at`th, the first where unsaid. */
	const fire = <T>(event: string, payload: T, at = 0) => {
		const handler = handlers[at]?.[event] as ((payload: T) => void) | undefined;
		if (handler === undefined) throw new Error(`element ${at} has no ${event} handler`);
		handler(payload);
	};
	return { stripe, created, groups, groupUpdates, updates, confirmations, setups, mounted, fire };
}

function options(over: Partial<WalletButtonOptions> = {}): WalletButtonOptions {
	return {
		offered: ['apple_pay'],
		mode: 'payment',
		currency: 'USD',
		amountMinor: 500,
		appearance: {},
		buttonHeight: 52,
		returnTo: 'https://org.example/give',
		onWallets: () => {},
		onPress: () => true,
		...over
	};
}

/** a click event that records what the button answered it with. */
function click(type = 'apple_pay') {
	const answered: { resolved?: unknown; rejected?: true } = {};
	const event: ExpressCheckoutClickLike = {
		expressPaymentType: type,
		resolve: (details) => {
			answered.resolved = details;
		},
		reject: () => {
			answered.rejected = true;
		}
	};
	return { event, answered };
}

/** a confirm event, the donor authorizing in the sheet, recording whether it was refused. */
function authorized() {
	const failed: unknown[] = [];
	const event: ExpressCheckoutConfirmLike = {
		expressPaymentType: 'apple_pay',
		paymentFailed: (payload) => void failed.push(payload ?? {})
	};
	return { event, failed };
}

describe('the wallet button', () => {
	it('is the processor’s donate button at the registry’s large height, for the offered wallets alone', () => {
		const k = kit();
		createWalletButton(k.stripe, document.createElement('div'), options());

		expect(k.groups[0]).toMatchObject({ mode: 'payment', amount: 500, currency: 'usd' });
		expect(k.created[0]).toMatchObject({
			buttonType: { applePay: 'donate', googlePay: 'donate' },
			buttonHeight: 52,
			paymentMethods: {
				applePay: 'auto',
				googlePay: 'never',
				link: 'never',
				paypal: 'never',
				amazonPay: 'never',
				klarna: 'never'
			}
		});
	});

	// one button and no overflow menu, in a layout Stripe accepts: `overflow: 'never'` cannot be
	// combined with a `maxRows` above 0 (https://docs.stripe.com/js, the Express Checkout Element's
	// `layout`), and Stripe.js takes the pair at create() without saying so.
	it('lays out one column with no overflow menu and no row limit', () => {
		const k = kit();
		createWalletButton(k.stripe, document.createElement('div'), options());

		expect(k.created[0]?.layout).toEqual({ maxColumns: 1, overflow: 'never' });
	});

	it('reports the wallets this device can pay with, among the ones offered', () => {
		const k = kit();
		const reported: unknown[] = [];
		createWalletButton(
			k.stripe,
			document.createElement('div'),
			options({
				offered: ['apple_pay', 'google_pay'],
				onWallets: (wallets) => reported.push(wallets)
			})
		);

		// each wallet's own button says whether this device can pay with it.
		const apple: ExpressCheckoutReadyLike = { availablePaymentMethods: { applePay: false } };
		const google: ExpressCheckoutReadyLike = { availablePaymentMethods: { googlePay: true } };
		k.fire('ready', apple, 0);
		k.fire('ready', google, 1);
		k.fire('ready', { availablePaymentMethods: undefined } satisfies ExpressCheckoutReadyLike, 1);

		expect(reported).toEqual([[], ['google_pay'], []]);
	});

	// `paymentMethods` is fixed at create() (`StripeExpressCheckoutElementUpdateOptions` in
	// @stripe/stripe-js 9.12.1 has no such key), so each offered wallet has a button of its own that
	// draws that wallet alone, and the pick decides which one shows.
	it('draws each offered wallet in a button of its own that shows that wallet alone', () => {
		const k = kit();
		createWalletButton(
			k.stripe,
			document.createElement('div'),
			options({ offered: ['apple_pay', 'google_pay'] })
		);

		expect(k.groups).toHaveLength(2);
		expect(k.created.map((created) => created.paymentMethods)).toEqual([
			expect.objectContaining({ applePay: 'auto', googlePay: 'never' }),
			expect.objectContaining({ applePay: 'never', googlePay: 'auto' })
		]);
	});

	it('shows the picked wallet’s button and hides the other', () => {
		const k = kit();
		const node = document.createElement('div');
		const button = createWalletButton(
			k.stripe,
			node,
			options({ offered: ['apple_pay', 'google_pay'] })
		);
		const shown = () => k.mounted.map((mount) => mount.style.display);
		expect(k.mounted.every((mount) => mount.parentElement === node)).toBe(true);

		button.show(SHEET);
		expect(shown()).toEqual(['block', 'none']);
		button.show({ ...SHEET, method: 'google_pay' });
		expect(shown()).toEqual(['none', 'block']);
		button.show(null);
		expect(shown()).toEqual(['none', 'none']);
	});

	it('states the currency and total the review step states on the picked wallet’s button', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());

		button.show({ ...SHEET, currency: 'EUR' });
		await settle();

		expect(k.groupUpdates).toEqual([{ amount: 2606, currency: 'eur' }]);
		// one wallet per button, so there is no order to ask the processor for.
		expect(k.updates).toEqual([]);
	});

	it('mints the quote at the press and states the review step’s lines in the sheet', () => {
		const k = kit();
		let pressed = 0;
		const button = createWalletButton(
			k.stripe,
			document.createElement('div'),
			options({
				onPress: () => {
					pressed += 1;
					return true;
				}
			})
		);
		button.show(SHEET);

		const { event, answered } = click();
		k.fire('click', event);

		expect(pressed).toBe(1);
		expect(answered.resolved).toEqual({
			lineItems: [
				{ name: 'Donation', amount: 2500 },
				{ name: 'Processing fee', amount: 106 }
			]
		});
	});

	it('opens no sheet on a press the flow did not take', () => {
		const k = kit();
		const button = createWalletButton(
			k.stripe,
			document.createElement('div'),
			options({ onPress: () => false })
		);
		button.show(SHEET);

		const { event, answered } = click();
		k.fire('click', event);

		expect(answered).toEqual({ rejected: true });
	});

	// the donor never pays a total they were not shown: the sheet stated 26.06, the server's quote
	// says 26.50, and the authorization is refused in the sheet with nothing confirmed. the flow
	// redraws the review step's figures as the correction screen (`confirm` in
	// ../checkout.machine.ts), which is where the corrected total is shown before it is paid.
	it('refuses the sheet where the server corrected the total, and confirms nothing', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());
		button.show(SHEET);
		const pressed = click();
		k.fire('click', pressed.event);
		expect(pressed.answered.resolved).toBeDefined();
		const corrected: Quote = { paymentToken: 'pi_2_secret_x', feeMinor: 150, totalMinor: 2650 };
		button.quoting(Promise.resolve(corrected));

		const outcome = button.confirm('pi_2_secret_x');
		const { event, failed } = authorized();
		k.fire('confirm', event);
		await settle();

		expect(failed).toEqual([{ reason: 'fail' }]);
		expect(k.confirmations).toEqual([]);
		await expect(outcome).resolves.toMatchObject({ kind: 'declined' });
	});

	it('charges the quote the sheet stated once the donor authorizes it', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());
		button.show(SHEET);
		k.fire('click', click().event);
		button.quoting(
			Promise.resolve({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 })
		);

		const outcome = button.confirm('pi_1_secret_x');
		const { event, failed } = authorized();
		k.fire('confirm', event);

		await expect(outcome).resolves.toEqual({ kind: 'succeeded' });
		expect(failed).toEqual([]);
		expect(k.confirmations).toEqual([
			{
				elements: expect.anything(),
				clientSecret: 'pi_1_secret_x',
				confirmParams: { return_url: 'https://org.example/give' },
				redirect: 'if_required'
			}
		]);
	});

	it('refuses the sheet where the quote the press minted failed', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());
		button.show(SHEET);
		k.fire('click', click().event);
		button.quoting(Promise.reject(new Error('the quote was refused')));

		const { event, failed } = authorized();
		k.fire('confirm', event);
		await settle();

		expect(failed).toEqual([{ reason: 'fail' }]);
		expect(k.confirmations).toEqual([]);
	});

	// the correction screen's press mints nothing: the sheet states the server's total and confirms
	// the quote already in hand.
	it('confirms the corrected quote from a press on the correction screen', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());
		const quote: Quote = { paymentToken: 'pi_2_secret_x', feeMinor: 150, totalMinor: 2650 };
		button.show({
			...SHEET,
			lines: [
				{ name: 'Donation', amountMinor: 2500 },
				{ name: 'Processing fee', amountMinor: 150 }
			],
			totalMinor: 2650,
			quote
		});
		k.fire('click', click().event);

		const outcome = button.confirm('pi_2_secret_x');
		k.fire('confirm', authorized().event);

		await expect(outcome).resolves.toEqual({ kind: 'succeeded' });
		expect(k.confirmations).toHaveLength(1);
	});

	it('confirms a setup intent as one', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());
		button.show(SHEET);
		k.fire('click', click().event);
		button.quoting(
			Promise.resolve({ paymentToken: 'seti_1_secret_x', feeMinor: 106, totalMinor: 2606 })
		);

		const outcome = button.confirm('seti_1_secret_x');
		k.fire('confirm', authorized().event);

		await expect(outcome).resolves.toEqual({ kind: 'succeeded' });
		expect(k.setups).toEqual([
			{
				elements: expect.anything(),
				clientSecret: 'seti_1_secret_x',
				confirmParams: { return_url: 'https://org.example/give' },
				redirect: 'if_required'
			}
		]);
		expect(k.confirmations).toEqual([]);
	});

	it('answers an unfinished attempt where the donor closes the sheet', async () => {
		const k = kit();
		const button = createWalletButton(k.stripe, document.createElement('div'), options());
		button.show(SHEET);
		k.fire('click', click().event);
		button.quoting(
			Promise.resolve({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 })
		);

		const outcome = button.confirm('pi_1_secret_x');
		k.fire('cancel', undefined);

		await expect(outcome).resolves.toEqual({ kind: 'unfinished' });
		expect(k.confirmations).toEqual([]);
	});
});
