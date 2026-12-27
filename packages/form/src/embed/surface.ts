// one payment surface over however many processors a served config names.
//
// the seam the rest of this package is written against is a single `PaymentSurface` — ./stripe.ts
// declares it, ../element.ts holds exactly one, and `deploymentPorts` on the deployment's own
// donation page holds exactly one. a deployment taking gifts through several processors does not
// move any of that: this module is where the adapters become one surface, and everything above it
// keeps taking one.
//
// what it owns is therefore five decisions and no more. **when the surface is told of a quote** —
// on the press and again once it lands, which `quoteThrough` below is the one copy of. **which
// adapters exist at all**, off the rails the config offers rather than off the processors it names —
// `STRIPE_RAILS`, `PAYPAL_RAILS`, `CHARIOT_RAILS` and `PLEDGE_RAILS` in ./rails.ts each name an
// adapter, so a config offering one of those rails is a config needing that rail's adapter (an IRA
// (QCD) row for `ira_qcd`, and none for `stock`, which the box does not list), and an adapter whose
// own processor the config does not name reports that for itself. a coin and stock are picked on the
// first step and have no option here. **which adapter a reading belongs to** — a confirmation by the
// rail its order was minted on, a rail report by the box the donor pressed in, a re-read by whichever
// processor can answer for the token. **which option in the box is open**, because the provider's
// rails and the rows the other adapters draw (./rows.ts) are one list to a donor and no adapter sees
// the others' options. and **stopping all of them**, which is the one thing a caller holding a
// single surface could not do for itself.
//
// what it deliberately does not own is any donor-facing sentence. each adapter writes its own,
// naming its own processor where that is the honest noun, and the only thing decided here is
// *whether* one is said at all: a form whose card box works and whose PayPal button did not is a
// form that works, and a donor told otherwise would be reading a refusal over a box they can pay
// with.
//
// it is what ./runtime.ts composes rather than either adapter.

import type { Failure } from '../checkout.machine';
import type { CheckoutPorts, ConfirmOutcome, FundReports, PaymentReading } from '../ports';
import type { ApprovalState, FormConfig, PaymentMethod, WalletMethod } from '../v1';
import { frequenciesOn, type RuledOut, withoutRuledOut } from '../value';
import { createPaymentSurface as createChariotSurface, type ChariotSeam } from './chariot';
import { createPaymentSurface as createPaypalSurface, type PaypalSeam } from './paypal';
import { createPaymentSurface as createPledgeSurface } from './pledge';
import { isChariotRail, isPaypalRail, isStripeRail } from './rails';
import type { Row, RowList } from './rows';
import {
	createPaymentSurface as createStripeSurface,
	type PaymentSeam,
	type PaymentSurface,
	type WalletHooks
} from './stripe';

/**
 * the seams the adapters take, one entry each, and only a spec passes them. the embedded element
 * reaches each seam through `holdUntilTouch` alone, which adds `touched` to every entry below.
 *
 * carried through rather than answered here: what a spec stands in for is each processor's own SDK,
 * and this module is between them rather than in front of them.
 */
export type PaymentSeams = {
	readonly stripe?: PaymentSeam;
	readonly paypal?: PaypalSeam;
	readonly chariot?: ChariotSeam;
};

/**
 * one processor's adapter, plus the two questions composing it asks.
 *
 * `owns` is read off ./rails.ts rather than off the surface, because the rail vocabulary is what
 * the two lists there partition and an adapter has no opinion about a rail it never draws.
 */
type Part = {
	readonly owns: (rail: PaymentMethod) => boolean;
	readonly surface: PaymentSurface;
	/** the node this processor draws into, which `open` below placed in the box. */
	readonly node: HTMLElement;
	/** the rows this processor draws outside the provider's frame, where it draws any. */
	readonly rows?: RowList;
	/** whether this page load is a return from this processor's own window. */
	claimsReturn(): Promise<boolean>;
};

/**
 * the composed surface, plus the one reading only a fund's button is drawn from and the one count
 * the card draws its payment header from.
 *
 * `offerFund` is `fundIsOffered` in ../checkout.machine.ts, told on every reading; a form offering no
 * fund has nothing to tell it to.
 *
 * `rows` hands `listener` how many options the box lists — now, and again whenever that changes —
 * which is what decides whether there is a choice to put a header over. the provider's rails are
 * counted off the config, because the provider reports nothing about which of them it drew: a
 * wallet the device cannot pay with is counted and is not on screen. the rows drawn here are
 * counted as drawn, so a PayPal rail this donor is not eligible for and a fund not offered on this
 * cadence are not. one listener; a second call replaces the first.
 */
export type ComposedPaymentSurface = PaymentSurface & {
	/**
	 * the donor's first touch of the form, which starts every processor's script. told any number of
	 * times; the first does the work. a press that needs a processor (`quoting`, `confirm`, `resume`)
	 * is a touch too, so nothing that reaches a provider waits on an event that is never sent.
	 */
	touch(): void;
	offerFund(offered: boolean): void;
	/** `venmoIsOffered` in ../checkout.machine.ts, told on every reading, as `offerFund` is. */
	offerVenmo(offered: boolean): void;
	/** `pledgeIsOffered(…, 'ira_qcd')` in ../checkout.machine.ts, told on every reading, as `offerFund` is. */
	offerIra(offered: boolean): void;
	rows(listener: (count: number) => void): void;
	/**
	 * `listener` called once every processor that takes a repeating gift has said it never came up,
	 * or that it cannot start one here, while one taking a one-time gift is still up — now, where
	 * that has already happened, or when it does — handed the rails that take a gift made once and
	 * whose processor is still up, in the form's order. one listener; a second call replaces the first.
	 * `createPaymentSurface` below says why this is not `onUnavailable`.
	 */
	repeatingUnavailable(listener: (up: readonly PaymentMethod[]) => void): void;
	/**
	 * what the review step states and on which rail, on a surface built with `picksOnFirstStep`: the
	 * box stands the picked rail's processor alone and each adapter narrows to it. told on every
	 * reading; nothing elsewhere.
	 */
	show(reading: PaymentReading | null): void;
	/**
	 * `listener` handed the wallets this device can pay with, now where they are known and on every
	 * report, on a surface built with `picksOnFirstStep`. one listener; a second call replaces the
	 * first.
	 */
	wallets(listener: (wallets: readonly WalletMethod[]) => void): void;
	/**
	 * `listener` handed the gifts a processor says this donor cannot make, as each answer lands. told
	 * ahead of `repeatingUnavailable` and `onUnavailable` where the same answer leads to either. one
	 * listener; a second call replaces the first.
	 */
	ruledOut(listener: (ruledOut: RuledOut) => void): void;
	/**
	 * `listener` called on a press of a wallet's own button, answering whether the flow took it,
	 * which is whether the wallet's sheet opens (./wallet-button.ts). one listener.
	 */
	walletPressed(listener: () => boolean): void;
};

/**
 * the quote port, wrapped so the payment surface hears of the quote at both ends of its flight.
 *
 * ./runtime.ts builds its quote port through this. nothing is decided here: the total
 * is the server's and the payer is the one the request was made for, and both are handed on
 * exactly as they came back. the surface is told before the quote is returned to the flow, so the
 * figures on the card and the provider's fields beside them are never a frame apart.
 */
export function quoteThrough(
	surface: PaymentSurface,
	post: CheckoutPorts['quote']
): CheckoutPorts['quote'] {
	return async (request) => {
		// told before anything is awaited: this runs inside the donor's press, and a provider
		// opening a window on it has only this task's transient activation to open it with.
		const minting = post(request);
		try {
			surface.quoting(request, minting);
		} catch {
			// opening a window never decides the quote's outcome. a surface that opened nothing is
			// refused at its confirmation, which says so in the host page's console.
		}
		const minted = await minting;
		surface.quoted(request, minted);
		return minted;
	};
}

/**
 * the geometry a node in this document has to be pinned to, because a host page's own stylesheet
 * reaches it.
 *
 * these nodes are light-DOM descendants of the node ../element.ts hands over, which is outside the
 * shadow root's encapsulation for the reason `#openPaymentBox` there argues at length: a provider's
 * own surface has to be reachable by scripts this project does not ship. so a `div { margin: 2rem }`
 * in the host's stylesheet lands on them, and an inline declaration is what outranks it.
 *
 * zeroes and keywords rather than values from ../styles/tokens.css, because this is not a look: the
 * look is on the `payment` box one level up in the shadow tree, and each adapter dresses the inside
 * of its own node. two things it cannot answer and nothing can — a host declaration marked
 * `!important`, and anything inherited, which reaches these nodes through the slot from the shadow
 * tree and is therefore already the card's.
 */
const PINNED =
	'display:block;box-sizing:border-box;margin:0;padding:0;border:0;' +
	'inline-size:100%;min-inline-size:0;max-inline-size:none;' +
	'block-size:auto;min-block-size:0;max-block-size:none;' +
	'position:static;float:none;clear:none;overflow:visible';

/**
 * every processor this form can take a gift through, behind one surface.
 *
 * the adapters are built in the order they are read here, which is the order their nodes stand in the
 * box, whatever order the form lists its rails in: the inline fields, then the hosted window's buttons
 * under them, the fund and the IRA (QCD) option. a coin or stock is picked on the first step and has
 * no adapter here.
 */
export function createPaymentSurface(
	config: FormConfig,
	mount: HTMLElement,
	onRail: (rail: PaymentMethod | null) => void,
	onUnavailable: (failure: Failure) => void,
	fund: FundReports,
	seams?: PaymentSeams,
	/**
	 * the custodian box and benefits panel the card draws for an IRA (QCD) gift, which that option
	 * stands in. handed in rather than built here: the card owns what it says and where a refused
	 * press puts the caret. a surface handed none draws no IRA (QCD) option.
	 */
	ira?: HTMLElement,
	/**
	 * whether every processor's script waits for the donor's first touch (`touch` on the result).
	 * the embedded element holds them back so a page view costs no payment processor's script (the
	 * spam check's challenge is not held; it starts on the details step); the deployment's own
	 * donation page, which has no `touch` to call, leaves them starting at once.
	 */
	holdUntilTouch = false,
	/**
	 * whether the rail is the first step's pick (the embedded element's drawer): the box then stands
	 * the picked rail's processor alone (`show`), and Apple Pay and Google Pay are the processor's own
	 * button rather than options in its fields (`WalletHooks` in ./stripe.ts). the deployment's own
	 * donation page, whose box is the picker, leaves it off.
	 */
	picksOnFirstStep = false,
	/**
	 * whether the donor approved the gift a token names, asked when PayPal's window closed without
	 * saying so (`createApprovalRead` in ./api.ts). a surface handed none refuses the ask, which is
	 * read as an answer nobody has.
	 */
	readApproval: (paymentToken: string) => Promise<ApprovalState> = () =>
		Promise.reject(new Error('this surface was handed no approval read'))
): ComposedPaymentSurface {
	const doc = mount.ownerDocument;
	const parts: Part[] = [];
	// every adapter is built up front, so the methods the box lists come off the config at once, and
	// none starts its script or its deadline until `touched` resolves.
	let touch: () => void = () => {};
	const touched = holdUntilTouch
		? new Promise<void>((resolve) => {
				touch = resolve;
			})
		: undefined;
	const gate = touched === undefined ? {} : { touched };

	/**
	 * the first processor to say its surface never came up, held until there is nothing left to give
	 * on.
	 *
	 * a form whose card box works and whose PayPal button did not is a form a donor can give on, so
	 * the report is withheld until every processor has either said so or takes no gift the form
	 * offers. the first sentence is the one said, and once: the flow answers it by leaving the box for
	 * good.
	 *
	 * short of that, the processors still up may all be ones that take a one-time gift only, which on
	 * a form offering a repeating one is a gift the donor can make once and not again. that is said
	 * once too, to `repeatingUnavailable`, and is not a form with no way to pay: the flow offers the
	 * donor the one-time gift instead. it is a fact about the processors rather than the cadence,
	 * because a processor that never came up does not come up later, and the flow is what knows
	 * which cadence the donor is on. a processor that is up and cannot start a repeating gift here
	 * counts the same way — PayPal, where it will not start a subscription for this buyer — and it
	 * says so through a reporter of its own, because nothing about it is down. its sentence is held
	 * beside the others' and said only on a form that offers no one-time gift to make instead.
	 *
	 * a processor is counted by the place it is built in, because its reporter is handed over before
	 * its part exists — and PayPal's adapter can report inside its own constructor, so nothing is
	 * read off the list until every processor is on it.
	 */
	let unsaid: Failure | null = null;
	let noRepeat: Failure | null = null;
	let said = false;
	let building = true;
	const down = new Set<number>();
	const up = (at: number): boolean => !down.has(at);
	/** the config less every gift a processor has ruled out for this donor. */
	let left = config;
	let ruledOutListener: ((ruledOut: RuledOut) => void) | null = null;
	const ruleOut = (gifts: RuledOut): void => {
		left = withoutRuledOut(left, gifts);
		ruledOutListener?.(gifts);
	};
	/** whether a rail of `part`'s takes a gift made once, or one that repeats, as far as `offer` says. */
	const gives = (part: Part, once: boolean, offer: FormConfig = left): boolean =>
		offer.paymentMethods.some(
			(rail) =>
				part.owns(rail) &&
				frequenciesOn(offer, rail).some((frequency) => (frequency === 'one_time') === once)
		);
	let repeatingDown = false;
	let repeatingListener: ((up: readonly PaymentMethod[]) => void) | null = null;
	const railsUp = (): readonly PaymentMethod[] =>
		config.paymentMethods.filter(
			(rail) =>
				frequenciesOn(left, rail).includes('one_time') &&
				parts.some((part, at) => up(at) && part.owns(rail))
		);
	const sayWhatIsLeft = (): void => {
		const failure = unsaid ?? noRepeat;
		if (building || said || failure === null) return;
		const takesAGift = (part: Part): boolean => gives(part, true) || gives(part, false);
		if (!parts.some((part, at) => up(at) && takesAGift(part))) {
			said = true;
			onUnavailable(failure);
			return;
		}
		if (repeatingDown || !parts.some((part) => gives(part, false, config))) return;
		if (parts.some((part, at) => up(at) && gives(part, false))) return;
		repeatingDown = true;
		repeatingListener?.(railsUp());
	};
	/** a reporter for the processor about to be built, which is the next place in `parts`. */
	const heldAt = (): ((failure: Failure) => void) => {
		const at = parts.length;
		return (failure) => {
			if (unsaid === null) unsaid = failure;
			down.add(at);
			relayout();
			sayWhatIsLeft();
		};
	};
	/** a processor that is up and has just ruled its repeating gifts out (`ruleOut`) saying so. */
	const unrepeatable = (failure: Failure): void => {
		noRepeat = failure;
		sayWhatIsLeft();
	};

	/**
	 * the rail a donor has picked and the processor whose box they picked it in.
	 *
	 * held because the two boxes report independently and one of them saying *nothing* is not the
	 * same as the donor un-picking: the inline picker reports a collapse whenever it is closed, and
	 * a donor who has just pressed the PayPal button beneath it would otherwise have that press
	 * silently taken back. a processor is only allowed to clear what it itself set.
	 */
	let chosen: { readonly part: Part; readonly rail: PaymentMethod } | null = null;
	const reported = (part: Part, rail: PaymentMethod | null): void => {
		if (rail === null && chosen !== null && chosen.part !== part) return;
		chosen = rail === null ? null : { part, rail };
		onRail(rail);
	};

	/** every row drawn outside the provider's frame, in the order the adapters are built. */
	const drawnRows = (): Row[] => parts.flatMap((part) => [...(part.rows?.current() ?? [])]);

	/** the provider's own rails closed, where this form has any. */
	let collapseInline: () => void = () => {};

	/**
	 * one open option across the whole box, which is a list the provider's frame is only part of.
	 *
	 * a row opened here closes the other rows and the provider's rails, and a rail chosen in those
	 * rails is un-picked with them rather than left to whatever the provider says about its own
	 * collapse: the fields that rail is confirmed through are no longer on screen. a rail pressed in
	 * another row stays chosen — that press was a choice, and opening a row is only looking. where the
	 * provider's fields are the picked rail's alone, they stay open (`collapse` on ./stripe.ts).
	 */
	const opened = (row: Row): void => {
		for (const other of drawnRows()) if (other !== row) other.collapse();
		collapseInline();
		if (chosen !== null && chosen.part === inlinePart) reported(inlinePart, null);
	};

	let listener: ((count: number) => void) | null = null;
	let counted: number | null = null;
	/** how many rails the provider's frame lists, off the config for the reason `rows` above gives. */
	const inlineRows = config.paymentMethods.filter(isStripeRail).length;

	/**
	 * every rail is a box of its own, stood the item gap under whatever the box lists above it. the
	 * rows inside one node space themselves (`:host(:not(:first-child))` in ../styles/rows.css), and
	 * the provider's frame spaces its own rails (`accordionItemSpacing` in ../styles/appearance.ts),
	 * so what is left is the step between two nodes — and a node listing nothing yet takes none, or
	 * the gap above it would stand in the list as a stripe of the card's ground. the provider's node
	 * counts as listing from the start, because its rails are counted off the config (`inlineRows`),
	 * until its processor is down (`down` above): a frame that never drew lists nothing.
	 *
	 * an inline declaration for the reason `PINNED` above is one, and a token rather than a literal
	 * because this one is a look: the step resolves on the node through the slot it is projected by.
	 */
	const space = (): void => {
		let above = false;
		for (const [at, part] of parts.entries()) {
			const listing = up(at) && (part.rows === undefined || part.rows.current().length > 0);
			part.node.style.setProperty('margin-block-start', above && listing ? 'var(--_sp5)' : '0px');
			above ||= listing;
		}
	};

	/**
	 * which parts are on screen. on a surface whose rail is the first step's pick the box is the
	 * review step's, and nothing in it is on screen until `show` narrows it to the rail it reads —
	 * so no row stands, and no rail is reported, for a box nobody is looking at. elsewhere the box is
	 * the picker and every part is on it.
	 */
	let showing: ((part: Part) => boolean) | null = picksOnFirstStep ? null : () => true;
	/** set by `stop`, after which no row stands and nothing is reported. */
	let stopped = false;

	/**
	 * the one row the box holds, where it holds exactly one, stood alone (`stand` in ./rows.ts): drawn
	 * as what it holds, with no head to open and no frame around it, since a chooser of one option is
	 * a choice that does not exist. counted on screen — the parts `showing` leaves standing, less any
	 * whose processor is down — and the provider's frame counts as listing whenever it is on screen,
	 * for the reason `space` above gives. every other row stands down.
	 */
	const stand = (): void => {
		// a surface let go of stands nothing up and reports nothing, whichever path reached here.
		if (stopped) return;
		const on = showing;
		const listed = on === null ? [] : parts.filter((part, at) => up(at) && on(part));
		const rows = listed.flatMap((part) => [...(part.rows?.current() ?? [])]);
		const framed = inlinePart !== null && listed.includes(inlinePart);
		const alone = !framed && rows.length === 1 ? rows[0] : undefined;
		for (const row of drawnRows()) row.stand(row === alone);
	};

	/**
	 * the box laid out again after a row was drawn or erased or a processor went down: the gaps at
	 * once, and which row stands a microtask later. a row stood alone opens, and a row whose opening is
	 * the choice reports its rail as it does — so it is never stood from inside the `draw` that is still
	 * handing the adapter its row, where a flow answering the report could reach an adapter that does
	 * not yet hold it. nothing paints between the two.
	 */
	let standing = false;
	const relayout = (): void => {
		space();
		if (standing) return;
		standing = true;
		queueMicrotask(() => {
			standing = false;
			if (!stopped) stand();
		});
	};

	/** the count told, after any row was drawn or taken away. */
	const recount = (): void => {
		relayout();
		const count = inlineRows + drawnRows().length;
		if (count === counted) return;
		counted = count;
		listener?.(count);
	};

	/**
	 * the node one adapter owns, placed and pinned here and dressed inside by the adapter itself, and
	 * spaced from the node above it by `space` above.
	 */
	const open = (): HTMLElement => {
		const node = doc.createElement('div');
		node.style.cssText = PINNED;
		mount.appendChild(node);
		return node;
	};

	// the wallet button's two reports, held for listeners the card hands over once its flow exists.
	let walletsListener: ((wallets: readonly WalletMethod[]) => void) | null = null;
	let walletsKnown: readonly WalletMethod[] | null = null;
	let pressListener: (() => boolean) | null = null;

	let inlinePart: Part | null = null;
	if (config.paymentMethods.some(isStripeRail)) {
		const node = open();
		// the wallet button's own node, under the fields' and standing in their place while a wallet is
		// picked (`show` on ./stripe.ts). handed over on a form that takes no wallet too, since it is
		// also what tells the adapter its fields are the picked rail's alone.
		const walletHooks: WalletHooks | undefined = picksOnFirstStep
			? {
					node: open(),
					onWallets: (wallets) => {
						walletsKnown = wallets;
						walletsListener?.(wallets);
					},
					onPress: () => pressListener?.() ?? false
				}
			: undefined;
		const inline = createStripeSurface(
			config,
			node,
			(rail) => {
				// a rail the donor opened in the provider's frame is the one open option in the box.
				if (rail !== null) for (const row of drawnRows()) row.collapse();
				reported(part, rail);
			},
			heldAt(),
			{ ...seams?.stripe, ...gate },
			walletHooks
		);
		collapseInline = () => inline.collapse();
		const part: Part = {
			owns: isStripeRail,
			surface: inline,
			node,
			// the inline fields recognise no return ahead of a read: the token a redirect comes back
			// with is the intent's own, and reading it is exactly what that adapter's `resume` does.
			// so it claims nothing, and it is the fallback below instead.
			claimsReturn: () => Promise.resolve(false)
		};
		parts.push(part);
		inlinePart = part;
	}

	let offerVenmo: (offered: boolean) => void = () => {};
	if (config.paymentMethods.some(isPaypalRail)) {
		const node = open();
		const paypal = createPaypalSurface(
			config,
			node,
			(rail) => reported(part, rail),
			heldAt(),
			ruleOut,
			unrepeatable,
			readApproval,
			{ ...seams?.paypal, ...gate }
		);
		const part: Part = {
			owns: isPaypalRail,
			surface: paypal,
			node,
			rows: paypal.rows,
			claimsReturn: () => paypal.claimsReturn()
		};
		parts.push(part);
		offerVenmo = (offered) => paypal.offerVenmo(offered);
	}

	// after the hosted window's buttons, so it stands under them. it reports no rail: its own button's
	// press is the rail chosen and the window opened in one go, and that press reaches the flow through
	// `fund`.
	let offerFund: (offered: boolean) => void = () => {};
	if (config.paymentMethods.some(isChariotRail)) {
		const node = open();
		const chariot = createChariotSurface(config, node, heldAt(), fund, {
			...seams?.chariot,
			...gate
		});
		parts.push({
			owns: isChariotRail,
			surface: chariot,
			node,
			rows: chariot.rows,
			// a grant id is nothing a browser can read back, and no window of the fund's returns here.
			claimsReturn: () => Promise.resolve(false)
		});
		offerFund = (offered) => chariot.offer(offered);
	}

	// after the fund, so it stands under it. no processor stands behind it: the donor's
	// custodian sends the gift. stock, the other pledge rail, gets no adapter — it has no row.
	let offerIra: (offered: boolean) => void = () => {};
	if (ira !== undefined && config.paymentMethods.includes('ira_qcd')) {
		const node = open();
		const pledge = createPledgeSurface(node, ira, (rail) => reported(part, rail));
		const part: Part = {
			owns: (rail) => rail === 'ira_qcd',
			surface: pledge,
			node,
			rows: pledge.rows,
			claimsReturn: () => Promise.resolve(false)
		};
		parts.push(part);
		offerIra = (offered) => pledge.offer(offered);
	}

	// watched only once every part is built, so a row drawn in the meantime is counted by the first
	// recount rather than by a watcher reading a list still being assembled.
	for (const part of parts) part.rows?.watch({ changed: recount, opened });
	recount();
	building = false;
	sayWhatIsLeft();

	/** whichever processor last took a confirmation, which is whose order a re-read is about. */
	let confirmed: Part | null = null;

	const confirm: CheckoutPorts['confirm'] = async (input): Promise<ConfirmOutcome> => {
		touch();
		const part = parts.find((candidate) => candidate.owns(input.method));
		// an adapter is built for every rail the box offers, which is every rail the config offers but
		// `crypto` and `stock`: those are picked on the first step and never confirmed, since a coin
		// gift's quote is its address and a stock gift's is its pledge. so a rail with no adapter is a
		// rail no button ever drew.
		// answered as an answer nobody has rather than as a refusal, which is the direction that costs
		// a re-read rather than a Retry against an order that may exist.
		if (part === undefined) return { kind: 'indeterminate' };
		confirmed = part;
		return part.surface.confirm(input);
	};

	/**
	 * what became of an order this page did not watch, read through the processor that minted it.
	 *
	 * three readings in falling order of how sure each is. the processor that took the confirmation
	 * settles it outright, where this page load made one. then a processor that says this page load
	 * is a return from its own window, which PayPal's session answers without reading the token at
	 * all. only then the first processor, which on a two-processor form is the one holding a real
	 * read of its own intent — handed a token that is not its own it answers that nobody knows,
	 * which is the direction that costs a re-read rather than a second charge.
	 */
	const resume: CheckoutPorts['resume'] = async (input): Promise<ConfirmOutcome> => {
		touch();
		if (confirmed !== null) return confirmed.surface.resume(input);
		for (const part of parts) {
			if (await part.claimsReturn()) return part.surface.resume(input);
		}
		const first = parts[0];
		return first === undefined ? { kind: 'indeterminate' } : first.surface.resume(input);
	};

	return {
		confirm,
		resume,
		touch: () => touch(),
		offerFund: (offered) => offerFund(offered),
		offerVenmo: (offered) => offerVenmo(offered),
		offerIra: (offered) => offerIra(offered),
		rows(next) {
			listener = next;
			if (counted !== null) next(counted);
		},
		repeatingUnavailable(next) {
			repeatingListener = next;
			if (repeatingDown) next(railsUp());
		},
		show(reading) {
			if (!picksOnFirstStep || reading === null) return;
			const on = (part: Part): boolean => part.owns(reading.method);
			showing = on;
			for (const part of parts) {
				part.node.style.setProperty('display', on(part) ? 'block' : 'none');
				part.surface.show?.(reading);
			}
			stand();
		},
		wallets(next) {
			walletsListener = next;
			if (walletsKnown !== null) next(walletsKnown);
		},
		ruledOut(next) {
			ruledOutListener = next;
		},
		walletPressed(next) {
			pressListener = next;
		},
		quoting(request, minted) {
			touch();
			for (const part of parts) part.surface.quoting(request, minted);
		},
		quoted(request, quote) {
			for (const part of parts) part.surface.quoted(request, quote);
		},
		cadence(frequency) {
			for (const part of parts) part.surface.cadence(frequency);
		},
		stop() {
			// each adapter's own `stop` is safe in whatever order it is reached in and safe twice, so
			// nothing here is arranged on their behalf and a second call costs nothing.
			stopped = true;
			for (const part of parts) part.surface.stop();
		}
	};
}
