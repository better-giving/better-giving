// what the donor has decided, in the two shapes the flow needs: the draft a screen is still
// filling in, and the completed value every later state is allowed to assume.
//
// the pair is the load-bearing idea in this whole directory. the flow's steps are meant to
// read as:
//
//   type State =
//     | { step: 'amount';  fv?: FormValue }
//     | { step: 'details'; fv:  FormValue }   // fv is required here, by construction
//
// a step is a variant that carries its value, so an unreachable step cannot hold stale data.
// that promise is only true if there is exactly one place a draft becomes a value and it
// refuses everything that is not one — otherwise `give` holds an `fv` that the type says is
// complete and that is half-filled in fact, which is worse than an optional one because
// nothing checks it. `completeAmount` is that place, and ./connect.ts is where the projection
// is built on top of it.
//
// the details step has its own completion and its own type because the value carried into it is
// the amount decision; the donor fields are collected once the donor is already there. folding
// both into one `FormValue` would make entering `details` require an email nobody has typed yet,
// and the only way to satisfy that is a placeholder — which is the stale data this design avoids,
// arriving through the front door.
//
// the validation is shallow on purpose and none of it is a security control: `/api/v1`
// re-checks the amount bounds server-side against the form record and never trusts the posted
// amount. what these functions buy is a donor not watching a submit fail for a reason the
// screen already had in hand. anything stricter starts refusing real donors, on someone else's
// website, where nobody will ever tell us.
//
// imports the contract and the rail partition in ./embed/rails.ts, and nothing else — no framework,
// no DOM, no Stripe.
//
// the predicates stay ./connect.ts's to call: a renderer reaching for `completeAmount` here would be
// re-answering a question the projection has already answered for it, which is the second copy the
// pair above exists to prevent.

import {
	isUsStateCode,
	matchCountryName,
	MAX_CITY,
	MAX_POSTAL_CODE,
	MAX_STATE,
	MAX_STREET,
	UNITED_STATES
} from './address';
import { type AmountBounds, boundsIn, currencyGivenIn, methodInCurrency } from './currency';
import {
	WALLET_METHODS,
	type FormConfig,
	type FormCurrency,
	type Frequency,
	type PaymentMethod,
	type TributeKind,
	type WalletMethod
} from './v1';
import { isChariotRail } from './embed/rails';

/**
 * the amount screen mid-edit: every field optional, because every one of them is.
 *
 * a draft is not a partial form value, and is deliberately its own type rather than
 * `Partial<FormValue>`. the two diverge the moment a field is held differently while being
 * typed than once it is settled — the "Other" box holds text before it holds an amount — and a
 * `Partial<>` alias would make that divergence a breaking change to `FormValue`.
 */
export type AmountDraft = {
	readonly amountMinor?: number | undefined;
	readonly frequency?: Frequency | undefined;
	/**
	 * the note, and whether the donor asked to write one at all.
	 *
	 * absent and empty are two different answers here, and the difference is the whole of what the
	 * screen's disclosure means: absent is a donor who never opened the note, `''` is one who opened
	 * it and has written nothing yet. that is why the intent rides on this field rather than on a
	 * second boolean beside it — two fields for one decision can disagree, and the pair whose
	 * disagreement matters is exactly the one nothing would check.
	 *
	 * so a note is required from the moment it is asked for, and `missingAmountDecisions` below is
	 * where that is said. a renderer never reads its own checkbox to find out: the disclosure is
	 * opened by whether this field is present, which keeps which control is marked the flow's answer
	 * (./views.ts).
	 */
	readonly note?: string | undefined;
	/**
	 * whether the donor asked to show the note on the organisation's page, and under what name.
	 *
	 * absent is a private note, which is every note until the donor ticks otherwise. one field for
	 * the two ticks rather than two booleans, for `note`'s reason above: anonymous without shown is a
	 * pair that could disagree, and this shape cannot hold it. the machine drops it whenever `note`
	 * goes (./checkout.machine.ts), so it is never present on a draft without a note.
	 */
	readonly noteShown?: NoteShown | undefined;
	/**
	 * the gift given for someone else, and whether the donor asked to dedicate one at all.
	 *
	 * exactly `note`'s distinction one level down, and for its reason: absent is a donor who never
	 * opened the tribute, and a present shape is one who did and still owes what is inside it. the
	 * intent rides on this field rather than on a boolean beside it, so the disclosure the renderer
	 * opens and the decisions `missingAmountDecisions` holds a press to are one answer.
	 *
	 * every box inside is a string the moment it is present — `OPENED_TRIBUTE` below is what the
	 * disclosure opens with — so nothing here has a second absent state to sort out. `kind` is
	 * seeded rather than left undecided because the control that carries it is a two-member choice
	 * with no unset reading: a select drawn on `honor` while the draft held nothing would be the
	 * screen and the flow saying different things about the same gift.
	 */
	readonly tribute?: TributeDraft | undefined;
	/**
	 * which of the form's causes the donor picked, absent while they have picked none.
	 *
	 * absent and picked are not the two answers `note` above draws its distinction between: there is
	 * nothing here for a donor to open, and the control is drawn from the moment the step is
	 * (./views.ts). so an absent id is the option the select is resting on — the gift going where it
	 * is needed most — and never a question nobody has reached yet, which is why it is not a decision
	 * `missingAmountDecisions` below can refuse a press for.
	 */
	readonly programId?: string | undefined;
	/**
	 * what the donor gives, absent until they pick it from the unit panel or the drawer, or the step
	 * opens on a coin or stock (`openingDraft` in ./checkout.machine.ts). absent is money, as
	 * `{ kind: 'currency' }` is, in the currency `currency` below gives.
	 */
	readonly unit?: GiftUnit | undefined;
	/**
	 * a coin amount or share count as the donor typed it, read only while `unit` is a coin or a
	 * stock. text rather than a number: a coin carries more precision than a double keeps
	 * (`Deposit.coinAmount` in ./v1.ts), and a share count is decimal text on the wire
	 * (`StockPledgeRequest.shares`).
	 */
	readonly quantity?: string | undefined;
	/**
	 * the `FormCurrency.code` the donor picked on the pill, absent while they give in the one the form
	 * opens on (`openingCurrency` in ./currency.ts).
	 */
	readonly currency?: string | undefined;
	/**
	 * the rail the donor picked from the first step's drawer or its pill, absent while they stand on
	 * the one the step opened or rests on (`pickedMethod` in ./checkout.machine.ts). a currency that
	 * rail does not take sets it too, and so do a repeating gift made one-time and a rail ruled out
	 * (`SET_CURRENCY`, `MAKE_ONE_TIME` and `RULE_OUT` there). kept from that step to the review step,
	 * and the details step writes nothing here.
	 */
	readonly method?: PaymentMethod | undefined;
	/**
	 * the cadence the gift stood on when the donor picked a rail that is not taken at it
	 * (`draftOnMethod` in ./checkout.machine.ts). the next pick of a rail that is taken at it puts it
	 * back.
	 */
	readonly displacedCadence?: Frequency | undefined;
};

/**
 * the rails that take no repeating gift: Venmo has no subscription session (`venmoIsOffered` in
 * ./checkout.machine.ts), a fund's grant and both pledge rails are one-time, and a coin is sent once.
 */
export const ONE_TIME_RAILS: readonly PaymentMethod[] = [
	'venmo',
	'daf',
	'crypto',
	'stock',
	'ira_qcd'
];

/** how often a gift may be made on `method`, on a form that serves it. */
export function frequenciesOn(
	config: Pick<FormConfig, 'frequencies' | 'methodFrequencies'>,
	method: PaymentMethod
): readonly Frequency[] {
	const own = config.methodFrequencies?.[method] ?? config.frequencies;
	return own.filter(
		(frequency) =>
			config.frequencies.includes(frequency) &&
			(frequency === 'one_time' || !ONE_TIME_RAILS.includes(method))
	);
}

/**
 * the gifts a payment surface says this donor cannot make, as the cadences each rail is not taken at:
 * Venmo outside the US, or PayPal where it will not start a subscription for this buyer.
 */
export type RuledOut = Readonly<Partial<Record<PaymentMethod, readonly Frequency[]>>>;

/**
 * `config` with `ruledOut` taken off how often each rail may be given on, so everything reading
 * `frequenciesOn` passes over a gift the donor cannot make. a rail left with no cadence stays on
 * `paymentMethods` and is offered nowhere.
 */
export function withoutRuledOut(config: FormConfig, ruledOut: RuledOut): FormConfig {
	const left = Object.fromEntries(
		config.paymentMethods.map((method) => [
			method,
			frequenciesOn(config, method).filter((frequency) => !ruledOut[method]?.includes(frequency))
		])
	);
	return { ...config, methodFrequencies: left };
}

/**
 * the rail the first step stands on before the donor picks one: the first the form serves that takes
 * a gift at `frequency` in `currency`, a coin or stock only where the step offers one (`inKind`). a
 * wallet is passed over for any other rail, since only a device that has it can pay with it. where no
 * rail takes the currency at that cadence it is the first that takes the cadence.
 */
export function restingRail(
	config: Pick<FormConfig, 'paymentMethods' | 'frequencies' | 'methodFrequencies'>,
	frequency: Frequency | undefined,
	inKind: { readonly coin: boolean; readonly stock: boolean },
	currency: FormCurrency
): PaymentMethod | undefined {
	const atCadence = config.paymentMethods.filter((method) => {
		if (!frequenciesOn(config, method).includes(frequency ?? 'one_time')) return false;
		if (method === 'crypto') return inKind.coin;
		return method === 'stock' ? inKind.stock : true;
	});
	const inCurrency = atCadence.filter((method) => methodInCurrency(method, currency).ok);
	const takes = inCurrency.length > 0 ? inCurrency : atCadence;
	return takes.find((method) => method !== 'apple_pay' && method !== 'google_pay') ?? takes[0];
}

/**
 * whether the gift may be moved to `frequency`: any while the donor has picked no rail, since the step
 * then moves off the one it rests on, and otherwise what the picked one takes.
 */
export function cadenceIsOpen(
	config: Pick<FormConfig, 'frequencies' | 'methodFrequencies'>,
	{ method }: Pick<AmountDraft, 'method'>,
	frequency: Frequency
): boolean {
	return method === undefined || frequenciesOn(config, method).includes(frequency);
}

/**
 * what a gift is given in: money (`AmountDraft.currency` says which), a coin as `PayableCoin.coin`
 * names it, or shares of a ticker as `GET /api/v1/forms/:id/tickers` names it
 * (`StockPledgeRequest.ticker` in ./v1.ts).
 */
export type GiftUnit =
	| { readonly kind: 'currency' }
	| { readonly kind: 'coin'; readonly coin: string }
	| {
			readonly kind: 'stock';
			readonly ticker: string;
			/** one share's price in US cents as the ticker search answered it (`TickerMatch`), where it did. */
			readonly priceMinor?: number;
	  };

/**
 * a unit other than the currency, which makes the gift one-time with no payment method to choose: a
 * coin or stock is on its own rail.
 */
export function isInKind(
	unit: GiftUnit | undefined
): unit is Exclude<GiftUnit, { kind: 'currency' }> {
	return unit !== undefined && unit.kind !== 'currency';
}

/** how a shown note is signed: the donor's first name and last initial, or "Anonymous". */
export type NoteShown = 'named' | 'anonymous';

/**
 * the tribute block mid-edit: five boxes, each holding whatever is in it.
 *
 * the notify fields are optional and blank is a real answer — a donor who asked for nobody to be
 * told, or who wrote no personal message. that is why they are `''` here rather than absent: there
 * is nothing for a donor to open, so there is no second state for a presence to carry.
 */
export type TributeDraft = {
	readonly kind: TributeKind;
	readonly honoree: string;
	readonly notifyName: string;
	readonly notifyEmail: string;
	readonly notifyMessage: string;
};

/**
 * what the disclosure opens with, and the one place the seeded kind is written.
 *
 * `honor` rather than a placeholder option nobody picked: the control is a two-member choice and
 * the words on it are what a donor reads before they type the name beside it, so a third reading
 * would be an empty select above a required name — a decision the card asks for twice.
 */
export const OPENED_TRIBUTE: TributeDraft = {
	kind: 'honor',
	honoree: '',
	notifyName: '',
	notifyEmail: '',
	notifyMessage: ''
};

/**
 * a gift given for someone else, settled.
 *
 * `notify` is one object or `null`, and that shape is the whole reason this is nested where the
 * wire it rides on is flat: there is no value of this type carrying a name and no address, or a
 * message with nobody to tell, so the pairing the endpoint enforces stops being a rule anybody
 * downstream has to remember. the same nesting `ParsedQuoteRequest.tribute` has on the server, at
 * the other end of five flat fields.
 */
export type Tribute = {
	readonly kind: TributeKind;
	readonly honoree: string;
	readonly notify: {
		readonly name: string;
		readonly email: string;
		readonly message: string | null;
	} | null;
};

/**
 * the settled amount decision — required from the details step onward, which is what makes an
 * unreachable step unable to hold stale data.
 *
 * `note` is omitted when blank rather than emptied: it rides to a payment-initiating endpoint,
 * and an empty string is a value something stores while an absent key is not. a note lands on
 * the donation row with a hard length cap, and **never** in `ledger_entry` — the ledger is
 * append-only, so donor-authored free text written there could never be redacted.
 */
export type FormValue = {
	readonly amountMinor: number;
	readonly frequency: Frequency;
	readonly note?: string;
	/** present only beside `note`, and absent on a private one (`AmountDraft.noteShown` above). */
	readonly noteShown?: NoteShown;
	/**
	 * the cause the gift is credited to, and `null` where the donor chose none.
	 *
	 * required and nullable where `note` above is optional, because it is not the same kind of field:
	 * a donor who chose nothing has answered the question the select asks — where it is needed most —
	 * and an optional key would put that answer and a form that never asked down one path for every
	 * reader to sort out again. what the wire does with it is the other half of the same distinction:
	 * `null` sends no `programId` at all (`quoteRequest` in ./checkout.machine.ts), because the
	 * endpoint reads an absent field as exactly that answer.
	 */
	readonly programId: string | null;
	/**
	 * omitted when the donor never opened it, for a reason stronger than the note's.
	 *
	 * an absent `tributeKind` is how the endpoint is told a gift carries no tribute at all
	 * (`parseTribute` in the app's `donations/quote-input.ts`), so an empty shape sent here is not a
	 * blank value it stores — it is a kind on every gift, standing in as the enum's first member.
	 */
	readonly tribute?: Tribute;
	/**
	 * what a gift in kind gives, absent on a gift in the currency. a coin gift's `amountMinor` is the
	 * estimate its quantity was priced at when the donor pressed Continue, which is the gift the
	 * quote is asked for; a stock gift's is 0, since a stock pledge states shares and no amount
	 * (`StockPledgeRequest` in ./v1.ts). both quantities are `canonicalDecimal` text.
	 */
	readonly inKind?:
		| { readonly kind: 'coin'; readonly coin: string; readonly quantity: string }
		| { readonly kind: 'stock'; readonly ticker: string; readonly shares: string };
};

/**
 * decimal text as one canonical positive figure, or `null` where it is not one above zero.
 *
 * digits with an optional `.` fraction, surrounding space ignored, leading zeros of the whole part and
 * trailing zeros of the fraction dropped: ` .0050 ` is `0.005`. no grouping, sign or exponent.
 *
 * a lone comma is a decimal point too, since a phone keypad in a decimal-comma locale offers no `.`
 * (`inputmode="decimal"`): `0,01` is `0.01`. except where it could be a thousands group — three digits
 * behind it after a whole part above zero — because `1,000` read as a decimal is a gift a thousand
 * times smaller than the one typed, so that one is refused.
 */
export function canonicalDecimal(text: string): string | null {
	const trimmed = text.trim();
	const comma = /^(\d*),(\d*)$/.exec(trimmed);
	if (comma !== null && /^\d{3}$/.test(comma[2] ?? '') && /[1-9]/.test(comma[1] ?? '')) return null;
	const match = /^(\d*)(?:[.,](\d*))?$/.exec(trimmed);
	if (match === null) return null;
	const whole = (match[1] ?? '').replace(/^0+(?=\d)/, '');
	const fraction = (match[2] ?? '').replace(/0+$/, '');
	if (whole === '' && fraction === '') return null;
	if (/^0*$/.test(whole) && fraction === '') return null;
	return fraction === '' ? whole : `${whole === '' ? '0' : whole}.${fraction}`;
}

/**
 * the bounds the endpoint holds a stock pledge's `shares` to (`StockPledgeRequest` in ./v1.ts),
 * copied because this package imports nothing from the app.
 */
export const MAX_SHARE_DECIMALS = 6;
export const MAX_SHARES = 10_000_000;

/** a share count the endpoint takes, as canonical text, or `null`. */
export function sharesOf(text: string): string | null {
	const shares = canonicalDecimal(text);
	if (shares === null) return null;
	const [whole = '', fraction = ''] = shares.split('.');
	if (fraction.length > MAX_SHARE_DECIMALS) return null;
	return Number(whole) > MAX_SHARES || (Number(whole) === MAX_SHARES && fraction !== '')
		? null
		: shares;
}

/** the give screen mid-edit. */
export type PayerDraft = {
	readonly method?: PaymentMethod | undefined;
	/**
	 * the coin a `crypto` gift is sent in, as `PayableCoin.coin` names it: the one picked on the first
	 * step, written by the review step's entry on a coin gift and dropped there on any other
	 * (`standOnGift` in ./checkout.machine.ts).
	 */
	readonly coin?: string | undefined;
	/**
	 * the IRA custodian an `ira_qcd` pledge names, as the donor typed it.
	 *
	 * kept whichever rail the donor stands on, so a donor who leaves the IRA (QCD) option and comes
	 * back finds the custodian they typed still in it.
	 */
	readonly custodian?: string | undefined;
	readonly email?: string | undefined;
	readonly firstName?: string | undefined;
	readonly lastName?: string | undefined;
	readonly country?: string | undefined;
	readonly street?: string | undefined;
	readonly city?: string | undefined;
	readonly state?: string | undefined;
	readonly postalCode?: string | undefined;
	readonly coversFee?: boolean | undefined;
	readonly consentedToContact?: boolean | undefined;
};

/**
 * a donor a quote can be minted for.
 *
 * `consentedToContact` is required and defaults to false. pre-ticked consent is not consent
 * under GDPR/UK GDPR, which require an affirmative act, and the liability for getting that
 * wrong lands on the deploying org rather than on us. a `boolean | undefined` here is the
 * shape that lets a `?? true` appear downstream; a required `false` is not.
 */
export type Payer = {
	readonly method: PaymentMethod;
	/** present exactly on a `crypto` payer, which `completePayer` refuses without one. */
	readonly coin?: string;
	/** present exactly on an `ira_qcd` payer, trimmed, which `completePayer` refuses without one. */
	readonly custodian?: string;
	readonly email: string;
	readonly firstName: string;
	readonly lastName: string;
	readonly country?: string;
	readonly street?: string;
	readonly city?: string;
	readonly state?: string;
	readonly postalCode?: string;
	readonly coversFee: boolean;
	readonly consentedToContact: boolean;
};

/**
 * the decisions the amount step can refuse a press for, in the order a donor meets them.
 *
 * `note` is the conditional one: the step asks for it only where the donor asked for it first, and
 * a draft that never opened one is never short of it.
 *
 * `amount` is a gift not chosen or outside the bounds in its currency (`boundsIn` in ./currency.ts),
 * or a coin amount whose estimate is outside them; `quantity` is the one box a coin amount or a share
 * count is typed in, not yet one the gift can be decided at. the two are apart because only the first
 * has a sentence: the bounds are the currency's, and no copy names a quantity that is missing, so a
 * renderer marks that box alone.
 *
 * `limit` is a gift inside the bounds and past the most the picked rail takes in one payment
 * (`mostOn` in ./currency.ts).
 *
 * `cents` is a gift inside the bounds and off the step the rail grants in (`FeeRule.roundUpMinor` in
 * ./v1.ts): a donor-advised fund's window opens on the whole dollars and drops the rest, so the donor
 * would approve less than the review step stated.
 */
export type AmountDecision =
	/** a stock picked with no ticker named yet: the pill is what names one. */
	| 'unit'
	| 'amount'
	| 'limit'
	| 'cents'
	| 'quantity'
	| 'note'
	| 'tribute-honoree'
	| 'tribute-notify-name'
	| 'tribute-notify-email'
	| 'tribute-notify-message';

/**
 * the caps the endpoint holds these boxes to, copied because they cannot be imported.
 *
 * `MAX_NAME` and `MAX_EMAIL` in the app's `src/lib/contacts/input-schema.ts`, and
 * `MAX_TRIBUTE_MESSAGE` in `src/lib/server/donations/quote-input.ts`, are the originals that
 * `parseTribute` measures against; this package imports from nothing in that app, so the numbers
 * are stated here and the comment is the pointer. they are the same limits every other stored name
 * and address in this project carries — 320 is RFC 5321's maximum for an address and the name cap
 * is round-number headroom over any real one.
 *
 * name and email are spent as `maxlength` on the controls (./views.ts), while the optional notify
 * message leaves `maxlength` off so a paste past `MAX_TRIBUTE_MESSAGE` is shown with a live
 * counter and refused on submit instead of silently truncated.
 */
export const MAX_TRIBUTE_NAME = 200;
export const MAX_TRIBUTE_EMAIL = 320;
export const MAX_TRIBUTE_MESSAGE = 250;

/** normalizes CRLF and CR line endings to LF before measuring or settling a tribute message. */
export function normalizeLines(value: string): string {
	return value.replace(/\r\n?/g, '\n');
}

/**
 * which of the amount step's decisions this draft is still missing, in the order they are asked.
 *
 * a set rather than the first one, because a donor who has decided neither is missing both and
 * naming one at a time makes the same press look refused twice. the order is the order the
 * controls appear in, so the first entry is also the control a refused press should land on.
 *
 * this rule is hand-rolled and stays that way: "a preset is selected or a figure inside the
 * bounds was typed" is a decision over two controls at once, which no per-control constraint
 * the platform offers can express. the details step's fields do carry constraints of their own —
 * `required`, `type="email"`, `NAME_PATTERN` below — but which of them a press was refused for
 * is `missingPayerFields`'s answer there too, for the reason written on it.
 *
 * the cadence is not among them and cannot be. a fresh draft opens with one already chosen
 * (`settledDraft` in ./checkout.machine.ts), the control offers no way to un-choose, and every
 * event that writes one carries a cadence the form offers — so there is no draft this
 * function is ever handed that is short of a frequency, and a decision nothing can be missing is
 * not one a press can be refused for. `completeAmount` below still narrows the field, which is a
 * type doing its job rather than a rule anybody reports.
 *
 * `rail` is what the picked rail holds the amount to: the step it grants in and the most it takes, each
 * absent where it has none.
 */
export function missingAmountDecisions(
	draft: AmountDraft,
	config: FormConfig,
	pricedMinor: number | null = null,
	rail: { readonly stepMinor?: number | undefined; readonly mostMinor?: number } = {}
): readonly AmountDecision[] {
	const { stepMinor = 1, mostMinor = Number.POSITIVE_INFINITY } = rail;
	const { note } = draft;
	const missing: AmountDecision[] = [];
	const giftMinor = giftMinorOf(draft, config, pricedMinor);

	if (draft.unit?.kind === 'stock' && draft.unit.ticker.trim() === '') missing.push('unit');
	if (giftMinor === null) {
		// a coin amount with an estimate was priced outside the bounds, which is the currency's refusal.
		const priced =
			draft.unit?.kind === 'coin' &&
			canonicalDecimal(draft.quantity ?? '') !== null &&
			pricedMinor !== null;
		missing.push(isInKind(draft.unit) && !priced ? 'quantity' : 'amount');
	} else if (giftMinor > mostMinor) missing.push('limit');
	else if (giftMinor % stepMinor !== 0) missing.push('cents');
	// trimmed, because that is what `completeAmount` carries: a note of spaces reaches the endpoint
	// as nothing at all, so accepting it here would be a press refused nowhere and a note nobody
	// sent. an absent note is a donor who asked for none and is short of nothing.
	if (note !== undefined && note.trim().length === 0) missing.push('note');
	missing.push(...missingTributeDecisions(draft.tribute));
	return missing;
}

/**
 * the gift in minor units this draft decides, or `null` while its amount is not decided.
 *
 * in a currency it is the amount chosen, within the bounds on it there. a coin's is `pricedMinor`, the
 * estimate of its typed quantity, held to the same bounds the endpoint re-reads, so a quantity with no
 * estimate is an amount not yet decided. a stock gift states shares and no amount, so its figure is 0
 * once the share count is one the endpoint takes.
 */
function giftMinorOf(
	draft: AmountDraft,
	config: FormConfig,
	pricedMinor: number | null
): number | null {
	const { unit } = draft;
	if (unit?.kind === 'stock') return sharesOf(draft.quantity ?? '') === null ? null : 0;
	const amountMinor =
		unit?.kind === 'coin'
			? canonicalDecimal(draft.quantity ?? '') === null
				? null
				: pricedMinor
			: draft.amountMinor;
	if (amountMinor === undefined || amountMinor === null) return null;
	const bounds = boundsIn(config, currencyGivenIn(config, draft));
	return isWithinBounds(amountMinor, bounds) ? amountMinor : null;
}

/** a whole figure in minor units inside a currency's bounds, which the endpoint re-reads. */
export function isWithinBounds(minor: number, bounds: AmountBounds): boolean {
	return (
		Number.isInteger(minor) && minor >= bounds.minAmountMinor && minor <= bounds.maxAmountMinor
	);
}

/**
 * which of the tribute's boxes a press would still be refused for, in the order they are laid out.
 *
 * its own function because the pairing below is the whole of what this block adds, and it is the
 * rule the endpoint states in two directions: a kind requires an honoree, and the person to tell
 * needs a name and an address together or neither of them. an unopened tribute is short of nothing.
 *
 * both notify boxes blank is a donor who asked for nobody to be told, and it is the case this
 * exists to let through — the pairing refuses the half-filled state and never the empty one.
 */
function missingTributeDecisions(tribute: TributeDraft | undefined): readonly AmountDecision[] {
	if (tribute === undefined) return [];
	const missing: AmountDecision[] = [];

	// trimmed for the note's reason: a name of spaces reaches the endpoint as nothing at all, so
	// accepting it is a press refused nowhere and a tribute that names nobody.
	if (tribute.honoree.trim().length === 0) missing.push('tribute-honoree');

	const name = tribute.notifyName.trim();
	const email = tribute.notifyEmail.trim();
	const message = normalizeLines(tribute.notifyMessage);
	if (name !== '' || email !== '' || message.trim() !== '') {
		if (name === '') missing.push('tribute-notify-name');
		// the address is held to the same shallow rule the payer's own is, and for the extra reason
		// stated at the wire: it belongs to somebody who never gave it to us, so a bounce on it is
		// scored against the domain every receipt also leaves from.
		if (!looksLikeAnAddress(email)) missing.push('tribute-notify-email');
	}
	if (message.length > MAX_TRIBUTE_MESSAGE) missing.push('tribute-notify-message');
	return missing;
}

/**
 * the draft as a value, or `null` when the donor is not finished.
 *
 * `null` rather than an error list, because this is a guard rather than a validator. what is
 * still missing is a separate question with a separate answer above, so the guard and the
 * sentence a screen renders cannot come apart: a press this refuses always has something for
 * `missingAmountDecisions` to name.
 *
 * the `frequency === undefined` half of the narrowing below is the one exception and is not a
 * refusal anybody reports: the cadence is settled before a donor reaches this step and is not a
 * decision the set above carries, so this is the type being satisfied rather than a press being
 * turned away. it is unreachable in the same sense and for the same reason.
 */
export function completeAmount(
	draft: AmountDraft,
	config: FormConfig,
	pricedMinor: number | null = null
): FormValue | null {
	if (missingAmountDecisions(draft, config, pricedMinor).length > 0) return null;
	const amountMinor = giftMinorOf(draft, config, pricedMinor);
	const { frequency } = draft;
	if (amountMinor === null || frequency === undefined) return null;

	const note = (draft.note ?? '').trim();
	const tribute = settledTribute(draft.tribute);
	const inKind = inKindOf(draft);
	return {
		amountMinor,
		frequency,
		programId: draft.programId ?? null,
		...(note.length > 0 ? { note } : {}),
		...(note.length > 0 && draft.noteShown !== undefined ? { noteShown: draft.noteShown } : {}),
		...(tribute === null ? {} : { tribute }),
		...(inKind === null ? {} : { inKind })
	};
}

/** a decided draft's gift in kind, reached only past `missingAmountDecisions`. */
function inKindOf(draft: AmountDraft): NonNullable<FormValue['inKind']> | null {
	const { unit } = draft;
	const quantity = draft.quantity ?? '';
	if (unit?.kind === 'coin') {
		const canonical = canonicalDecimal(quantity);
		return canonical === null ? null : { kind: 'coin', coin: unit.coin, quantity: canonical };
	}
	if (unit?.kind === 'stock') {
		const shares = sharesOf(quantity);
		return shares === null ? null : { kind: 'stock', ticker: unit.ticker, shares };
	}
	return null;
}

/**
 * the tribute draft as the value that rides to the endpoint, or `null` when there is none.
 *
 * reached only past `missingAmountDecisions`, so every box it reads has already been held to its
 * rule — which is what lets it assemble rather than re-decide. the pairing is answered by the shape
 * it returns: both notify boxes blank is `notify: null`, and there is no third case left.
 */
function settledTribute(draft: TributeDraft | undefined): Tribute | null {
	if (draft === undefined) return null;
	const honoree = draft.honoree.trim();
	const name = draft.notifyName.trim();
	const email = draft.notifyEmail.trim();
	const message = normalizeLines(draft.notifyMessage).trim();
	return {
		kind: draft.kind,
		honoree,
		notify:
			name === '' || email === '' ? null : { name, email, message: message === '' ? null : message }
	};
}

/**
 * what the donor is taken to have answered before they answer.
 *
 * the fee line is opt-out: it is covered when the receipt first renders and the donor's own
 * answer replaces this the moment they give one.
 */
export const DEFAULT_COVERS_FEE = true;

/**
 * whether this draft covers the fee.
 *
 * the one place the default lives, and the reason it is a function over a one-line `??`. the
 * figure on the fee row, the state of the control that changes it, the estimate and the payer a
 * quote is minted from are four readings of one decision — a bare `draft.coversFee ?? true` at
 * any of them is a second copy of the default, and two copies are one edit away from a donor
 * charged a fee the control beside it says they declined.
 */
export function payerCoversFee(draft: PayerDraft): boolean {
	return draft.coversFee ?? DEFAULT_COVERS_FEE;
}

/** whether a rail's own sheet is the consent moment, which is what excludes it from the fields below. */
export function isWalletMethod(method: PaymentMethod): method is WalletMethod {
	const wallets: readonly PaymentMethod[] = WALLET_METHODS;
	return wallets.includes(method);
}

/**
 * whether the rail the payment surface reported is one the Donate control may charge.
 *
 * the half of `completePayer` that no typed field can answer and no renderer can see: the
 * provider's fields are in a frame on its own origin, so "the donor has not finished the card"
 * reaches this form only as an absent or unusable method. a screen that could not tell that
 * apart from a missing email is a screen that names the wrong thing on a refused press, which
 * is why it is a question of its own rather than a clause inside the constructor below.
 *
 * the config's own list is the whole test, wallets included. a wallet reaches here because the
 * donor picked it as an option in the provider's box and the sheet it opens is opened by the
 * confirmation rather than by this press — so the rail is chargeable in exactly the sense every
 * other member of that list is, and `chosenRail` in ./embed/stripe.ts is what guarantees nothing
 * outside the list can be reported in the first place.
 */
export function methodIsChargeable(draft: PayerDraft, config: FormConfig): boolean {
	const { method } = draft;
	return method !== undefined && config.paymentMethods.includes(method);
}

/** the fields the details step asks for, in the order they sit on the card. */
export type PayerField =
	| 'email'
	| 'firstName'
	| 'lastName'
	| 'country'
	| 'street'
	| 'city'
	| 'state'
	| 'postalCode';

/**
 * the rule a name field carries as an `<input pattern>`, so the control refuses what this file
 * refuses.
 *
 * `required` alone passes on a single space, and every name here is trimmed before its length is
 * read — so without this a space is a press the flow refuses with every field reading clean,
 * which is the silence the details step's messages exist to end. the two are held to agreeing in
 * ./styles/validity.browser.spec.ts, against a real engine.
 *
 * the flow's own rule stays below and is not replaced by this one: `completePayer` gates a
 * payment-initiating path, and an attribute is one keystroke in a console away from being gone.
 */
export const NAME_PATTERN = '.*\\S.*';

/**
 * which of the details step's fields this draft is still missing, in the order they are asked.
 *
 * the same relationship `missingAmountDecisions` has to `completeAmount`: the guard and the
 * sentence a screen renders come from one rule, so a refused press always has a field to name.
 * a renderer that asked the control instead would be reading a second rule — the engine's — and
 * the two disagree on an address like `donor@example_fund.org`, which this file accepts and an
 * `<input type="email">` does not.
 *
 * an accented domain is not one of the disagreements, however it reads: an engine punycodes what
 * was typed before it judges it, so `donor@exämple.de` reaches `value` already ASCII and passes.
 * ./styles/validity.browser.spec.ts is where a divergence is chosen against a real engine rather
 * than against a rule someone remembered.
 */
export function missingPayerFields(
	draft: PayerDraft,
	askDonorAddress = false
): readonly PayerField[] {
	const missing: PayerField[] = [];

	if (!looksLikeAnAddress((draft.email ?? '').trim())) missing.push('email');
	if ((draft.firstName ?? '').trim().length === 0) missing.push('firstName');
	if ((draft.lastName ?? '').trim().length === 0) missing.push('lastName');
	if (!askDonorAddress) return missing;

	const canonicalCountry = matchCountryName(draft.country ?? '');
	if (canonicalCountry === null) missing.push('country');

	const street = (draft.street ?? '').trim();
	if (street.length === 0 || street.length > MAX_STREET) missing.push('street');

	const city = (draft.city ?? '').trim();
	if (city.length === 0 || city.length > MAX_CITY) missing.push('city');

	const state = (draft.state ?? '').trim();
	if (canonicalCountry === UNITED_STATES) {
		if (!isUsStateCode(state)) missing.push('state');
	} else if (state.length > MAX_STATE) {
		missing.push('state');
	}

	const postalCode = (draft.postalCode ?? '').trim();
	if (postalCode.length === 0 || postalCode.length > MAX_POSTAL_CODE) missing.push('postalCode');

	return missing;
}

/**
 * the donor draft as a payer, or `null` while a field the receipt needs is missing.
 *
 * a wallet rail is refused here, through `methodIsChargeable` above. Apple Pay and Google Pay
 * take their authorization in a sheet of their own, and this form opens none — a payer this
 * function accepted on a wallet rail would mint an intent on a rail nothing here can spend.
 *
 * a `crypto` payer also needs a coin the served config lists: the quote mints an address for exactly
 * one coin, and a press with none picked has nothing to mint one for. an `ira_qcd` payer needs the
 * custodian its pledge names (`custodianIsMissing` below).
 */
export function completePayer(draft: PayerDraft, config: FormConfig): Payer | null {
	const { method } = draft;
	if (method === undefined || !methodIsChargeable(draft, config)) return null;
	const askAddress = config.askDonorAddress === true;
	if (method === 'ira_qcd') {
		if (custodianIsMissing(draft)) return null;
		const payer = payerOn(method, draft, askAddress);
		return payer === null ? null : { ...payer, custodian: (draft.custodian ?? '').trim() };
	}
	if (method !== 'crypto') return payerOn(method, draft, askAddress);
	const coin = config.coins?.find((offered) => offered.coin === draft.coin)?.coin;
	if (coin === undefined) return null;
	const payer = payerOn(method, draft, askAddress);
	return payer === null ? null : { ...payer, coin };
}

/**
 * whether a donor on the `ira_qcd` rail has named no custodian, which is the one box that rail asks
 * for on the review step. trimmed, for the note's reason in `missingAmountDecisions` above.
 */
export function custodianIsMissing(draft: PayerDraft): boolean {
	return draft.method === 'ira_qcd' && (draft.custodian ?? '').trim().length === 0;
}

/**
 * the payer a fund's window is opened for, or `null` where the donor is not on a fund's rail.
 *
 * the counterpart of `completePayer` above for the one rail the Donate control never spends: a
 * donor-advised fund's gift is authorized in the fund's own window, opened by the fund's own
 * button, and the flow holds that rail only from the press to the end of the attempt.
 */
export function completeFundPayer(draft: PayerDraft, config: FormConfig): Payer | null {
	const { method } = draft;
	if (method === undefined || !isChariotRail(method) || !config.paymentMethods.includes(method)) {
		return null;
	}
	return payerOn(method, draft, config.askDonorAddress === true);
}

function payerOn(method: PaymentMethod, draft: PayerDraft, askDonorAddress: boolean): Payer | null {
	if (missingPayerFields(draft, askDonorAddress).length > 0) return null;

	const email = (draft.email ?? '').trim();
	const firstName = (draft.firstName ?? '').trim();
	const lastName = (draft.lastName ?? '').trim();
	const base: Payer = {
		method,
		email,
		firstName,
		lastName,
		coversFee: payerCoversFee(draft),
		consentedToContact: draft.consentedToContact ?? false
	};
	if (!askDonorAddress) return base;

	const country = matchCountryName(draft.country ?? '') ?? '';
	const street = (draft.street ?? '').trim();
	const city = (draft.city ?? '').trim();
	const state = (draft.state ?? '').trim();
	const postalCode = (draft.postalCode ?? '').trim();

	return {
		...base,
		country,
		street,
		city,
		...(state.length > 0 ? { state } : {}),
		postalCode
	};
}

/**
 * whether a string could be an email address at all.
 *
 * deliberately shallow, and the shallowness is the decision. deliverability is not decidable
 * from a string — the receipt bouncing is the only real test — so what this catches is the
 * typo the donor can still fix while looking at the field they typed it in. every stricter
 * pattern anyone reaches for here refuses some real address, and it does so on someone else's
 * website where the donor simply leaves.
 *
 * it is looser than an `<input type="email">`, and that direction is deliberate. this rule is
 * what refuses the press and `missingPayerFields` above is what a renderer marks from, so a
 * value the browser calls valid must never be one this refuses — a press refused with every
 * field reading clean is a donor with nothing to fix. the engine's answer is read for one thing
 * only, which sentence to show (./views.ts), and it never decides which field is marked. the
 * containment is measured in ./styles/validity.browser.spec.ts against a real engine, because a
 * lightweight DOM ships an email rule of its own.
 */
function looksLikeAnAddress(value: string): boolean {
	if (/\s/.test(value)) return false;
	const at = value.indexOf('@');
	return at > 0 && at === value.lastIndexOf('@') && at < value.length - 1;
}
