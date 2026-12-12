// the wallet's own button on the review step: the processor's Express Checkout Element, drawn for the
// Apple Pay or Google Pay the first step picked, and pressed in place of Donate.
//
// a wallet's sheet is opened by the processor's button and nothing else, so the press that opens it
// is the one that mints the quote (`onPress`, which the card turns into its own press), and the
// sheet states the review step's lines, resolved inside the click as the processor requires
// (within one second, per https://docs.stripe.com/js/elements_object/express_checkout_element_click_event).
// what the sheet authorizes is held until the quote is in: a server total other than the
// one the sheet stated is refused in the sheet (`paymentFailed`) with nothing confirmed, and the flow
// redraws the corrected total on its correction screen, whose own press on this button confirms the
// quote it already holds. so a donor never pays a total they were not shown.
//
// structural types rather than the SDK's, for the reason ./stripe.ts gives: a spec drives this from a
// plain object. the real objects satisfy them.

import type { ConfirmOutcome, PaymentReading } from '../ports';
import type { Quote, WalletMethod } from '../v1';
import {
	donorsOwn,
	outcomeOfConfirmation,
	type ConfirmResult,
	type StripeErrorLike
} from './outcome';

/** as much of the click event as this reads (`StripeExpressCheckoutElementClickEvent`). */
export type ExpressCheckoutClickLike = {
	readonly expressPaymentType?: string;
	resolve(details?: { readonly lineItems?: readonly { name: string; amount: number }[] }): void;
	reject(): void;
};

/** as much of the confirm event as this reads (`StripeExpressCheckoutElementConfirmEvent`). */
export type ExpressCheckoutConfirmLike = {
	readonly expressPaymentType?: string;
	paymentFailed(payload?: { readonly reason?: 'fail'; readonly message?: string }): void;
};

/** as much of the ready event as this reads (`StripeExpressCheckoutElementReadyEvent`). */
export type ExpressCheckoutReadyLike = {
	readonly availablePaymentMethods?:
		| { readonly applePay?: boolean; readonly googlePay?: boolean }
		| undefined;
};

export type ExpressCheckoutElementLike = {
	mount(node: HTMLElement): void;
	update(options: Record<string, unknown>): void;
	on(event: 'ready', handler: (event: ExpressCheckoutReadyLike) => void): void;
	on(event: 'click', handler: (event: ExpressCheckoutClickLike) => void): void;
	on(event: 'confirm', handler: (event: ExpressCheckoutConfirmLike) => void): void;
	on(event: 'cancel', handler: () => void): void;
	destroy(): void;
};

export type WalletElementsLike = {
	create(type: 'expressCheckout', options: Record<string, unknown>): ExpressCheckoutElementLike;
	update(options: Record<string, unknown>): Promise<void>;
	submit(): Promise<{ error?: StripeErrorLike | null }>;
};

export type WalletStripeLike = {
	elements(options: Record<string, unknown>): WalletElementsLike;
	confirmPayment(options: Record<string, unknown>): Promise<ConfirmResult>;
};

/**
 * what the button states and for which wallet: the review step's receipt, or the correction screen's
 * with the quote its press confirms rather than mints (`quote`).
 */
export type WalletSheet = PaymentReading & { readonly method: WalletMethod };

export type WalletButtonOptions = {
	/** the wallets the deployment offers. */
	readonly offered: readonly WalletMethod[];
	readonly mode: 'payment' | 'subscription';
	/** the `FormCurrency.code` the button opens in, before a sheet is shown. */
	readonly currency: string;
	readonly amountMinor: number;
	readonly appearance: unknown;
	/** the registry's large button's height in px, inside the processor's 40 to 55; its own where absent. */
	readonly buttonHeight?: number;
	readonly returnTo: string;
	/** the wallets this device can pay with, among the offered, each time the processor says. */
	readonly onWallets: (wallets: readonly WalletMethod[]) => void;
	/** the donor's press, made the card's own; `false` where the flow did not take it. */
	readonly onPress: () => boolean;
};

export type WalletButton = {
	/** the sheet the next press states, or nothing while no wallet is picked. */
	show(sheet: WalletSheet | null): void;
	cadence(mode: 'payment' | 'subscription'): void;
	/** the quote the last press minted (`quoting` on ./stripe.ts's surface). */
	quoting(minted: Promise<Quote>): void;
	/** the flow confirming `paymentToken`, once the sheet the press opened is authorized. */
	confirm(paymentToken: string): Promise<ConfirmOutcome>;
	stop(): void;
};

/** each wallet's key on the processor's options and events. */
const KEYS: Readonly<Record<WalletMethod, 'applePay' | 'googlePay'>> = {
	apple_pay: 'applePay',
	google_pay: 'googlePay'
};

/**
 * one press, from the click to the sheet's answer.
 *
 * `quote` settles with the quote the press is measured against: the one it minted, or the one the
 * correction screen confirms. `answer` settles once the donor authorized the sheet and it stated that
 * quote's total, or closed it, or it was refused.
 */
type Press = {
	readonly totalMinor: number;
	/** the group of the wallet's button that was pressed, which confirms the payment. */
	readonly elements: WalletElementsLike;
	readonly quote: Promise<Quote>;
	readonly settleQuote: (quote: Promise<Quote>) => void;
	readonly answer: Promise<Answer>;
	readonly settle: (answer: Answer) => void;
};

type Answer =
	| { readonly kind: 'authorized'; readonly event: ExpressCheckoutConfirmLike }
	| { readonly kind: 'closed' }
	| { readonly kind: 'refused' };

function press(totalMinor: number, elements: WalletElementsLike): Press {
	let settleQuote: (quote: Promise<Quote>) => void = () => {};
	const quote = new Promise<Quote>((resolve, reject) => {
		settleQuote = (minted) => void minted.then(resolve, reject);
	});
	// a press whose sheet was closed before its quote landed never reads it.
	quote.catch(() => {});
	let settle: (answer: Answer) => void = () => {};
	let settled = false;
	const answer = new Promise<Answer>((resolve) => {
		settle = (value) => {
			if (settled) return;
			settled = true;
			resolve(value);
		};
	});
	return { totalMinor, elements, quote, settleQuote, answer, settle };
}

/** what a donor is told when the button's press cannot be confirmed. */
const UNPRESSED = 'This gift could not be sent for payment, and nothing was charged. Try again.';

export function createWalletButton(
	stripe: WalletStripeLike,
	node: HTMLElement,
	options: WalletButtonOptions
): WalletButton {
	let sheet: WalletSheet | null = null;
	let pressing: Press | null = null;
	/** the wallets a button has reported this device can pay with. */
	const payable = new Set<WalletMethod>();

	// one button per offered wallet, each drawing that wallet alone: `paymentMethods` is fixed at
	// create() (`StripeExpressCheckoutElementUpdateOptions` in @stripe/stripe-js 9.12.1 has no such
	// key), so a single button offering both would stack them on a device that has both, the one not
	// picked refusing its press. each is its own group, the processor taking one Express Checkout
	// Element per group, and only the picked wallet's is shown (`show`).
	const buttons = options.offered.map((method) => {
		const elements = stripe.elements({
			mode: options.mode,
			amount: options.amountMinor,
			currency: options.currency.toLowerCase(),
			// a wallet settles as a card on the intent (`RAILS` in ./rails.ts).
			paymentMethodTypes: ['card'],
			appearance: options.appearance
		});
		const element = elements.create('expressCheckout', {
			// `donate` is a button type both wallets publish (`ApplePayButtonType` and
			// `GooglePayButtonType` in @stripe/stripe-js 9.12.1, dist/stripe-js/elements/express-checkout.d.ts).
			buttonType: { applePay: 'donate', googlePay: 'donate' },
			...(options.buttonHeight === undefined ? {} : { buttonHeight: options.buttonHeight }),
			paymentMethods: {
				applePay: method === 'apple_pay' ? 'auto' : 'never',
				googlePay: method === 'google_pay' ? 'auto' : 'never',
				link: 'never',
				paypal: 'never',
				amazonPay: 'never',
				klarna: 'never'
			},
			// one button and no overflow menu. no `maxRows`: Stripe refuses it beside
			// `overflow: 'never'` (https://docs.stripe.com/js, the Express Checkout Element's `layout`).
			layout: { maxColumns: 1, overflow: 'never' }
		});
		const mount = node.ownerDocument.createElement('div');
		mount.style.setProperty('display', 'none');
		node.append(mount);

		element.on('ready', (event) => {
			if (event.availablePaymentMethods?.[KEYS[method]] === true) payable.add(method);
			else payable.delete(method);
			options.onWallets(options.offered.filter((offered) => payable.has(offered)));
		});

		element.on('click', (event) => {
			const shown = sheet;
			// the event names the wallet as the rail does (`ExpressPaymentType`), not by its options key.
			if (shown === null || event.expressPaymentType !== shown.method) {
				event.reject();
				return;
			}
			const next = press(shown.totalMinor, elements);
			pressing?.settle({ kind: 'refused' });
			pressing = next;
			if (shown.quote !== null) next.settleQuote(Promise.resolve(shown.quote));
			if (!options.onPress()) {
				pressing = null;
				event.reject();
				return;
			}
			event.resolve({
				lineItems: shown.lines.map((line) => ({ name: line.name, amount: line.amountMinor }))
			});
		});

		element.on('confirm', (event) => {
			const current = pressing;
			if (current === null) {
				event.paymentFailed({ reason: 'fail' });
				return;
			}
			void elements
				.submit()
				.then(async (submitted) => {
					if (submitted.error) throw submitted.error;
					const quote = await current.quote;
					if (quote.totalMinor !== current.totalMinor)
						throw new Error('the server moved the total');
					current.settle({ kind: 'authorized', event });
				})
				.catch(() => {
					event.paymentFailed({ reason: 'fail' });
					current.settle({ kind: 'refused' });
				});
		});

		element.on('cancel', () => pressing?.settle({ kind: 'closed' }));
		element.mount(mount);
		return { method, elements, element, mount };
	});

	return {
		show(next) {
			sheet = next;
			for (const button of buttons) {
				button.mount.style.setProperty(
					'display',
					button.method === next?.method ? 'block' : 'none'
				);
			}
			const picked = buttons.find((button) => button.method === next?.method);
			if (next === null || picked === undefined) return;
			void picked.elements
				.update({ amount: next.totalMinor, currency: next.currency.toLowerCase() })
				.catch(() => {});
		},
		cadence(mode) {
			for (const { elements } of buttons) void elements.update({ mode }).catch(() => {});
		},
		quoting(minted) {
			// the flow answers a quote that failed; this button only refuses its sheet on it.
			minted.catch(() => {});
			pressing?.settleQuote(minted);
		},
		async confirm(paymentToken) {
			const current = pressing;
			if (current === null) return { kind: 'declined', message: UNPRESSED };
			const answer = await current.answer;
			if (pressing === current) pressing = null;
			if (answer.kind === 'closed') return { kind: 'unfinished' };
			if (answer.kind === 'refused') return { kind: 'declined', message: UNPRESSED };
			const result = await stripe.confirmPayment({
				elements: current.elements,
				clientSecret: paymentToken,
				confirmParams: { return_url: options.returnTo },
				redirect: 'if_required'
			});
			if (result.error && !donorsOwn(result.error)) answer.event.paymentFailed({ reason: 'fail' });
			return outcomeOfConfirmation(result);
		},
		stop() {
			pressing?.settle({ kind: 'closed' });
			pressing = null;
			for (const { element } of buttons) {
				try {
					element.destroy();
				} catch {
					// `destroy()` can throw on an element the processor already tore down, and nothing
					// is left to recover.
				}
			}
		}
	};
}
