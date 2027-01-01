// the seam between the flow and whatever renders it: a snapshot in, a state projection and a
// set of prop getters out.
//
// what the seam buys, in order of when it pays off:
//
//   1. a layout may render two steps at once, or one, or fold the three into a scroll. that is a
//      second projection of the same states, not a second machine — same transitions, same
//      guards, only the projection differs. this function is where that difference is allowed to
//      live.
//   2. a framework adapter is then `normalize` plus types, rather than a second copy of the
//      flow. one payment integration, one machine, N thin adapters is the whole argument for
//      this directory existing.
//   3. `connect` is where the flat machine context becomes the value-carrying `State` union —
//      so the promise that an unreachable step cannot hold stale data is kept at the boundary
//      a renderer actually sees, not only inside ./value.ts.
//
// every choice the machine owns is resolved here, never re-derived by a layout. which
// frequencies exist, which amounts, which payment methods are offered — each is a predicate over
// `config`, and a layout that reaches into `context` to re-answer one of them is a second copy of
// that predicate on a page we cannot reach and cannot fix. that is why the step-mark getter is
// plural: a singular one would have forced every renderer to work out the list for itself.
//
// two things this file must never grow:
//
//   - a `disabled` prop on any control. double-submit is prevented by the machine's shape (see
//     the missing `SUBMIT` handler on `quoting` in ./checkout.machine.ts); a `disabled` here
//     would invite a consumer to believe the attribute is the guarantee, and any second entry
//     point — a keyboard Enter, the host page's own script, a re-render that dropped the prop
//     — walks straight past an attribute. ./connect.spec.ts asserts its absence across every
//     getter rather than trusting this paragraph.
//   - a DOM import. the getters are plain records until `normalize` is applied, which is what
//     keeps this module in the node pool. reaching for `document` here means the seam is in
//     the wrong place.

import type { SnapshotFrom } from 'xstate';
import type { AdjustedReconciliation } from './fee';
import { type CurrencyUnit, minorUnitDigits, parseMinor, shownDigits } from './money';
import {
	amountLimit,
	coinEstimate,
	contributionIsAsked,
	contributionMinor,
	contributionRates,
	pressesOnDetails,
	committedCurrency,
	moneyCurrency,
	pickedCurrency,
	pickedMethod,
	unitsOffered,
	missingAmount,
	NUMBERED_STEPS,
	oneTimeIsOfferedInstead,
	payerIsComplete,
	railTakesGift,
	shownTotalMinor,
	stepIsReachable,
	totalLimit,
	type checkoutMachine,
	type CheckoutEvent,
	type CoinRefusal,
	type ContributionRefusal,
	type EmployerRefusal,
	type Failure,
	type NumberedStep,
	type PaymentLimit,
	type TotalLimit
} from './checkout.machine';
import {
	custodianIsMissing,
	methodIsChargeable,
	missingPayerFields,
	MAX_TRIBUTE_EMAIL,
	MAX_TRIBUTE_NAME,
	NAME_PATTERN,
	OPENED_TRIBUTE,
	payerCoversFee,
	cadenceIsOpen,
	frequenciesOn,
	sharesOf,
	type AmountDecision,
	type FormValue,
	type PayerField
} from './value';
import {
	isUnitedStates,
	MAX_CITY,
	MAX_COUNTRY,
	MAX_POSTAL_CODE,
	MAX_STATE,
	MAX_STREET
} from './address';
import {
	type AmountBounds,
	asPriced,
	boundsIn,
	giftCurrency,
	maxContributionIn,
	openingCurrency
} from './currency';
import {
	FREQUENCIES,
	FREQUENCY_LABELS,
	MAX_CUSTODIAN,
	MAX_EMPLOYER,
	NO_PROGRAM_LABEL,
	TRIBUTE_KIND_LABELS,
	TRIBUTE_KINDS,
	type Deposit,
	type FormConfig,
	type FormCurrency,
	type Frequency,
	type PayableCoin,
	type Pledge,
	type PaymentMethod,
	type Quote,
	type TickerMatch,
	type TributeKind
} from './v1';
import type { PledgeRow } from './pledge';
import type { PaymentReading } from './ports';
import {
	continueLabel,
	methodRows,
	methodTrigger,
	type MethodRow,
	type MethodTrigger
} from './methods';
import {
	giftEntry,
	giftPill,
	HOW_MUCH,
	unavailableCadenceName,
	type GiftEntry,
	coinReview,
	currencyOf,
	unitKey,
	unitOfKey,
	SEARCH_WITH_STOCK,
	SEARCH_WITHOUT_STOCK,
	type CoinReview,
	type UnitPill
} from './unit';

export type CheckoutSnapshot = SnapshotFrom<typeof checkoutMachine>;

/**
 * the generic prop records a framework adapter turns into its own props.
 *
 * `onClick` is a key in a plain object here, not a React convention leaking in — `normalize`
 * is where a Svelte adapter renames it and a headless consumer ignores it. keeping the record
 * generic is the entire reason a framework never has to be named in this directory.
 */
export type GenericProps = Record<string, unknown>;

/**
 * the beat a busy flow is on, for the one surface that says it out loud.
 *
 * three, because the three say different things to a donor who is not looking at the card: an
 * intent is being minted, a card is being charged, or a page that remembers nothing is finding out
 * what already happened. `boot` rides with the minting, being a frame nobody observes.
 * `authorizing` is a fund's open window, which is its own indicator and has nothing said over it.
 */
export type WorkingPhase = 'quoting' | 'authorizing' | 'confirming' | 'resuming';

/**
 * the normalizer a consumer supplies, one function per shape of node the flow describes.
 *
 * four kinds, one per shape of control the flow needs, and the smallness is the rule: a kind
 * exists because a donor operates a different kind of thing, never because a widget needs
 * building. `group` is a native `<fieldset>` of radios — roving focus, arrow-key traversal and
 * form semantics come free; `field` is a native text input; `button` is a button; `select` is one
 * choice from a closed list in one control, and what draws it is the renderer's (./select.ts for
 * the element). a fifth kind would mean something was being re-implemented that one of these
 * already does.
 *
 * `select` and `group` are both closed choices and are separate because they are drawn
 * differently, not because the flow does: a `group` spends a row per option and says every option
 * out loud, and a `select` projects one value. the element draws the program as a dropdown
 * and the two kinds of dedication as radios.
 */
export type PropTypes<
	T extends { button: unknown; group: unknown; field: unknown; select: unknown } = {
		button: GenericProps;
		group: GenericProps;
		field: GenericProps;
		select: GenericProps;
	}
> = {
	button(props: GenericProps): T['button'];
	group(props: GenericProps): T['group'];
	field(props: GenericProps): T['field'];
	select(props: GenericProps): T['select'];
};

/**
 * the rail a gift was committed to, on the screens whose words name one.
 *
 * off the payer an intent was minted for rather than off the payment surface's last report: the
 * two agree until they do not, and these screens are read after the money has gone, where the
 * honest answer is the rail it actually went down. absent is a reading of its own and never a
 * missing one — a page that booted on a payment token and nothing else has no committed payer, and
 * a rail guessed for it would be the wrong one on most of them.
 */
type CommittedRail = { readonly method?: PaymentMethod };

/**
 * the flow as a renderer sees it: one variant per step, each carrying what that step may show.
 *
 * the value is non-optional from `details` onward, by construction. that is the whole point of
 * projecting rather than exposing the machine's flat context — a consumer narrowed to `give`
 * has a `FormValue`, not a `FormValue | undefined`, so there is no branch in which a payment
 * screen renders an absent amount and no `?? 0` for anyone to write.
 *
 * `confirm` is the correction screen and carries an `adjusted` reconciliation rather than the
 * union. it is reached only where the authoritative total is not the figure the donor was last
 * shown (`quoted` in ./checkout.machine.ts), so narrowing the type here is what stops a layout
 * rendering the correction copy over a figure that never moved — the silent overwrite this
 * screen exists to prevent, wearing the other face.
 *
 * `indeterminate` is its own step and never collapses into `working` or `failed`. it is the
 * flow saying it does not know whether the donor's money moved, which is neither a spinner nor
 * a refusal, and the copy a donor reads there must not offer to try again.
 *
 * `failed` carries `fix` alongside the message. CLAUDE.md: a 4xx body names the offending value
 * and where to change it, because the integrator is an agent with no console — so the field has
 * to survive the last hop out to whatever renders it.
 *
 * the two steps a donor can be refused on carry what is missing, because both refusals are
 * silent otherwise: the flow simply stays where it is and a renderer comparing snapshots sees
 * nothing move. each carries the set rather than the first entry, so one press names everything
 * it was refused for.
 */
export type State =
	| {
			readonly step: 'amount';
			readonly fv?: FormValue;
			/**
			 * the decisions still missing, in the order they are asked. a press is refused for them, or
			 * held where the price on its way is all it lacks (`continueHeld` in ./checkout.machine.ts).
			 */
			readonly missing: readonly AmountDecision[];
			/**
			 * the processor refusing the amount for the coin a `crypto` gift was quoted in, which this
			 * step is where a donor fixes, standing until the amount, the coin or the rail changes.
			 */
			readonly refusal?: CoinRefusal & { readonly code: 'below_minimum' | 'above_maximum' };
			/**
			 * every refusal of a coin gift a quote answered — its amount or the coin itself — standing on
			 * this step beside the entry, where it is fixed, until the amount or the unit changes.
			 * `coinRefusalSentence` in ./unit.ts words it.
			 */
			readonly coinRefusal?: CoinRefusal;
	  }
	| {
			readonly step: 'details';
			readonly fv: FormValue;
			/**
			 * the typed fields a press would still be refused for, in the order they are asked.
			 *
			 * projected rather than left to the control's own `validity`, because the two rules
			 * are not the same rule: `looksLikeAnAddress` (./value.ts) accepts an address an
			 * `<input type="email">` refuses, so a renderer marking from the engine would mark a
			 * field the flow accepted and take the caret off whatever actually blocked the press.
			 * the engine's answer is still worth reading for which sentence to show, and for
			 * nothing else.
			 */
			readonly missing: readonly PayerField[];
			/** `solving` as on the review step, for a stock gift's press held on this step. */
			readonly solving: boolean;
	  }
	| {
			readonly step: 'give';
			readonly fv: FormValue;
			/**
			 * whether the payment surface has reported a rail the Donate control may charge.
			 *
			 * the half of a refusal no control on the card carries: the provider paints its fields
			 * in a frame on its own origin, so nothing a renderer can reach knows whether they are
			 * filled in, and an unfinished card arrives here as a method that is absent or that this
			 * control may not spend. the typed fields were settled on the step before, which
			 * `payerFieldsAreGiven` (./checkout.machine.ts) is what holds.
			 */
			readonly payable: boolean;
			/**
			 * whether the flow will take a press on this step at all.
			 *
			 * the same answer `payerIsComplete` gives (./checkout.machine.ts), which is `payable`
			 * above, `railTakesGift` below, no `limit` below and every typed field the payer needs. they
			 * are separate because they answer different questions and a renderer needs this one: a
			 * refusal explained off `payable` alone says nothing wherever a press is refused for anything
			 * but the rail.
			 */
			readonly payerComplete: boolean;
			/**
			 * whether the rail this step stands on takes the gift (`railTakesGift` in
			 * ./checkout.machine.ts). `false` where the step has no rail yet, and where no rail that takes
			 * the gift is left.
			 */
			readonly railTakesGift: boolean;
			/**
			 * the rail on the draft, where there is one: the one the payment surface last reported, or a
			 * coin gift's own (`standOnGift` in ./checkout.machine.ts).
			 *
			 * read for what differs by rail on this step — the IRA (QCD) option's custodian box, its
			 * refusal and the press that saves the pledge — and never for whether a press is taken, which
			 * `payerComplete` is.
			 */
			readonly method?: PaymentMethod;
			/**
			 * the rail the first step picked, where the flow stands on that pick
			 * (`CheckoutInput.railFromPick`). absent where the payment box is the picker.
			 */
			readonly pickedMethod?: PaymentMethod;
			/**
			 * present exactly on a stock gift's review step: the gift, and its program where it has one,
			 * as the pledge screens list what was pledged (`pledgeSummary` in ./pledge.ts), in place of a
			 * receipt — there is no money to total — and `submitButton` saves the pledge.
			 */
			readonly stockSummary?: readonly PledgeRow[];
			/**
			 * whether this repeating gift is offered as one-time instead, because no processor still
			 * up takes a repeating one — `oneTimeIsOfferedInstead` in ./checkout.machine.ts.
			 * `oneTimeButton` below is the press that takes the offer.
			 */
			readonly oneTimeInstead: boolean;
			/**
			 * whether a press is held on this step while the challenge asks the donor to solve
			 * something (`holding` in ./checkout.machine.ts), which is the one wait the donor is
			 * the answer to rather than an audience of.
			 */
			readonly solving: boolean;
			/**
			 * whether a press is held on this step for the challenge token (`holding` in
			 * ./checkout.machine.ts), whether or not a puzzle is showing: the flow takes no
			 * contribution event then, so a renderer keeps that row inert until the hold ends.
			 */
			readonly held: boolean;
			/**
			 * the donor is on the `ira_qcd` rail with no custodian named, which a press is refused for
			 * (`custodianIsMissing` in ./value.ts). a renderer marks the box off this once a press asks.
			 */
			readonly custodianMissing: boolean;
			/** the endpoint refused the custodian the last save named, until the donor retypes it. */
			readonly custodianRefused: boolean;
			/**
			 * the total past the most the rail takes in one payment, or `null` (`totalLimit` in
			 * ./checkout.machine.ts). nothing can be charged at it, so a renderer states it in place of
			 * the payment box and the button until the donor lowers the total or picks another rail.
			 */
			readonly limit: TotalLimit | null;
			/**
			 * present exactly on a coin gift's review step, and its presence is what makes this step that
			 * variant: the receipt and the fee switch (`feeToggle`) in these words, and `submitButton`
			 * drawn as `coinReview.action`, whose press mints the address. it lists no payment method
			 * and asks for no provider's fields, because the coin's rail is already chosen.
			 */
			readonly coinReview?: CoinReview;
	  }
	| {
			readonly step: 'confirm';
			readonly fv: FormValue;
			readonly quote: Quote;
			readonly reconciliation: AdjustedReconciliation;
			/**
			 * the rail this gift is about to go down, which decides whether this screen gives by its own
			 * button or by the wallet's.
			 *
			 * off the committed payer, which stands on the first step's pick (`standOnGift` in
			 * ./checkout.machine.ts). taken at the point the intent was minted for it, so it is the rail
			 * the quote was actually minted on.
			 */
			readonly method: PaymentMethod;
	  }
	| { readonly step: 'mandate'; readonly fv: FormValue; readonly quote: Quote }
	| ({
			readonly step: 'working';
			readonly fv?: FormValue;
			/**
			 * which beat of the press this is, and the only thing it is read for.
			 *
			 * one press spans the mint and the charge — or, on a fund's rail, the fund's window and
			 * the mint — and the collapse of several machine states into one screen would otherwise leave
			 * a donor who cannot see the spinner hearing the same four words for the whole of it.
			 * it names the beat and nothing gates on it — the screen a busy flow stays on is still
			 * the last one shown (./views.ts).
			 */
			readonly phase: WorkingPhase;
			/**
			 * carried from the review step while a press is in flight, because the card keeps that step
			 * on screen (`visibleStep` in ./views.ts) and every rail-specific control stays put until the
			 * next screen arrives.
			 */
			readonly pickedMethod?: PaymentMethod;
			readonly stockSummary?: readonly PledgeRow[];
			readonly coinReview?: CoinReview;
	  } & CommittedRail)
	| ({ readonly step: 'redirecting' } & CommittedRail)
	| ({
			readonly step: 'processing';
			/**
			 * what a donor-advised fund granted, on the ending of a fund's gift and nowhere else.
			 *
			 * the server's figures rather than the form's: the donor may change the amount inside the
			 * fund's window, and the grant is recorded from what the fund approved. `giftMinor` is the
			 * total less the covered fee and any contribution.
			 */
			readonly granted?: {
				readonly giftMinor: number;
				readonly feeMinor: number;
				readonly totalMinor: number;
			};
	  } & CommittedRail)
	| ({ readonly step: 'indeterminate' } & CommittedRail)
	| { readonly step: 'awaitingVerification'; readonly deadline: number | null }
	| {
			readonly step: 'awaitingDeposit';
			/** where and how much to send, exactly as the quote handed it over. */
			readonly deposit: Deposit;
			/** the quote's own total, which the address screen states as what the coin is worth today. */
			readonly totalMinor: number;
			/** where the same details were emailed, off the committed payer. */
			readonly email: string;
			/**
			 * how long the address has left to be sent to, off this device's clock, floored at zero.
			 *
			 * the same reading as the wait that closes the address (`depositWindow` in
			 * ./checkout.machine.ts), so the line counting it down and the withdrawal it counts down to
			 * are the same clock reading the same send-by.
			 */
			readonly expiresIn: number;
			/**
			 * the address's send-by has passed on this device, so the address is withdrawn while the gift
			 * is still read.
			 */
			readonly closed: boolean;
	  }
	| { readonly step: 'depositExpired' }
	| {
			readonly step: 'pledged';
			/** the pledge as saved, which is everything its screens show. */
			readonly pledge: Pledge;
			/**
			 * `pending` is the instructions standing, `telling` the told press in flight, and `told` the
			 * organisation told — the screen that thanks the donor.
			 */
			readonly phase: 'pending' | 'telling' | 'told';
			/**
			 * the last told press did not reach the organisation. the pledge is saved regardless,
			 * except where `resave` is `needed`.
			 */
			readonly refused: boolean;
			/**
			 * present only after a told press the endpoint answered with no pledge under its id:
			 * `needed` while the next press saves the gift again under a new reference instead of
			 * telling, and `done` once it has, which `pledge` then carries (`pledgeResave` in
			 * ./checkout.machine.ts).
			 */
			readonly resave?: 'needed' | 'done';
	  }
	| { readonly step: 'verificationExpired' }
	| ({
			readonly step: 'success';
			/** the employer ask under the receipt, present only where this thank-you makes it. */
			readonly employer?: EmployerAsk;
	  } & CommittedRail)
	| ({
			readonly step: 'failed';
			readonly message: string;
			readonly fix?: string;
			/**
			 * whether the rail itself refused, which is the whole of what a screen may carry back.
			 *
			 * present only where an issuer said no (`rememberDecline` in ./checkout.machine.ts).
			 * every other route to this step — a quote that could not be minted, a payment surface
			 * that never drew, a challenge that could not be shown, a port that did not answer —
			 * says nothing about the card the donor entered, and a renderer that put those words
			 * beside the payment fields would be saying it did. `method` is the rail that refused.
			 */
			readonly refusedByRail?: true;
	  } & CommittedRail);

/**
 * where the thank-you's employer ask stands.
 *
 * `asking` is the box open, `sending` the write in flight, and `sent` and `skipped` the two ways it
 * closes. `refusal` is why the ask stands refused: the last write refused or unanswered, or the box
 * blank once Send has been pressed over a blank one (`EmployerRefusal` in ./checkout.machine.ts).
 * `giftUrl` is the gift page the screen links to, and `email` the address the details are mailed to.
 * what the donor typed is not here: it is the box's own value (`employerField` below).
 */
export type EmployerAsk = {
	readonly phase: 'asking' | 'sending' | 'sent' | 'skipped';
	readonly giftUrl: string;
	readonly refusal: EmployerRefusal | null;
	readonly email: string;
};

/**
 * the first step as the card draws it: what the gift is given in and on, and the drawer of rails.
 *
 * `currency` is the one every figure on the card is drawn in, the tiles' included: the one picked, and
 * past this step the committed gift's (`committedCurrency` in ./checkout.machine.ts). `bounds` is the
 * smallest and largest gift taken in the one picked. `limit` is set where the amount is past what the
 * picked rail takes, and a press is refused as `'limit'` (`AmountDecision` in ./value.ts). `label`
 * heads the amount (`How much`, or `How many shares`, which names the box itself — `entry.label`).
 * `pill` holds the currency, the coin or the ticker, and `giftSelect` on `CheckoutApi` is its list.
 * `action` is the step's button. `rows` are the drawer's, and `trigger` the control that opens it,
 * `null` where there is one row alone. `cadenceNames` is each cadence's accessible name where it
 * differs from its label: one the rail the donor picked is not taken at.
 */
export type GiftView = {
	readonly currency: FormCurrency;
	readonly label: string;
	readonly pill: UnitPill;
	readonly entry: GiftEntry | null;
	readonly action: string;
	readonly rows: readonly MethodRow[];
	readonly trigger: MethodTrigger | null;
	readonly cadenceNames: Readonly<Partial<Record<Frequency, string>>>;
	/** the amount the flow holds, in the picked currency, whichever control set it. */
	readonly amountMinor: number | null;
	readonly bounds: AmountBounds;
	readonly limit: PaymentLimit | null;
};

/**
 * the contribution row, where the card draws one: a choice on the review step, and an entry in the
 * account on every screen past it that charges one.
 *
 * the chips are `contributionGroup`'s, and the custom box is open while its `'custom'` option is
 * picked. `minor` is what the row adds to the charge — the pick's amount while it counts on the
 * review step (`contributionMinor` in ./checkout.machine.ts), and the quote's own
 * `contributionMinor` once one is minted. `refusal` is why a left box, or Donate, a wallet's
 * or a fund's button pressed, refused the custom amount, and `mostMinor` the most the box takes.
 *
 * `sponsor` names who receives it, the short name off `sponsorShortName` below.
 */
export type ContributionView = {
	readonly sponsor: { readonly legalName: string; readonly shortName: string };
	readonly minor: number;
	readonly mostMinor: number;
	readonly refusal: ContributionRefusal | null;
};

/** the custom chip's name, which is the group's last option. */
const CUSTOM_CONTRIBUTION_LABEL = 'Custom amount';

/** a corporate designation closing a legal name, with the comma before it. */
const CORPORATE_SUFFIX =
	/,?\s+(?:inc\.?|incorporated|corp\.?|corporation|llc|l\.l\.c\.|ltd\.?|limited)$/i;

/**
 * the name a sponsor goes by on the card: its legal name less one closing corporate designation —
 * "Better Giving, Inc." is "Better Giving". the legal name itself where nothing is left without it.
 */
export function sponsorShortName(legalName: string): string {
	const name = legalName.trim();
	const short = name.replace(CORPORATE_SUFFIX, '').trim();
	return short === '' ? name : short;
}

/**
 * an amount as the contribution box holds it: with the decimals the row's figures have, so `$10`
 * reads `10.00`, in latin digits for the reason `formatFigure` in ./money.ts gives: `parseMinor`
 * reads it back.
 */
export function contributionFigure(minor: number, locale: string, currency: CurrencyUnit): string {
	const digits = minorUnitDigits(locale, currency);
	const options = {
		numberingSystem: 'latn',
		minimumFractionDigits: minor % 10 ** digits === 0 ? shownDigits(locale, currency) : digits,
		maximumFractionDigits: digits
	} as const;
	const major = minor / 10 ** digits;
	try {
		return new Intl.NumberFormat(locale, options).format(major);
	} catch {
		return major.toFixed(digits);
	}
}

/** a rate as a chip writes it: `0.1` is `10%`, `0.125` is `12.5%`, in latin digits. */
function contributionPercent(rate: number, config: FormConfig): string {
	const options = { style: 'percent', numberingSystem: 'latn', maximumFractionDigits: 2 } as const;
	try {
		return new Intl.NumberFormat(config.locale, options).format(rate);
	} catch {
		return `${Math.round(rate * 10_000) / 100}%`;
	}
}

/**
 * the contribution row as a snapshot draws it, or `null` where it draws none. it is the choice
 * wherever the projected step is the review step, which a press held for the challenge still is.
 */
function contributionView(snapshot: CheckoutSnapshot, state: State): ContributionView | null {
	const { context } = snapshot;
	const draft = context.contribution;
	const sponsor = context.config.sponsor;
	if (draft === null || sponsor === undefined) return null;
	const deciding = state.step === 'give';
	const minor =
		context.quote === null ? contributionMinor(context) : (context.quote.contributionMinor ?? 0);
	if (deciding ? !contributionIsAsked(context) : minor === 0) return null;
	return {
		sponsor: { legalName: sponsor.legalName, shortName: sponsorShortName(sponsor.legalName) },
		minor,
		mostMinor: maxContributionIn(committedCurrency(context)),
		refusal: deciding ? draft.refusal : null
	};
}

/** the whole surface a host renders from. */
export type CheckoutApi<
	T extends { button: unknown; group: unknown; field: unknown; select: unknown }
> = {
	readonly state: State;
	/** the first step as the card draws it — see `GiftView`. */
	readonly gift: GiftView;
	/**
	 * the gift pill's list: the form's currencies while money is given, the served coins while crypto
	 * is picked, and the ticker search alone while stocks are. `onChange` takes a key, and the search's
	 * row for a stock.
	 */
	readonly giftSelect: T['select'];
	/** a drawer row pressed (`PICK_METHOD` in ./checkout.machine.ts). */
	readonly pickMethod: (method: PaymentMethod) => void;
	/**
	 * the unit list: the currency and the served coins as `options`, each with the `group` it is listed
	 * under, keyed by `unitKey` (./unit.ts); the picked one's key as `value` (`''` before a pick); its
	 * search box's placeholder and hidden label as `search`; whether a ticker search stands under it
	 * (`stocks`, which ./ticker-search.ts answers); and `onChange` taking a key, a ticker row's
	 * included. a coin the account refused on this card stays listed, `refused`.
	 */
	readonly unitSelect: T['select'];
	/** the one box a coin amount or share count is typed in, as decimal text. */
	readonly quantityField: T['field'];
	/**
	 * the cadences, each with whether the flow takes it now: `unavailable` is one the rail the donor
	 * picked is not taken at (`cadenceIsOpen` in ./value.ts), drawn `aria-disabled` and named why by
	 * `gift.cadenceNames`, with no note beside it, and its press is refused.
	 */
	readonly frequencyGroup: T['group'];
	readonly amountGroup: T['group'];
	readonly noteToggle: T['button'];
	readonly noteField: T['field'];
	/**
	 * the two ticks under the note: show it on the organisation's page, and sign it "Anonymous".
	 * each `pressed` is the flow's answer, so a renderer draws a row off it rather than off its box.
	 */
	readonly notePublicToggle: T['button'];
	readonly noteAnonymousToggle: T['button'];
	/**
	 * the causes the form offers, under the option that picks none.
	 *
	 * projected on every config and drawn on one, which is the division the header draws: which
	 * shapes get a control is a predicate over the configuration, and a renderer computing it from
	 * `config.program` itself would be the second copy of an answer this seam already holds. the
	 * list is empty of causes wherever the org did not leave the choice to the donor.
	 */
	readonly programSelect: T['select'];
	/**
	 * the tribute block: whether the donor asked for one, and the five boxes inside it.
	 *
	 * six getters rather than one nested record, because a getter is what a renderer mounts on a
	 * control — a record would make a layout destructure a shape this seam invented, which is the
	 * one thing the file's header says a layout must never be handed.
	 */
	readonly tributeToggle: T['button'];
	readonly tributeKindSelect: T['select'];
	readonly tributeHonoreeField: T['field'];
	readonly tributeNotifyNameField: T['field'];
	readonly tributeNotifyEmailField: T['field'];
	readonly tributeNotifyMessageField: T['field'];
	readonly continueButton: T['button'];
	readonly cancelHeldContinue: () => void;
	readonly emailField: T['field'];
	readonly firstNameField: T['field'];
	readonly lastNameField: T['field'];
	readonly countryField: T['field'];
	readonly streetField: T['field'];
	readonly cityField: T['field'];
	readonly stateField: T['field'];
	readonly postalCodeField: T['field'];
	/**
	 * the IRA custodian an `ira_qcd` pledge names, required and held to the endpoint's cap. which box
	 * a press was refused for is `custodianMissing` and `custodianRefused` on the review step's state.
	 */
	readonly custodianField: T['field'];
	/**
	 * the pending screen's primary — "I’ve contacted my broker", "I’ve asked my custodian", or Try
	 * again over a press that failed. busy while its own write is in flight, which no other control on
	 * the screen is, and while a lost pledge's save made again waits on its token — except while the
	 * challenge drawn beside it is asking the donor to solve something, as `solving` is on the review
	 * step: no write is out then.
	 */
	readonly toldButton: T['button'];
	readonly consentToggle: T['button'];
	readonly feeToggle: T['button'];
	/** the contribution row, or `null` where the card draws none — see `ContributionView`. */
	readonly contribution: ContributionView | null;
	/**
	 * the contribution row's chips, one radio family named `contribution`: a rate per
	 * `contribution.options`, valued at the rate, then `'custom'`, which opens the box. `checked` is
	 * the pick, none at the start, and `onChange` picks.
	 */
	readonly contributionGroup: T['group'];
	/** the picked chip pressed again: takes the pick back to nothing. */
	readonly contributionClear: T['button'];
	/**
	 * the custom box: `value` is the amount it holds as text (`''` while empty), `onChange` takes
	 * what was typed, and `onCommit` is the box being left, where an amount is refused, an empty box
	 * included, and the pick kept. text nothing can read as an amount is not sent, so the last amount
	 * stands.
	 */
	readonly contributionField: T['field'];
	readonly submitButton: T['button'];
	readonly confirmButton: T['button'];
	readonly acceptMandateButton: T['button'];
	readonly retryButton: T['button'];
	/** the review step's offer of a one-time gift taken — see `oneTimeInstead` on that step. */
	readonly oneTimeButton: T['button'];
	/**
	 * the thank-you's employer box, and its two presses.
	 *
	 * a blank box never holds the send back: the press is taken and refused by the flow (`refusal` on
	 * `EmployerAsk` above).
	 */
	readonly employerField: T['field'];
	readonly sendEmployerButton: T['button'];
	readonly skipEmployerButton: T['button'];
	/**
	 * the marks on the step head, one per numbered step and in the order a donor is asked.
	 *
	 * plural and derived here for the reason the header gives: which step a mark may reach is a
	 * predicate over the flow, and a singular getter would have every layout compute the set
	 * itself on sites we cannot reach. each carries `step` (the ordinal a donor is told), `current`
	 * — where they are standing, which is a position rather than a control — and `available`, the
	 * flow's own answer to whether it would take the press.
	 *
	 * `available` is `stepIsReachable` (./checkout.machine.ts) and not a second reading of it. a
	 * mark drawn available over a guard that refuses is a control that does nothing; a mark drawn
	 * unavailable over a guard that would have allowed it is a way back a donor cannot find.
	 *
	 * it carries no label. the words are the step's own heading, which the layout already holds —
	 * `STEP_HEADINGS` in ./views.ts — and a second copy here is a heading and a mark that can come
	 * to say different things about the same screen.
	 */
	readonly stepButtons: readonly T['button'][];
	/**
	 * the anti-abuse challenge token, handed in by whatever runs the check.
	 *
	 * not a prop getter, because there is no element here to normalize — the challenge runs
	 * independently and hands back a string. `/api/v1` is public, unauthenticated and
	 * payment-initiating, so this is the path by which the token the endpoint requires reaches
	 * the request; a layout that never calls it produces quotes the server is entitled to
	 * refuse.
	 */
	readonly setChallengeToken: (token: string) => void;
};

/**
 * every top-level state the machine has, which is what makes the projection below total.
 *
 * ./connect.spec.ts checks this list against the machine's own `states` keys, so adding a state
 * without projecting it fails a test rather than rendering an empty card on somebody's website
 * months later. the list plus that test is the guarantee; neither half is one alone.
 */
export const TOP_LEVEL_STATES = [
	'boot',
	'amount',
	'details',
	'give',
	'holding',
	'authorizing',
	'resending',
	'retaking',
	'quoting',
	'quoted',
	'confirm',
	'mandate',
	'confirming',
	'resuming',
	'indeterminate',
	'redirecting',
	'processing',
	'awaitingVerification',
	'awaitingDeposit',
	'depositExpired',
	'pledged',
	'verificationExpired',
	'success',
	'failed'
] as const;

type TopLevelState = (typeof TOP_LEVEL_STATES)[number];

/** the outermost state name, whether or not the machine is inside a nested one. */
function topLevelStateOf(snapshot: CheckoutSnapshot): TopLevelState {
	const { value } = snapshot;
	return (typeof value === 'string' ? value : Object.keys(value)[0]) as TopLevelState;
}

/** the employer ask on a thank-you that makes one, or `null`. */
function employerAskOf(snapshot: CheckoutSnapshot): EmployerAsk | null {
	const { context } = snapshot;
	const giftUrl = context.quote?.giftUrl;
	if (giftUrl === undefined || context.payer === null) return null;
	const phases = ['asking', 'sending', 'sent', 'skipped'] as const;
	const refusal = context.employerRefusal;
	const phase = phases.find((name) => snapshot.matches({ success: name }));
	return phase === undefined
		? null
		: {
				phase,
				giftUrl,
				refusal,
				email: context.payer.email
			};
}

/**
 * what the review step states and on which rail, for the payment surface (`FormCheckout.show` in
 * ./element.ts): the gift, the contribution and the covered fee as their own lines, which add up to
 * the total the receipt states — or, on the correction screen, to the quote's, with the quote
 * its press confirms. `null` off those two screens, on a gift in kind, and where the payment box
 * is the picker (`CheckoutInput.railFromPick` absent).
 */
export function paymentReading(snapshot: CheckoutSnapshot): PaymentReading | null {
	const { context, value } = snapshot;
	const { fv, quote } = context;
	const { method } = context.payerDraft;
	if (!context.railFromPick || fv === null || fv.inKind !== undefined || method === undefined) {
		return null;
	}
	const correcting = value === 'confirm' && quote !== null;
	if (!correcting && value !== 'give') return null;
	const contribution = contributionMinor(context);
	const totalMinor = correcting ? quote.totalMinor : (shownTotalMinor(context) ?? fv.amountMinor);
	const feeMinor = totalMinor - fv.amountMinor - contribution;
	return {
		method,
		currency: committedCurrency(context).code,
		lines: [
			{ name: 'Donation', amountMinor: fv.amountMinor },
			...(contribution > 0 ? [{ name: 'Contribution', amountMinor: contribution }] : []),
			...(feeMinor > 0 ? [{ name: 'Processing fee', amountMinor: feeMinor }] : [])
		],
		totalMinor,
		quote: correcting ? quote : null
	};
}

/**
 * a stock gift's review step's list: the shares and their ticker, and the program the gift goes to
 * where it has one, named as the receipt names it.
 */
function stockSummaryOf(config: FormConfig, fv: FormValue): readonly PledgeRow[] {
	const { inKind } = fv;
	if (inKind?.kind !== 'stock') return [];
	const unit = inKind.shares === '1' ? 'share' : 'shares';
	const gift: PledgeRow = { label: 'Gift', value: `${inKind.shares} ${unit} of ${inKind.ticker}` };
	const { program } = config;
	const name =
		program?.mode === 'pinned'
			? program.name
			: program?.options.find((option) => option.id === fv.programId)?.name;
	return name === undefined ? [gift] : [gift, { label: 'Program', value: name }];
}

/** the coin review projection, where the gift is in crypto. */
function coinReviewOf(
	context: CheckoutSnapshot['context'],
	fv: FormValue
): { readonly coinReview?: CoinReview } {
	const { inKind } = fv;
	if (inKind?.kind !== 'coin') return {};
	const ticker =
		context.config.coins?.find((coin) => coin.coin === inKind.coin)?.ticker ?? inKind.coin;
	return {
		coinReview: coinReview(asPriced(context.config), {
			quantity: inKind.quantity,
			ticker,
			giftMinor: fv.amountMinor,
			covers: payerCoversFee(context.payerDraft),
			feeMinor: context.estimate?.feeMinor ?? null,
			totalMinor: shownTotalMinor(context) ?? fv.amountMinor
		})
	};
}

/** the rail the first step picked, where the flow stands on that pick. */
function pickedMethodOf(context: CheckoutSnapshot['context']): {
	readonly pickedMethod?: PaymentMethod;
} {
	const { method } = context.payerDraft;
	return !context.railFromPick || method === undefined ? {} : { pickedMethod: method };
}

/**
 * the machine's flat snapshot as the value-carrying union above.
 *
 * total, with no arm that invents a step. a projection that fell through to something plausible
 * is how a state added to the machine renders as an empty card on a page we cannot reach — so
 * this switches over `TOP_LEVEL_STATES` and the unreachable arm is typed `never`, which turns
 * an unprojected state into a `pnpm check` failure.
 *
 * the `working` collapses are deliberate rather than incidental: `boot`, `authorizing`, `resending`,
 * `retaking`, `quoting`, `quoted`, `confirming` and `resuming` are one screen to a donor — something is
 * happening — and giving each its own step would be eight identical spinners a layout has to keep in sync. what
 * survives the collapse is `phase`, because the words said out loud over a mint and a charge are
 * not the same words. `indeterminate` is pointedly not among them; it is a different thing to say.
 */
export function toState(snapshot: CheckoutSnapshot): State {
	const { context } = snapshot;
	const fv = context.fv;
	const step = topLevelStateOf(snapshot);
	// spread rather than written as a key holding `undefined`: `exactOptionalPropertyTypes` is on,
	// and a screen with no committed rail is absent rather than present-but-nothing.
	const rail: CommittedRail = context.payer === null ? {} : { method: context.payer.method };
	/** the shape every collapsed arm below returns, so the phase cannot be forgotten on one of them. */
	const working = (phase: WorkingPhase): State =>
		fv === null
			? { step: 'working', phase, ...rail, ...pickedMethodOf(context) }
			: {
					step: 'working',
					fv,
					phase,
					...rail,
					...pickedMethodOf(context),
					...(fv.inKind?.kind === 'stock'
						? { stockSummary: stockSummaryOf(context.config, fv) }
						: {}),
					...coinReviewOf(context, fv)
				};

	switch (step) {
		case 'amount': {
			const missing = missingAmount(context);
			const { coinRefusal } = context;
			const refusal = {
				...(coinRefusal !== null && coinRefusal.code !== 'coin_not_accepted'
					? { refusal: { ...coinRefusal, code: coinRefusal.code } }
					: {}),
				...(coinRefusal === null ? {} : { coinRefusal })
			};
			return fv === null
				? { step: 'amount', missing, ...refusal }
				: { step: 'amount', fv, missing, ...refusal };
		}
		case 'success': {
			const employer = employerAskOf(snapshot);
			return employer === null
				? { step: 'success', ...rail }
				: { step: 'success', ...rail, employer };
		}
		case 'redirecting':
			return { step: 'redirecting', ...rail };
		case 'processing':
			return context.authorization === null || context.quote === null
				? { step: 'processing', ...rail }
				: {
						step: 'processing',
						...rail,
						granted: {
							giftMinor:
								context.quote.totalMinor -
								context.quote.feeMinor -
								(context.quote.contributionMinor ?? 0),
							feeMinor: context.quote.feeMinor,
							totalMinor: context.quote.totalMinor
						}
					};
		case 'indeterminate':
			return { step: 'indeterminate', ...rail };
		case 'verificationExpired':
			return { step: 'verificationExpired' };
		case 'awaitingDeposit': {
			const deposit = context.quote?.deposit;
			// reached only past `quoteIsDeposit`, which a quote without a deposit or a payer never passes.
			if (deposit === undefined || context.quote === null || context.payer === null) {
				return working('quoting');
			}
			// a send-by nothing can be read out of leaves no time at all, which draws no countdown —
			// the same reading `depositWindow` in ./checkout.machine.ts takes of one, so the line and
			// the withdrawal agree about a quote this device cannot make sense of.
			const until = Date.parse(deposit.validUntil);
			return {
				step: 'awaitingDeposit',
				deposit,
				totalMinor: context.quote.totalMinor,
				email: context.payer.email,
				expiresIn: Number.isFinite(until) ? Math.max(0, until - context.ports.now()) : 0,
				closed: snapshot.matches({ awaitingDeposit: { address: 'closed' } })
			};
		}
		case 'depositExpired':
			return { step: 'depositExpired' };
		case 'pledged': {
			// reached only past `quoteIsPledge`, which a quote without its pledge never passes.
			const pledge = context.quote?.pledge;
			if (pledge === undefined) return working('quoting');
			const phases = ['pending', 'telling', 'told'] as const;
			return {
				step: 'pledged',
				pledge,
				phase: phases.find((phase) => snapshot.matches({ pledged: phase })) ?? 'pending',
				refused: context.toldRefused,
				...(context.pledgeResave === null ? {} : { resave: context.pledgeResave })
			};
		}
		case 'awaitingVerification':
			return { step: 'awaitingVerification', deadline: context.verificationDeadline };
		case 'failed':
			return failedState(context.failure, rail);
		case 'details':
			return fv === null
				? working('quoting')
				: {
						step: 'details',
						fv,
						missing: missingPayerFields(
							context.payerDraft,
							context.config.askDonorAddress === true
						),
						solving: false
					};
		case 'give':
		// a press held for the challenge token is still the step it was made on, with its press busy:
		// the review step's, or the details step's for a stock gift where it has no review step.
		case 'holding':
			if (step === 'holding' && fv !== null && pressesOnDetails(context)) {
				return {
					step: 'details',
					fv,
					missing: missingPayerFields(context.payerDraft, context.config.askDonorAddress === true),
					solving: context.challengeInteractive
				};
			}
			return fv === null
				? working('quoting')
				: {
						step: 'give',
						fv,
						payable: methodIsChargeable(context.payerDraft, context.config),
						payerComplete: payerIsComplete(context),
						railTakesGift:
							context.payerDraft.method !== undefined &&
							railTakesGift(context, context.payerDraft.method),
						oneTimeInstead: oneTimeIsOfferedInstead(snapshot),
						solving: step === 'holding' && context.challengeInteractive,
						held: step === 'holding',
						custodianMissing: custodianIsMissing(context.payerDraft),
						custodianRefused: context.custodianRefused,
						limit: totalLimit(context),
						...(context.payerDraft.method === undefined
							? {}
							: { method: context.payerDraft.method }),
						...pickedMethodOf(context),
						...(fv.inKind?.kind === 'stock'
							? { stockSummary: stockSummaryOf(context.config, fv) }
							: {}),
						...coinReviewOf(context, fv)
					};
		case 'mandate':
			return fv === null || context.quote === null
				? working('confirming')
				: { step: 'mandate', fv, quote: context.quote };
		case 'confirm':
			// the reconciliation is narrowed rather than carried: this screen is reached only where
			// the total moved, so anything else here is a state that cannot be rendered as itself.
			return fv === null ||
				context.quote === null ||
				context.reconciliation?.kind !== 'adjusted' ||
				context.payer === null
				? working('confirming')
				: {
						step: 'confirm',
						fv,
						quote: context.quote,
						reconciliation: context.reconciliation,
						method: context.payer.method
					};
		case 'boot':
		case 'resending':
		case 'retaking':
		case 'quoting':
		case 'quoted':
			return working('quoting');
		case 'authorizing':
			return working('authorizing');
		case 'confirming':
			return working('confirming');
		case 'resuming':
			return working('resuming');
		default: {
			const unprojected: never = step;
			return unprojected;
		}
	}
}

/**
 * which of the three numbered steps the flow is on, or `null` where it is on none of them.
 *
 * the correction screen, the mandate and an open deposit address count as the last one, whose press
 * they answer: their heads draw the same marks (`takeoverFor` in ./views.ts).
 *
 * the narrowing is a lookup in `NUMBERED_STEPS` rather than a list of its own, so the three names
 * this asks about are the three the machine moves between.
 */
function numberedStepOf(snapshot: CheckoutSnapshot): NumberedStep | null {
	const top = topLevelStateOf(snapshot);
	const held = pressesOnDetails(snapshot.context) ? 'details' : 'give';
	const answersLastStep =
		top === 'confirm' ||
		top === 'mandate' ||
		snapshot.matches({ awaitingDeposit: { address: 'open' } });
	const step = top === 'holding' ? held : answersLastStep ? 'give' : top;
	return (NUMBERED_STEPS as readonly string[]).includes(step) ? (step as NumberedStep) : null;
}

/**
 * the failure whole — its `fix` and its mark intact — or the generic sentence when the machine has
 * neither.
 */
function failedState(failure: Failure | null, rail: CommittedRail): State {
	if (failure === null) {
		return { step: 'failed', message: 'The donation could not be completed.', ...rail };
	}
	// each optional is spread in or left out rather than written as a key holding `undefined`:
	// `exactOptionalPropertyTypes` is on, and absent and present-but-nothing are not the same.
	return {
		step: 'failed',
		message: failure.message,
		...(failure.fix === undefined ? {} : { fix: failure.fix }),
		...(failure.refusedByRail === undefined ? {} : { refusedByRail: failure.refusedByRail }),
		...rail
	};
}

/**
 * whether the flow is mid-flight, which is a thing to announce and never a thing to gate on.
 *
 * feeds `aria-busy` so a screen reader says something is happening. it stops nothing — the
 * stopping is the machine's shape — which is exactly the division of labour that keeps a
 * rendering detail from being mistaken for the guarantee.
 */
function isWorking(snapshot: CheckoutSnapshot): boolean {
	const step = topLevelStateOf(snapshot);
	return (
		(step === 'amount' && snapshot.context.continueHeld) ||
		step === 'boot' ||
		step === 'holding' ||
		step === 'quoting' ||
		step === 'quoted' ||
		step === 'confirming' ||
		step === 'resuming' ||
		step === 'indeterminate'
	);
}

/**
 * what the option choosing no cause carries as its value.
 *
 * `''` because a closed choice keys its options by string and cannot key one by `null`, so this
 * seam is where it becomes the flow's `null` and back again (`SET_PROGRAM` in
 * ./checkout.machine.ts). a control's encoding rather than a wire one: no request ever carries it.
 */
const NO_PROGRAM = '';

/** the deployment's own currency as the unit list's Currencies group lists it. */
function currencyOption(config: FormConfig) {
	const { code, ...currency } = currencyOf(giftCurrency(config).code, config.locale);
	return { group: 'currency', value: unitKey({ kind: 'currency' }), label: code, ...currency };
}

/**
 * the served coins by ticker, which is how a donor holding a coin knows it, so both surfaces list
 * them in one order.
 */
function sortedCoins(config: FormConfig): PayableCoin[] {
	return [...(config.coins ?? [])].sort(
		(a, b) => a.ticker.localeCompare(b.ticker) || a.name.localeCompare(b.name)
	);
}

/**
 * the rails the drawer lists: the form's, a coin or stock where the step offers one, a rail
 * only where the form takes it at some cadence (`frequenciesOn` in ./value.ts), and a wallet
 * only where a payment surface reported this device can pay with it (`CheckoutContext.wallets`). a
 * rail the picked currency does not take is listed and refused (./methods.ts).
 */
function drawerRails(context: CheckoutSnapshot['context']): readonly PaymentMethod[] {
	const offered = unitsOffered(context);
	return context.config.paymentMethods.filter((method) => {
		if (method === 'crypto') return offered.coin;
		if (method === 'stock') return offered.stock;
		if (frequenciesOn(context.config, method).length === 0) return false;
		if (method === 'apple_pay' || method === 'google_pay') return context.wallets.includes(method);
		return true;
	});
}

function giftView(context: CheckoutSnapshot['context'], onFirstStep: boolean): GiftView {
	const { config, draft } = context;
	const currency = pickedCurrency(context);
	const method = pickedMethod(context);
	const rows = methodRows(config, {
		offered: drawerRails(context),
		picked: method,
		currency: moneyCurrency(context),
		amountMinor: draft.amountMinor,
		coversFee: payerCoversFee(context.payerDraft)
	});
	const entry = giftEntry(
		asPriced(config),
		draft.unit,
		coinEstimate(context),
		sharesOf(draft.quantity ?? '')
	);
	const cadenceNames: Partial<Record<Frequency, string>> = {};
	for (const frequency of config.frequencies) {
		const name = unavailableCadenceName(config, draft, frequency);
		if (name !== null) cadenceNames[frequency] = name;
	}
	return {
		currency: onFirstStep ? currency : committedCurrency(context),
		label: entry?.label ?? HOW_MUCH,
		pill: giftPill({ ...config, currency }, draft.unit),
		entry,
		action: continueLabel(method ?? 'card'),
		rows,
		trigger: methodTrigger(rows),
		cadenceNames,
		amountMinor: draft.amountMinor ?? null,
		bounds: boundsIn(config, currency),
		limit: amountLimit(context)
	};
}

/** the gift pill's list — see `giftSelect` on `CheckoutApi`. */
function giftSelectProps(
	context: CheckoutSnapshot['context'],
	send: (event: CheckoutEvent) => void
) {
	const { config, draft } = context;
	const { unit } = draft;
	const onChange = (value: string, stock?: TickerMatch) => {
		if (value.startsWith(CURRENCY_KEY)) {
			send({ type: 'SET_CURRENCY', currency: value.slice(CURRENCY_KEY.length) });
			return;
		}
		const picked = unitOfKey(value);
		if (picked === null) return;
		// the search's price rides with the ticker it was answered for, where it answered one.
		const price =
			picked.kind === 'stock' && stock?.symbol === picked.ticker ? stock.priceMinor : null;
		send({
			type: 'SET_UNIT',
			unit: picked.kind === 'stock' && price !== null ? { ...picked, priceMinor: price } : picked
		});
	};
	if (unit?.kind === 'coin') {
		return {
			name: 'unit',
			value: unitKey(unit),
			search: SEARCH_COINS,
			options: coinOptions(context),
			stocks: false,
			onChange
		};
	}
	if (unit?.kind === 'stock') {
		return {
			name: 'unit',
			value: unit.ticker === '' ? '' : unitKey(unit),
			search: SEARCH_STOCKS,
			options: [],
			stocks: true,
			onChange
		};
	}
	return {
		name: 'unit',
		value: `${CURRENCY_KEY}${pickedCurrency(context).code}`,
		search: SEARCH_CURRENCIES,
		options: listedCurrencies(config).map((offered) => {
			const { code, ...currency } = currencyOf(offered.code, config.locale);
			return { group: 'currency', value: `${CURRENCY_KEY}${code}`, label: code, ...currency };
		}),
		stocks: false,
		onChange
	};
}

/** the currencies as the list orders them: the one the form opens on, US dollars, then by code. */
function listedCurrencies(config: FormConfig): readonly FormCurrency[] {
	const opening = openingCurrency(config).code;
	const rank = ({ code }: FormCurrency) => (code === opening ? 0 : code === 'USD' ? 1 : 2);
	return [...config.currencies].sort((a, b) => rank(a) - rank(b) || (a.code < b.code ? -1 : 1));
}

/** a currency's key in the gift pill's list: `currency:EUR`. */
const CURRENCY_KEY = 'currency:';

/** the gift pill's search box placeholder and hidden label, by what it lists. */
const SEARCH_CURRENCIES = 'Search currencies';
const SEARCH_COINS = 'Search crypto';
const SEARCH_STOCKS = 'Search stocks';

/** the served coins as the unit lists draw them. */
function coinOptions(context: CheckoutSnapshot['context']) {
	return sortedCoins(context.config).map((coin) => ({
		group: 'coin',
		value: unitKey({ kind: 'coin', coin: coin.coin }),
		label: coin.ticker.toUpperCase(),
		name: coin.name,
		network: coin.network,
		...(coin.logo === undefined ? {} : { logo: coin.logo }),
		refused: context.refusedCoins.includes(coin.coin)
	}));
}

/**
 * derives the render surface from a snapshot.
 *
 * takes a snapshot and a `send`, not the actor. the api is recomputed per snapshot, so a
 * consumer's reactivity primitive — a Svelte rune, a React `useSyncExternalStore`, a plain
 * subscription — decides when that happens. holding the actor here would put a subscription
 * model inside the core and pick one of those for everybody.
 */
export function connect<
	T extends { button: unknown; group: unknown; field: unknown; select: unknown }
>(
	snapshot: CheckoutSnapshot,
	send: (event: CheckoutEvent) => void,
	normalize: PropTypes<T>
): CheckoutApi<T> {
	const { context } = snapshot;
	const { config, draft, payerDraft } = context;
	const busy = isWorking(snapshot);
	const selectedFrequency: Frequency | undefined = draft.frequency;
	/**
	 * which numbered step the donor is standing on, or `null` on a screen that is not one. the
	 * correction screen, the mandate and an open deposit address count as the last step
	 * (`numberedStepOf` above).
	 */
	const standingOn = numberedStepOf(snapshot);
	const state = toState(snapshot);

	/** every control reports busy and none of them reports disabled. */
	const button = (props: GenericProps): T['button'] =>
		normalize.button({ 'aria-busy': busy, ...props });

	const offered = unitsOffered(context);

	return {
		state,

		gift: giftView(context, standingOn === 'amount'),
		giftSelect: normalize.select(giftSelectProps(context, send)),
		pickMethod: (method: PaymentMethod) => send({ type: 'PICK_METHOD', method }),

		// the org's enabled frequencies in the contract's own order, each with the word a donor
		// reads. the `name` is what makes them one native radio family, which is where the
		// keyboard behaviour comes from.
		frequencyGroup: normalize.group({
			name: 'frequency',
			options: FREQUENCIES.filter((frequency) => config.frequencies.includes(frequency)).map(
				(frequency) => ({
					value: frequency,
					label: FREQUENCY_LABELS[frequency],
					checked: frequency === selectedFrequency,
					unavailable: !cadenceIsOpen(config, draft, frequency),
					onChange: () => send({ type: 'SET_FREQUENCY', frequency })
				})
			)
		}),

		// a coin's network and logo ride through as the served config carries them and are read by no
		// rule here: what a row draws from them is ./unit-panel.ts's, and a value derived on the way
		// through would be one this seam had to keep true as well.
		unitSelect: normalize.select({
			name: 'unit',
			value: draft.unit === undefined ? '' : unitKey(draft.unit),
			search: offered.stock ? SEARCH_WITH_STOCK : SEARCH_WITHOUT_STOCK,
			options: [currencyOption(config), ...(offered.coin ? coinOptions(context) : [])],
			stocks: offered.stock,
			onChange: (value: string) => {
				const unit = unitOfKey(value);
				if (unit !== null) send({ type: 'SET_UNIT', unit });
			}
		}),

		quantityField: normalize.field({
			name: 'quantity',
			inputMode: 'decimal',
			value: draft.quantity ?? '',
			onChange: (quantity: string) => send({ type: 'SET_QUANTITY', quantity })
		}),

		// one name, one selection, one value. the entry is the last card in the same family rather
		// than an escape hatch below the grid, so "a preset is selected and the box has something
		// else in it" is never a state anybody has to resolve — and `checked` below is what makes
		// the traffic run both ways: a figure typed into the box lights the preset that offers it,
		// because a preset is lit by matching the one `amountMinor` the draft carries and never by a
		// record of which control was pressed.
		amountGroup: normalize.group({
			name: 'amount',
			options: pickedCurrency(context).suggestedAmountsMinor.map((amountMinor) => ({
				value: amountMinor,
				checked: amountMinor === draft.amountMinor,
				onChange: () => send({ type: 'SET_AMOUNT', amountMinor })
			})),
			// `null` is the entry emptied, and it is a decision rather than the absence of one:
			// a donor who deletes what they typed has taken the amount back, and a renderer with no
			// way to say so leaves the last figure live under an empty box.
			onTyped: (amountMinor: number | null) =>
				send(amountMinor === null ? { type: 'CLEAR_AMOUNT' } : { type: 'SET_AMOUNT', amountMinor })
		}),

		// whether the donor has asked to write a note, projected for the same reason `state.missing`
		// is: a renderer that opened its disclosure off its own checkbox would hold the one decision
		// on this step the flow could not see, and a press refused for a blank note would have
		// nothing to name. `pressed` is the ask, not the note — what was typed is the field below.
		noteToggle: button({
			pressed: draft.note !== undefined,
			onClick: () => send({ type: 'TOGGLE_NOTE' })
		}),

		noteField: normalize.field({
			name: 'note',
			value: draft.note ?? '',
			onChange: (note: string) => send({ type: 'SET_NOTE', note })
		}),

		notePublicToggle: button({
			pressed: draft.noteShown !== undefined,
			onClick: () => send({ type: 'TOGGLE_NOTE_PUBLIC' })
		}),
		noteAnonymousToggle: button({
			pressed: draft.noteShown === 'anonymous',
			onClick: () => send({ type: 'TOGGLE_NOTE_ANONYMOUS' })
		}),

		// the causes, in the org's own order, under the option a card rests on. that first option is an
		// answer rather than a placeholder — the gift going where it is needed most — which is why it
		// is here rather than being an empty select a renderer marks as unanswered.
		//
		// `''` is the string standing for a selection carrying nothing, and it is the whole of why the
		// value is a string on both sides of this seam while the flow's own is `string | null`: a
		// select keys its options by string and cannot key one by a null (`NO_PROGRAM` above).
		programSelect: normalize.select({
			name: 'programId',
			value: draft.programId ?? NO_PROGRAM,
			options: [
				{ value: NO_PROGRAM, label: NO_PROGRAM_LABEL },
				...(config.program?.mode === 'choice'
					? config.program.options.map((option) => ({ value: option.id, label: option.name }))
					: [])
			],
			onChange: (value: string) =>
				send({ type: 'SET_PROGRAM', programId: value === NO_PROGRAM ? null : value })
		}),

		// whether the donor asked to dedicate the gift, projected for the reason `noteToggle` above
		// is: the disclosure is the flow's answer, so a refused press can name what is inside it.
		tributeToggle: button({
			pressed: draft.tribute !== undefined,
			onClick: () => send({ type: 'TOGGLE_TRIBUTE' })
		}),

		// the whole vocabulary, in ./v1.ts's order, each with the words a donor reads. no filter over
		// the config: a kind is a fact about the gift rather than a choice made for the form, so
		// unlike the frequencies above there is no list of the form's to intersect with.
		//
		// `value` falls back to the kind an opened tribute is seeded with, which is the same constant
		// `TOGGLE_TRIBUTE` assigns — so a closed disclosure projects the control's own resting state
		// rather than an empty string no option carries.
		tributeKindSelect: normalize.select({
			name: 'tributeKind',
			value: draft.tribute?.kind ?? OPENED_TRIBUTE.kind,
			options: TRIBUTE_KINDS.map((kind) => ({ value: kind, label: TRIBUTE_KIND_LABELS[kind] })),
			onChange: (value: string) => send({ type: 'SET_TRIBUTE', kind: value as TributeKind })
		}),

		// `maxlength` is the rule the endpoint holds these to, set as the attribute so a paste is
		// truncated where it happens rather than refused after the donor has left the field. which
		// box a press was refused for is `state.missing` above and never the engine's answer, which
		// is the division ./value.ts writes down for the payer's three fields.
		tributeHonoreeField: normalize.field({
			name: 'tributeHonoree',
			maxLength: MAX_TRIBUTE_NAME,
			value: draft.tribute?.honoree ?? '',
			onChange: (honoree: string) => send({ type: 'SET_TRIBUTE', honoree })
		}),
		tributeNotifyNameField: normalize.field({
			name: 'tributeNotifyName',
			maxLength: MAX_TRIBUTE_NAME,
			value: draft.tribute?.notifyName ?? '',
			onChange: (notifyName: string) => send({ type: 'SET_TRIBUTE', notifyName })
		}),
		// `type` and nothing else: the pair is optional, so `required` here would refuse the donor
		// who asked for nobody to be told — which is the case the pairing rule exists for.
		tributeNotifyEmailField: normalize.field({
			name: 'tributeNotifyEmail',
			type: 'email',
			maxLength: MAX_TRIBUTE_EMAIL,
			value: draft.tribute?.notifyEmail ?? '',
			onChange: (notifyEmail: string) => send({ type: 'SET_TRIBUTE', notifyEmail })
		}),
		// no `maxLength`: leaving it off lets a paste past `MAX_TRIBUTE_MESSAGE` show the live
		// counter and error instead of truncating silently.
		tributeNotifyMessageField: normalize.field({
			name: 'tributeNotifyMessage',
			value: draft.tribute?.notifyMessage ?? '',
			onChange: (notifyMessage: string) => send({ type: 'SET_TRIBUTE', notifyMessage })
		}),

		custodianField: normalize.field({
			name: 'custodian',
			required: true,
			maxLength: MAX_CUSTODIAN,
			value: payerDraft.custodian ?? '',
			onChange: (custodian: string) => send({ type: 'SET_CUSTODIAN', custodian })
		}),

		toldButton: button({
			'aria-busy':
				snapshot.matches({ pledged: 'telling' }) &&
				!(
					snapshot.matches({ pledged: { telling: 'awaitingToken' } }) &&
					context.challengeInteractive
				),
			onClick: () => send({ type: 'TELL_ORGANIZATION' })
		}),

		continueButton: button({ onClick: () => send({ type: 'CONTINUE' }) }),
		cancelHeldContinue: () => send({ type: 'CANCEL_HELD_CONTINUE' }),

		// no rail control past the first step: the drawer's pick (`pickMethod` above) is the rail;
		// returning to the first step picks another.

		// the receipt needs a name and somewhere to send itself; nothing here is a marketing
		// field. each carries its own value so a layout never reads `payerDraft` directly.
		//
		// `required`, `type` and `pattern` are the rule, not the verdict, and that is the whole of
		// what this seam projects about these three. constraint validation applies to a bare input
		// with no form owner, so a renderer that sets them gets `validity.valueMissing`,
		// `validity.typeMismatch` and `validity.patternMismatch` back from the engine and picks its
		// sentence off those. which field was refused is `state.missing` above and never the
		// engine's answer — the two rules differ, and ./value.ts is where the pair is written down.
		emailField: normalize.field({
			name: 'email',
			type: 'email',
			required: true,
			value: payerDraft.email ?? '',
			onChange: (email: string) => send({ type: 'SET_CONTACT', email })
		}),
		firstNameField: normalize.field({
			name: 'firstName',
			required: true,
			pattern: NAME_PATTERN,
			value: payerDraft.firstName ?? '',
			onChange: (firstName: string) => send({ type: 'SET_CONTACT', firstName })
		}),
		lastNameField: normalize.field({
			name: 'lastName',
			required: true,
			pattern: NAME_PATTERN,
			value: payerDraft.lastName ?? '',
			onChange: (lastName: string) => send({ type: 'SET_CONTACT', lastName })
		}),
		countryField: normalize.field({
			name: 'country',
			required: true,
			maxLength: MAX_COUNTRY,
			value: payerDraft.country ?? '',
			onChange: (country: string) => send({ type: 'SET_CONTACT', country })
		}),
		streetField: normalize.field({
			name: 'street',
			required: true,
			maxLength: MAX_STREET,
			value: payerDraft.street ?? '',
			onChange: (street: string) => send({ type: 'SET_CONTACT', street })
		}),
		cityField: normalize.field({
			name: 'city',
			required: true,
			maxLength: MAX_CITY,
			value: payerDraft.city ?? '',
			onChange: (city: string) => send({ type: 'SET_CONTACT', city })
		}),
		stateField: normalize.field({
			name: 'state',
			required: isUnitedStates(payerDraft.country ?? ''),
			maxLength: MAX_STATE,
			value: payerDraft.state ?? '',
			onChange: (state: string) => send({ type: 'SET_CONTACT', state })
		}),
		postalCodeField: normalize.field({
			name: 'postalCode',
			required: true,
			maxLength: MAX_POSTAL_CODE,
			value: payerDraft.postalCode ?? '',
			onChange: (postalCode: string) => send({ type: 'SET_CONTACT', postalCode })
		}),

		// unticked until the donor ticks it. pre-ticked consent is not consent under GDPR/UK
		// GDPR, and the liability lands on the deploying org — see ./value.ts, where the same
		// rule is kept at the point the payer is assembled.
		consentToggle: button({
			pressed: payerDraft.consentedToContact ?? false,
			onClick: () =>
				send({ type: 'SET_CONSENT', consented: !(payerDraft.consentedToContact ?? false) })
		}),

		// the pressed state comes from ./value.ts rather than a `?? true` here: the control and the
		// figure it changes read one decision, and a bare default at either site is a control whose
		// state can disagree with the money beside it.
		feeToggle: button({
			pressed: payerCoversFee(payerDraft),
			onClick: () => send({ type: 'TOGGLE_FEE_COVERAGE' })
		}),

		contribution: contributionView(snapshot, state),

		contributionGroup: normalize.group({
			name: 'contribution',
			options: [
				...contributionRates(config, context.fv?.amountMinor ?? 0, committedCurrency(context)).map(
					({ rate }) => ({
						value: rate,
						label: contributionPercent(rate, config),
						checked: context.contribution?.pick === rate,
						onChange: () => send({ type: 'PICK_CONTRIBUTION', option: rate })
					})
				),
				{
					value: 'custom',
					label: CUSTOM_CONTRIBUTION_LABEL,
					checked: context.contribution?.pick === 'custom',
					onChange: () => send({ type: 'PICK_CONTRIBUTION', option: 'custom' })
				}
			]
		}),

		contributionClear: button({ onClick: () => send({ type: 'CLEAR_CONTRIBUTION' }) }),

		contributionField: normalize.field({
			name: 'contribution',
			inputMode: 'decimal',
			value:
				context.contribution?.typedMinor == null
					? ''
					: contributionFigure(
							context.contribution.typedMinor,
							config.locale,
							committedCurrency(context)
						),
			onChange: (text: string) => {
				if (text.trim() === '') {
					send({ type: 'SET_CONTRIBUTION', amountMinor: null });
					return;
				}
				const amountMinor = parseMinor(text, config.locale, committedCurrency(context));
				if (amountMinor !== null) send({ type: 'SET_CONTRIBUTION', amountMinor });
			},
			onCommit: () => send({ type: 'COMMIT_CONTRIBUTION' })
		}),

		// the money the press will spend, the fee-inclusive total: ./views.ts writes it in the receipt
		// over the button, whose own label states no figure.
		//
		// off `shownTotalMinor` (./checkout.machine.ts) rather than assembled here, and that is the
		// whole of how the correction screen knows what a donor saw: the figure in the receipt and
		// the figure the server's answer is measured against are one expression, evaluated in one
		// place. re-deriving it here would let the two agree today and part on the next edit, and
		// what parts with them is the promise that nobody is charged a figure they were not shown.
		submitButton: button({
			totalMinor: shownTotalMinor(context),
			onClick: () => send({ type: 'SUBMIT' })
		}),

		// the authoritative total, never the estimate: this is the control that authorizes it.
		confirmButton: button({
			totalMinor: context.quote?.totalMinor ?? null,
			onClick: () => send({ type: 'CONFIRM' })
		}),

		acceptMandateButton: button({
			text: context.quote?.mandate?.text ?? null,
			onClick: () => send({ type: 'ACCEPT_MANDATE' })
		}),

		retryButton: button({ onClick: () => send({ type: 'RETRY' }) }),
		oneTimeButton: button({ onClick: () => send({ type: 'MAKE_ONE_TIME' }) }),

		employerField: normalize.field({
			name: 'employer',
			value: context.employer,
			maxLength: MAX_EMPLOYER,
			onChange: (employer: string) => send({ type: 'SET_EMPLOYER', employer })
		}),
		// busy while its own write is in flight, which no other control on the screen is.
		sendEmployerButton: button({
			'aria-busy': snapshot.matches({ success: 'sending' }),
			onClick: () => send({ type: 'SEND_EMPLOYER' })
		}),
		skipEmployerButton: button({ onClick: () => send({ type: 'SKIP_EMPLOYER' }) }),

		// off the top-level state rather than off the projected `State` above, because the two do
		// not answer the same question: `working` collapses many machine states into one screen
		// (`toState` above), and the marks are drawn on the step underneath whichever of them the
		// flow is passing through.
		// a takeover `numberedStepOf` does not count as the last step leaves every mark unavailable,
		// which is what no step being on screen looks like.
		stepButtons: NUMBERED_STEPS.map((step, at) =>
			button({
				step: at + 1,
				current: step === standingOn,
				available: standingOn !== null && stepIsReachable(context, standingOn, step),
				onClick: () => send({ type: 'GO_TO_STEP', step })
			})
		),

		setChallengeToken: (token: string) => send({ type: 'SET_CHALLENGE_TOKEN', token })
	};
}
