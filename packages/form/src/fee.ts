// the processing fee, computed twice on purpose: once here from a rule, once by the server
// from the truth, and reconciled against each other the moment the intent is minted.
//
// why an estimate exists at all: the donor has to be told what they will pay before pressing
// the button that pays it, so the fee is a stated amount on the screen rather than an abstract
// "cover processing fees" toggle with no number on it. the authoritative figure does not exist
// until `POST /api/v1/forms/:id/donations` mints an intent, and that happens once per submit
// rather than once per form arrival — so the form displays arithmetic it did locally, and
// `reconcile` below is what keeps that from being a promise it cannot keep.
//
// the disagreement between the two is a value, not an error. a client-side rate is wrong the
// day Stripe prices a method differently, so the rate is not hardcoded here: it is
// server-supplied and per-method, the estimate is derived from it, and when the server's own
// number differs the donor is stopped on a screen that says so before anything is charged. a
// silent overwrite is the failure mode this module exists to make unrepresentable, which is why
// `reconcile` returns a named kind rather than a boolean.
//
// pure arithmetic: this file imports the contract vocabulary and ./currency.ts's table and nothing
// else — no framework, no DOM, no Stripe — which is what lets every rounding claim in
// ./fee.spec.ts be asserted with two numbers and no browser.

import { methodInCurrency } from './currency';
import type { FeeRule, FormCurrency, PaymentMethod, Quote } from './v1';

/**
 * the rule a gift on `method` in `currency` is priced at, or `undefined` where nothing prices it:
 * a currency the form does not offer, or a rail that does not take that currency
 * (`methodInCurrency` in ./currency.ts). every estimate below reads `undefined` as no fee line.
 *
 * the one lookup the form's fee line and the app's quote share, so the two price a gift in the
 * same currency at the same rule.
 */
export function feeRuleIn(
	currencies: readonly FormCurrency[],
	currency: string,
	method: PaymentMethod
): FeeRule | undefined {
	const code = currency.toUpperCase();
	const offered = currencies.find((entry) => entry.code === code);
	return offered !== undefined && methodInCurrency(method, offered).ok
		? offered.feeRules[method]
		: undefined;
}

/**
 * a fee and the total that carries it, both in minor units.
 *
 * both numbers rather than one plus the amount, because both are rendered: the fee line states
 * the fee and the submit button restates the total it will spend. recomputing either at a call
 * site is how the button and the line end up a minor unit apart.
 */
export type FeeEstimate = {
	readonly feeMinor: number;
	readonly totalMinor: number;
};

/**
 * the widest rate this treats as a price rather than as a misconfiguration.
 *
 * no rail charges half a gift to move it, and the arithmetic degrades badly long before it
 * breaks: at rates approaching 1 the gross-up divides by almost nothing and puts a total on the
 * screen that is orders of magnitude above what the donor chose. Above this the estimate is
 * withheld and the authoritative quote is the only number the donor is shown, which is the same
 * degradation an absent rule gets.
 */
export const MAX_FEE_PERCENT = 0.5;

/**
 * the fixed-point scale the gross-up is computed on.
 *
 * integer arithmetic, not a float quotient, and the difference is visible to a donor.
 * `Math.ceil` over a binary-float division exceeds the exact ceiling in ordinary cases — 7% of
 * 465 minor units grosses to exactly 500 and to 501 in floating point — and one such cent makes
 * the server's exact answer land as `adjusted`, so the confirm screen tells the donor the total
 * changed over a difference that was never there.
 */
const SCALE = 1_000_000;

/**
 * a figure on that scale. a `bigint`, because a large gift in a currency worth little is past what a
 * number holds exactly once it is scaled: 50,000 US dollars is some 83 billion hundredths of a rupiah.
 */
function scaled(value: number): bigint {
	return BigInt(Math.round(value * SCALE));
}

const ONE = BigInt(SCALE);

/** `dividend / divisor` of two non-negative figures, rounded up. */
function ceilDivide(dividend: bigint, divisor: bigint): number {
	return Number((dividend + divisor - BigInt(1)) / divisor);
}

/** a rate of a whole amount in minor units, rounded half up. */
export function shareOf(rate: number, minor: number): number {
	return Number((scaled(rate) * BigInt(minor) + ONE / BigInt(2)) / ONE);
}

/**
 * whether this rule prices this gift at all — every misconfiguration both readings of the fee
 * withhold on.
 *
 * one predicate rather than the same seven lines in each, and that is the contract rather than
 * tidiness: the two functions below answer opposite questions about the same rule, and a donor
 * shown one figure and not the other over a rate nobody typed is a fee row that contradicts
 * itself. an eighth misconfiguration is added here and both readings withhold on it together.
 *
 * misconfiguration and no more than that. `estimateDeductedFee` below withholds on one further
 * condition of its own — a gift too small to take the fee out of — and that asymmetry is deliberate:
 * it is a fact about the deduction rather than about the rule. the gross-up of that same gift is a
 * real charge the donor can be asked for, and withholding it to keep the two symmetrical would take
 * a chargeable figure off the row and leave `estimate` null, which is what `reconcile` below reads
 * as never having shown the donor a number. ./fee.spec.ts pins both sides of that boundary.
 *
 * a type guard, so the callers read `rule.percent` without re-asking whether the config published
 * one.
 */
function isPriceable(amountMinor: number, rule: FeeRule | undefined): rule is FeeRule {
	if (rule === undefined) return false;
	if (!Number.isInteger(amountMinor) || amountMinor <= 0) return false;
	if (!Number.isFinite(rule.percent) || rule.percent < 0) return false;
	if (rule.percent > MAX_FEE_PERCENT) return false;
	if (!Number.isFinite(rule.fixedMinor) || rule.fixedMinor < 0) return false;
	const cap = rule.capMinor;
	if (cap !== undefined && (!Number.isFinite(cap) || cap < 0)) return false;
	const step = rule.roundUpMinor;
	if (step !== undefined && (!Number.isInteger(step) || step <= 0)) return false;
	return true;
}

/** an amount rounded up to a rule's `roundUpMinor`, or as it is where the rule states none. */
export function roundUp(minor: number, step: number | undefined): number {
	return step === undefined ? minor : Math.ceil(minor / step) * step;
}

/**
 * what the donor is charged so the org receives `amountMinor`, or `null` when the rule cannot
 * say.
 *
 * the gross-up is not `amount * percent + fixed`. the processor takes its percentage of the
 * total it captures, so a fee added on top is itself charged for. solving
 * `total = amount + total*percent + fixed` gives `total = (amount + fixed) / (1 - percent)`.
 * the naive form leaves the org short by `percent * fee` on every single gift — small, silent,
 * permanent, and in the direction nobody audits.
 *
 * rounds up. a half minor unit rounded down is an underpayment the org absorbs; rounded up it
 * costs the donor at most one cent, or one `roundUpMinor` step on a rule that states one.
 *
 * what comes back is the rule solved, and no more than that. the rule states one percentage and
 * one flat charge, and a card priced above it — issued outside the account's country, or settled
 * through a currency conversion — is charged more than the rule says, leaving the org short of the
 * gift by the difference. that surcharge is proportional, so the shortfall grows with the gift and
 * at the top of `maxAmountMinor` it is dollars rather than cents.
 *
 * takes `undefined` as a first-class input. `feeRules` arrives as untrusted JSON keyed by rail,
 * and a response missing one key hands a caller `undefined` through a type that says otherwise;
 * accepting it here is what keeps that from being a `TypeError` thrown inside a state
 * transition, which stops the whole form rather than one fee line.
 *
 * returns `null` rather than throwing, and the distinction matters on someone else's website:
 * a misconfigured rule or a float amount from a host attribute must degrade to "no fee line
 * shown, authority is the only number" — never to an exception that stops a donation form from
 * rendering at all.
 */
export function estimateFee(amountMinor: number, rule: FeeRule | undefined): FeeEstimate | null {
	if (!isPriceable(amountMinor, rule)) return null;
	const cap = rule.capMinor;
	if (!Number.isSafeInteger(amountMinor)) return null;

	// the flat charge and the cap are taken as they stand, parts of a unit included, and only the
	// solved figure is rounded.
	const owed = BigInt(amountMinor) * ONE + scaled(rule.fixedMinor);
	const grossedUp = ceilDivide(owed, ONE - scaled(rule.percent));
	// above the cap the gross-up has nothing to solve: the proportional part no longer grows with
	// the total, so the fee is the cap plus the flat charge and the total is the gift plus both.
	// the smaller of the two is the one the cap binds in — below it the capped form is the larger
	// and the rate is what the processor takes; at and above it the gross-up is the larger and
	// quotes a fee past the one incurred.
	const unrounded =
		cap === undefined ? grossedUp : Math.min(grossedUp, ceilDivide(owed + scaled(cap), ONE));
	// rounding the solved fee up is exact rather than approximate: a stepped fee `k·step` nets the
	// gift exactly when `min(percent·(amount + k·step), cap) + fixed <= k·step`, and the smallest
	// such `k·step` is the unrounded fee rounded up — so `estimateDeductedFee` finds that same step
	// in the larger total.
	const feeMinor = roundUp(unrounded - amountMinor, rule.roundUpMinor);
	const totalMinor = amountMinor + feeMinor;
	if (!Number.isSafeInteger(totalMinor)) return null;
	return { feeMinor, totalMinor };
}

/**
 * a covered fee split between a gift and the contribution charged beside it, and the total that
 * carries both, all in minor units.
 *
 * the two parts sum to the one covered fee on gift and contribution together, any rounding up
 * (`FeeRule.roundUpMinor` in ./v1.ts) included. `QuoteRequest.contributionMinor` there is what this
 * prices.
 */
export type ContributionEstimate = {
	readonly giftFeeMinor: number;
	readonly contributionFeeMinor: number;
	readonly totalMinor: number;
};

/**
 * what the donor is charged to cover the fee on a gift and on a contribution beside it, or `null`
 * when the rule cannot say.
 *
 * the gift's part is the fee its own estimate states, so the gift's fee line reads what it read
 * with no contribution, and the contribution's part is whatever the fee on the sum adds to it.
 * splitting the sum's fee in proportion would move the gift's line every time the contribution
 * moved. at a contribution of 0 this is `estimateFee` with a zero second part.
 *
 * on a rule with a `roundUpMinor` step the total is what lands on it, where `estimateFee` rounds the
 * fee: a contribution can hold cents, and they would be left on what the rail is asked for. a small
 * one can fill what the gift alone rounded up, so the fee on the sum can be under the gift's own; it
 * is then all the gift's part, and neither part is negative.
 *
 * `null` where either estimate is, and on a contribution that is not a whole non-negative amount.
 */
export function estimateWithContribution(
	giftMinor: number,
	contributionMinor: number,
	rule: FeeRule | undefined
): ContributionEstimate | null {
	if (!Number.isInteger(contributionMinor) || contributionMinor < 0) return null;
	const gift = estimateFee(giftMinor, rule);
	if (gift === null || rule === undefined) return null;
	if (contributionMinor === 0) {
		return { giftFeeMinor: gift.feeMinor, contributionFeeMinor: 0, totalMinor: gift.totalMinor };
	}
	const { roundUpMinor, ...unstepped } = rule;
	const whole = estimateFee(giftMinor + contributionMinor, unstepped);
	if (whole === null) return null;
	const totalMinor = roundUp(whole.totalMinor, roundUpMinor);
	const feeMinor = totalMinor - giftMinor - contributionMinor;
	const giftFeeMinor = Math.min(gift.feeMinor, feeMinor);
	return { giftFeeMinor, contributionFeeMinor: feeMinor - giftFeeMinor, totalMinor };
}

/**
 * a fee taken out of a gift and what is left of it, both in minor units.
 *
 * both numbers for the reason `FeeEstimate` above carries both: the declined reading of the fee
 * row states the fee and what the org receives in one sentence, and a call site subtracting the
 * one from the gift itself is a second derivation of the other.
 */
export type DeductedFee = {
	readonly feeMinor: number;
	readonly netMinor: number;
};

/**
 * what the processor takes out of a gift the donor did not cover, or `null` when the rule cannot
 * say.
 *
 * the opposite quantity from `estimateFee` above and not a rearrangement of it. the gross-up
 * solves for a total the fee is part of; this is the rule applied to the gift as it stands —
 * `min(proportional, cap) + fixed`, which is the shape `src/lib/server/payments/fees.ts` states for
 * the same rails. a gift of $50.00 grosses up to $51.81 and is deducted down to $48.25, and
 * neither number is reachable from the other.
 *
 * **nothing ever reconciles this.** `POST /api/v1/forms/:id/donations` prices what the donor is
 * charged, which on a declined gift is the gift itself; the processor's deduction happens
 * afterwards at Stripe and no endpoint in this repo returns it. so this figure is display-only and
 * must never reach `CheckoutContext.estimate` (./checkout.machine.ts) — `reconcile` below reads a
 * declining donor's absent estimate as the `unestimated` kind, and a number fed in there would
 * route correct gifts to the correction screen.
 *
 * rounds the proportional part to nearest, where the gross-up rounds up. the gross-up rounds up
 * because a half minor unit rounded down is a shortfall the org absorbs on a gift the donor
 * believed they had covered; this number is charged to nobody and checked against nothing, so
 * neither direction is a shortfall and nearest is the reading wrong by the least. a half unit goes
 * up, which is stated rather than left to be worked out — it is also the direction that never
 * overstates what the org receives. a rule with a `roundUpMinor` step rounds up to it instead, so a
 * covered total splits back into the gift and the fee `estimateFee` grossed it up by.
 *
 * returns `null` where the deduction would leave nothing, and this is the one withholding
 * `estimateFee` above does not share — see `isPriceable`. at a gift smaller than the flat charge
 * the row would state a fee larger than the gift and an org receiving a negative amount, and no
 * figure at all is the honest reading of a price the gift cannot carry. the same gift still grosses
 * up, so the covered reading of the row keeps its figure where this one has none.
 */
export function estimateDeductedFee(
	amountMinor: number,
	rule: FeeRule | undefined
): DeductedFee | null {
	if (!isPriceable(amountMinor, rule)) return null;

	// fixed point for the reason `SCALE` above gives: the rate is exact at six decimal places and a
	// binary-float product of it is not, so the half that decides the rounding has to be a real one.
	if (!Number.isSafeInteger(amountMinor)) return null;
	const proportional = BigInt(amountMinor) * scaled(rule.percent);
	const cap = rule.capMinor === undefined ? proportional : scaled(rule.capMinor);
	const exact = (proportional < cap ? proportional : cap) + scaled(rule.fixedMinor);
	// a stepped rule rounds the exact fee up: nearest first would pull $100.00012 down onto a step.
	const feeMinor =
		rule.roundUpMinor === undefined
			? Number((exact + ONE / BigInt(2)) / ONE)
			: roundUp(ceilDivide(exact, ONE), rule.roundUpMinor);
	if (feeMinor >= amountMinor) return null;
	return { feeMinor, netMinor: amountMinor - feeMinor };
}

/**
 * whether the server's own numbers can be charged and stated at all.
 *
 * every screen that states a total is a claim about the money, and nothing downstream compares
 * that total against the intent again — so a garbled response would put a number in front of the
 * donor that the charge does not hold. A quote that fails this is a failure the donor is told
 * about rather than one that is rendered.
 *
 * `totalMinor >= amountMinor` is the one cross-field rule, and it is about what the donor is
 * charged: covering the fee adds to the gift and declining leaves it alone, so no fee arrangement
 * produces a total below it. what the org receives is a different quantity and this says nothing
 * about it — see the note on the gross-up above.
 */
export function quoteIsUsable(quote: Quote, amountMinor: number): boolean {
	if (typeof quote.paymentToken !== 'string' || quote.paymentToken.length === 0) return false;
	if (!Number.isSafeInteger(quote.feeMinor) || quote.feeMinor < 0) return false;
	if (!Number.isSafeInteger(quote.totalMinor) || quote.totalMinor <= 0) return false;
	return quote.totalMinor >= amountMinor;
}

/** `Deposit.coinAmount`'s own shape (./v1.ts): a canonical positive decimal, never a number. */
const COIN_AMOUNT = /^(0|[1-9]\d*)(\.\d*[1-9])?$/;

/**
 * whether a `crypto` quote carries an address a donor can be told to send to, on top of
 * `quoteIsUsable` above.
 *
 * the address screen states every one of these fields as an instruction and the donor acts on it
 * from their own wallet, where nothing checks it again: a blank address or a figure that is not a
 * decimal is money sent somewhere nobody watches. a send-by that is not a date is refused for the
 * same reason, because it is when the screen withdraws the address. the QR is not among them — a
 * QR that cannot be drawn leaves the address to be copied, which is the same instruction.
 */
export function depositIsUsable(quote: Quote): boolean {
	const deposit = quote.deposit;
	if (typeof deposit !== 'object' || deposit === null) return false;
	const text = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;
	if (!text(deposit.address) || !text(deposit.coin) || !text(deposit.network)) return false;
	if (deposit.memo !== null && !text(deposit.memo)) return false;
	const { coinAmount } = deposit;
	if (typeof coinAmount !== 'string' || !COIN_AMOUNT.test(coinAmount) || coinAmount === '0') {
		return false;
	}
	return typeof deposit.validUntil === 'string' && Number.isFinite(Date.parse(deposit.validUntil));
}

/**
 * the three things a reconciliation can be saying about the total.
 *
 * `unestimated` is not `as_estimated`. Where the donor declined to cover the fee, or the rule was
 * unusable, they were shown no number to agree with — calling that "as estimated" is a claim
 * about a screen that never rendered. Three kinds, so the copy can be honest in all three cases.
 *
 * only `adjusted` reaches a screen. the correction screen exists exactly where the figure moved
 * (`confirm` in ./checkout.machine.ts), and the other two are what "charge straight through"
 * is made of — so their labels below are carried and never said.
 */
export const RECONCILIATION_KINDS = ['as_estimated', 'adjusted', 'unestimated'] as const;
export type ReconciliationKind = (typeof RECONCILIATION_KINDS)[number];

/**
 * what each outcome is called, in words.
 *
 * keyed by `ReconciliationKind` rather than `string`, so a fourth kind is a type error here
 * rather than silence on the one screen whose job is to state the money. `adjusted` is the one in
 * use today, spoken by the correction screen's announcement and drawn nowhere (./views.ts); the
 * other two are kept because a kind without a sentence is a kind nobody can put into words. none
 * names the control the donor pressed: on a wallet rail that is the wallet's own button, not
 * Donate, so the sentences speak of the total alone.
 */
export const RECONCILIATION_LABELS: Record<ReconciliationKind, string> = {
	as_estimated: 'This is the total you were shown.',
	adjusted: 'The total changed from the one you were shown.',
	unestimated: 'This is the total you will be charged.'
};

/**
 * the figure the donor was last shown, measured against the server's authority.
 *
 * `shownTotalMinor` is what was on the control the donor pressed, which is not the same thing as
 * "there was an estimate": for any donor who declined to cover the fee, and on any rail the
 * config publishes no rule for, there is no estimate and the gift itself is the figure on the
 * button. Both are ordinary, so a rule that keyed off the estimate's existence would send those
 * gifts to a correction screen with nothing on it to correct.
 *
 * `deltaMinor` is signed. a total that fell and a total that rose are both adjustments and
 * both owe the donor a sentence, but they are not the same news, and an absolute delta renders
 * them identically.
 *
 * `totalMinor` is on every member deliberately: whatever the reconciliation says, the screen
 * needs the number to charge, and a caller that had to unwrap the union to find it would end
 * up defaulting one of the branches.
 */
export type Reconciliation =
	| { readonly kind: 'as_estimated'; readonly totalMinor: number }
	| {
			readonly kind: 'adjusted';
			readonly shownTotalMinor: number;
			readonly totalMinor: number;
			readonly deltaMinor: number;
	  }
	| { readonly kind: 'unestimated'; readonly totalMinor: number };

/**
 * the one member a screen is drawn for, named so a projection can require it.
 *
 * the correction screen renders `adjusted` and nothing else, so the step that carries a
 * reconciliation carries this rather than the union — which is what stops a layout rendering the
 * correction copy over a figure that never moved.
 */
export type AdjustedReconciliation = Extract<Reconciliation, { readonly kind: 'adjusted' }>;

/**
 * compares what the donor was shown against what they will be charged.
 *
 * `shownTotalMinor` decides the kind, and `estimate` decides only which of the two agreeing kinds
 * is named. That split is the whole rule: nobody is charged a figure they were not shown, and a
 * deployment that shows no fee at all is not thereby a deployment that corrects every gift.
 *
 * takes a `null` estimate as a first-class input rather than making the caller branch: "there was
 * no estimate" is one of the three answers this function exists to give, and pushing it back to
 * the machine is how a `?? 0` ends up comparing a real total against a fabricated zero.
 */
export function reconcile(
	estimate: FeeEstimate | null,
	authority: { readonly feeMinor: number; readonly totalMinor: number },
	shownTotalMinor: number
): Reconciliation {
	if (authority.totalMinor !== shownTotalMinor) {
		return {
			kind: 'adjusted',
			shownTotalMinor,
			totalMinor: authority.totalMinor,
			deltaMinor: authority.totalMinor - shownTotalMinor
		};
	}
	return estimate === null
		? { kind: 'unestimated', totalMinor: authority.totalMinor }
		: { kind: 'as_estimated', totalMinor: authority.totalMinor };
}
