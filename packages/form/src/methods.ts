// the ways to pay as the first step offers them: the drawer's rows, what each costs beside card, the
// trigger that opens the drawer, and the words of the step's button.
//
// pure, with no DOM, so what the flow decides (`connect` in ./connect.ts) is handed to these words
// and ./views.ts draws them. which rails are offered at all is the flow's (`methodIsPickable` in
// ./checkout.machine.ts); a rail the picked currency does not take is still listed here, refused.

import {
	type AmountBounds,
	boundsIn,
	currencyName,
	giftCurrency,
	methodInCurrency,
	type MethodCurrencyRefusal
} from './currency';
import { estimateFee, feeRuleIn } from './fee';
import { formatMinor, oneMajorUnit } from './money';
import {
	type FormConfig,
	type FormCurrency,
	PAYMENT_METHOD_LABELS,
	type PaymentMethod
} from './v1';

/** what a rail costs the donor beside card: less, more, or nothing at all. */
export type MethodCost = { readonly kind: 'saves' | 'more' | 'none'; readonly words: string };

/**
 * one row of the drawer. `name` is the row's accessible name, which carries the refusal where there
 * is one; `tag` is the short word drawn at its end in that case.
 */
export type MethodRow = {
	readonly method: PaymentMethod;
	readonly label: string;
	readonly name: string;
	readonly picked: boolean;
	readonly refusal: MethodCurrencyRefusal | null;
	readonly tag: string | null;
	readonly cost: MethodCost | null;
};

/**
 * the drawer's heading, and the trigger's words. one rail is picked from the drawer, so both are
 * singular, and the trigger says what it does beside the rail the button already continues with.
 */
export const DRAWER_TITLE = 'Choose payment method';
export const TRIGGER_LABEL = 'Choose another payment method';

/**
 * the words a refused row adds to its name, and the tag drawn at its end in sentence case, which
 * the tag's sheet sets in capitals (./registry/styles/option-row-css.usage.md).
 */
function refusalWords(
	reason: MethodCurrencyRefusal,
	code: string,
	locale: string
): { readonly name: string; readonly tag: string } {
	return reason === 'usd_only'
		? { name: 'US dollars only', tag: 'USD only' }
		: { name: `not in ${currencyName(code, locale)}`, tag: `Not in ${code}` };
}

/** what the first step stands on when the drawer lists its rows. */
export type MethodStanding = {
	/** the rails the drawer lists, in the order its rows take. */
	readonly offered: readonly PaymentMethod[];
	readonly picked: PaymentMethod | undefined;
	/** the currency picked on the pill. */
	readonly currency: FormCurrency;
	/** the gift of money on the draft, absent before there is one. */
	readonly amountMinor: number | undefined;
	readonly coversFee: boolean;
};

/** what a row is worded and priced from. */
type RowConfig = Pick<FormConfig, 'currencies' | 'locale'> & AmountBounds;

export function methodRows(config: RowConfig, standing: MethodStanding): readonly MethodRow[] {
	return standing.offered.map((method) => {
		const label = PAYMENT_METHOD_LABELS[method];
		const taken = methodInCurrency(method, standing.currency);
		const refusal = taken.ok ? null : taken.reason;
		const words =
			refusal === null ? null : refusalWords(refusal, standing.currency.code, config.locale);
		return {
			method,
			label,
			name: words === null ? label : `${label}, ${words.name}`,
			picked: method === standing.picked,
			refusal,
			tag: words?.tag ?? null,
			cost: refusal === null ? costBesideCard(config, standing, method) : null
		};
	});
}

/**
 * what `method` costs the donor beside card at the amount on the draft, priced at the currency's
 * rules: "No fee" where its rule takes nothing and card's takes something, and otherwise the
 * difference in the fee the donor covers. a donor who does not cover the fee pays the gift on every
 * rail, and one whose drawer lists no card has nothing to set it beside, so no difference is stated
 * then. `null` where there is nothing to state.
 *
 * a difference is stated only from the floor up (`worthStating` below): under it the rail changes
 * what the donor pays by nothing they would weigh, and a row saying so in pennies is a sum stated
 * because it could be. "No fee" is not a sum and is not held to the floor: it is a fact about the
 * rail at every gift size.
 */
function costBesideCard(
	config: RowConfig,
	standing: MethodStanding,
	method: PaymentMethod
): MethodCost | null {
	const { amountMinor, currency } = standing;
	if (method === 'card' || amountMinor === undefined) return null;
	const fee = (rail: PaymentMethod) =>
		estimateFee(amountMinor, feeRuleIn(config.currencies, currency.code, rail))?.feeMinor ?? null;
	const own = fee(method);
	const card = fee('card');
	if (own === null || card === null || own === card) return null;
	if (own === 0) return { kind: 'none', words: 'No fee' };
	if (!standing.coversFee || !standing.offered.includes('card')) return null;
	const difference = Math.abs(own - card);
	if (difference < worthStating(config, currency)) return null;
	const money = formatMinor(difference, config.locale, currency);
	return own < card
		? { kind: 'saves', words: `Saves ${money}` }
		: { kind: 'more', words: `${money} more` };
}

/**
 * the smallest difference stated in `currency`: one major unit of the deployment's own, scaled to
 * any other currency by its smallest gift over the own one's, so a form in US dollars does not
 * state a difference of one yen.
 */
function worthStating(config: RowConfig, currency: FormCurrency): number {
	const own = giftCurrency(config);
	const smallest = (of: FormCurrency) => boundsIn(config, of).minAmountMinor;
	return oneMajorUnit(config.locale, own) * (smallest(currency) / smallest(own));
}

/**
 * the trigger under the step's button: its words, its accessible name naming every other rail the
 * drawer takes, and the marks its stack draws. `null` where there is one row alone.
 */
export type MethodTrigger = {
	readonly label: typeof TRIGGER_LABEL;
	readonly name: string;
	/** the rails whose mark the stack draws, in the rows' order. */
	readonly marks: readonly PaymentMethod[];
	/** the count drawn after them, 0 for none. */
	readonly more: number;
};

/** how many marks the stack draws before it counts the rest. */
const MARKS_SHOWN = 4;

export function methodTrigger(rows: readonly MethodRow[]): MethodTrigger | null {
	const others = rows.filter((row) => !row.picked && row.refusal === null);
	if (rows.length < 2) return null;
	// one other rail is named by the words alone: a stack of one says nothing the name does not.
	// every available method keeps its drawer order, the ones drawn with a glyph included.
	const every = others.length < 2 ? [] : others.map((row) => row.method);
	// four marks fit beside the words; past that three are drawn and the count stands for the rest.
	const marks = every.length <= MARKS_SHOWN ? every : every.slice(0, MARKS_SHOWN - 1);
	return {
		label: TRIGGER_LABEL,
		// every other row refused leaves no rail to list, and the drawer still opens on the refusals.
		name:
			others.length === 0
				? TRIGGER_LABEL
				: `${TRIGGER_LABEL}: ${others.map((row) => row.label).join(', ')}`,
		marks,
		more: every.length <= MARKS_SHOWN ? 0 : others.length - marks.length
	};
}

/** each rail as the step's button names it, in the middle of a sentence. */
const CONTINUE_NAMES: Readonly<Record<PaymentMethod, string>> = {
	card: 'card',
	ach: 'bank account',
	apple_pay: 'Apple Pay',
	google_pay: 'Google Pay',
	paypal: 'PayPal',
	venmo: 'Venmo',
	daf: 'donor-advised fund',
	crypto: 'crypto',
	stock: 'stocks',
	ira_qcd: 'IRA (QCD)'
};

/** the first step's button: "Continue with card". */
export function continueLabel(method: PaymentMethod): string {
	return `Continue with ${CONTINUE_NAMES[method]}`;
}

/** the review step's words once the processor rules `from` out and the gift stands on `to` instead. */
export function movedWords(from: PaymentMethod, to: PaymentMethod): string {
	return `${PAYMENT_METHOD_LABELS[from]} isn’t available for this gift. We selected ${PAYMENT_METHOD_LABELS[to]} instead.`;
}

/** the gifts a rail makes, in the middle of a sentence: "Venmo gifts". */
export function railGifts(method: PaymentMethod): string {
	return `${CONTINUE_NAMES[method]} gifts`;
}
