// `GET /api/v1/forms/:id/config` as something the flow may be started on, or nothing at all.
//
// the response is untrusted JSON reaching code that runs on a stranger's page, and ./v1.ts is
// explicit that `FormConfig` is a description rather than a guarantee: a field the type calls
// required may simply be absent at runtime. so this is the one place the description is made
// true, and everything downstream — the machine, the projection, the element — is entitled to
// the type it was handed.
//
// two kinds of degradation, and which one applies is a judgement about money:
//
//   - a field the form cannot solicit a gift without makes the whole config `null`, and the
//     element says so instead of rendering. the legal identity is the clearest case — `FormConfig`
//     in ./v1.ts keeps `orgLegalName`, `ein` and `deductibilityStatement` required strings rather
//     than optional ones for exactly this reason, and says so where the type is declared.
//     the amount bounds are the same kind of thing from the other end: without them no amount is
//     ever complete, so the form would render and refuse every gift silently. an unreadable
//     `sponsor`, or one whose `ein` is not the config's, is the same kind: `ein` and
//     `deductibilityStatement` are the sponsor's where it is present, so a response whose sponsor
//     cannot be read states an identity for no donee, and the config is not one a gift is solicited
//     under.
//   - a field with a safe reading falls back to it. an unreadable `feeCoverage` becomes the one
//     mode ./v1.ts carries, which leaves the fee the donor's own decision; an unreadable locale
//     becomes a formatting default; an unreadable `contribution` is dropped, and the form asks for
//     the gift alone. the direction is always the one that cannot take a decision away from the
//     donor.
//
// nothing here throws. an exception in this path is a donation form that never renders, which is
// indistinguishable to the org from a nonprofit having a bad month.
//
// no framework, no DOM, no network: this reads a value someone else fetched.

import type { AmountBounds } from './currency';
import {
	FREQUENCIES,
	PAYMENT_METHODS,
	PAYPAL_SDK_PATH,
	type FeeCoverage,
	type FeeRule,
	type FeeRules,
	type FormConfig,
	type FormGoal,
	type FormCurrency,
	type Frequency,
	type MethodLimits,
	type PayableCoin,
	type PaymentMethod,
	type Provider
} from './v1';

type Unknown = Record<string, unknown>;

function record(value: unknown): Unknown | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Unknown)
		: null;
}

/** a string with something in it. an empty one is an absent field wearing a type. */
function text(value: unknown): string | null {
	return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function wholeAtLeast(value: unknown, floor: number): number | null {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= floor ? value : null;
}

function numberAtLeast(value: unknown, floor: number): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value >= floor ? value : null;
}

function list(value: unknown): readonly unknown[] {
	return Array.isArray(value) ? value : [];
}

/**
 * the members of a closed vocabulary this response actually names, in the contract's own order.
 *
 * ordered by the contract rather than by the response, so two deployments that enabled the same
 * frequencies render them the same way round whatever order they happen to serialise in.
 */
function vocabulary<T extends string>(value: unknown, allowed: readonly T[]): readonly T[] {
	const named = new Set(
		list(value).filter((member): member is string => typeof member === 'string')
	);
	return allowed.filter((member) => named.has(member));
}

/**
 * the rails this response names, in its own order: which one a donor is shown first is the
 * organisation's to say (`FormConfig.paymentMethods` in ./v1.ts).
 */
function rails(value: unknown): readonly PaymentMethod[] {
	const named = new Set(list(value));
	return [...named].flatMap((member) => PAYMENT_METHODS.filter((known) => known === member));
}

/**
 * the rails this response takes at fewer than `offered`, or null where it names none. an entry naming
 * no cadence the form offers is dropped, which leaves its rail taken at every one; no served config
 * carries one (`publishedConfig`).
 */
function frequenciesByMethod(
	value: unknown,
	offered: readonly Frequency[]
): NonNullable<FormConfig['methodFrequencies']> | null {
	const source = record(value) ?? {};
	const entries = PAYMENT_METHODS.flatMap((method) => {
		const taken = vocabulary(source[method], offered);
		return taken.length === 0 ? [] : [[method, taken] as const];
	});
	return entries.length === 0 ? null : Object.fromEntries(entries);
}

/**
 * the publishable key and the SDK it belongs to.
 *
 * neither field is a secret, by construction: both are embedded in public HTML on the org's own
 * site, which is what a publishable key is designed for.
 *
 * a script address that is present and not one `Provider.sdkUrl` in ./v1.ts allows makes the whole
 * entry unreadable rather than being stripped: read without it, the adapter would start its default
 * script against keys issued at another address, which is a button failing for a reason this page
 * cannot state.
 */
function provider(value: unknown): Provider | null {
	const source = record(value);
	if (source === null) return null;
	const name = text(source.name);
	const publishableKey = text(source.publishableKey);
	if (name === null || publishableKey === null) return null;
	if (source.sdkUrl === undefined) return { name, publishableKey };
	const sdkUrl = httpsUrl(source.sdkUrl);
	return sdkUrl !== null && new URL(sdkUrl).pathname === PAYPAL_SDK_PATH
		? { name, publishableKey, sdkUrl }
		: null;
}

/**
 * the processors this deployment takes gifts through, holding only the entries an adapter could be
 * started on.
 *
 * an unreadable entry is dropped rather than refusing the whole config, which is `feeRules`' rule
 * rather than `program`'s: a deployment holding two processors and serving one garbled entry still
 * draws the other one's rails, and the rails the broken entry would have drawn are ones no adapter
 * asks for. an empty answer is the caller's refusal — a config naming no processor is a form that
 * collects a gift with nothing to send it through.
 *
 * in the order the response named them, for `vocabulary` above's opposite reason: there is no
 * contract order to impose here, because this is a set of processors rather than a closed
 * vocabulary.
 */
function providers(value: unknown): readonly Provider[] {
	const entries: Provider[] = [];
	for (const entry of list(value)) {
		const readable = provider(entry);
		if (readable !== null) entries.push(readable);
	}
	return entries;
}

/**
 * one rail's price, dropped rather than defaulted: a made-up fee rate is a made-up charge.
 *
 * the cap is optional and stays optional. absent it is carried through absent, because a bound
 * defaulted to zero would price every uncapped rail at its flat charge alone; present it is a
 * non-negative amount or the whole rule goes, because a rule kept with a malformed cap
 * stripped quotes the uncapped rate, which is the over-collection the field exists to prevent.
 *
 * the rounding step is read the same way, as a whole positive amount: a step of nothing rounds to
 * nothing, and a rule kept with its step stripped states a covered total with cents, which a fund
 * does not grant.
 */
function feeRule(value: unknown): FeeRule | null {
	const source = record(value);
	if (source === null) return null;
	const { percent, fixedMinor, capMinor, roundUpMinor } = source;
	if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) return null;
	const fixed = numberAtLeast(fixedMinor, 0);
	if (fixed === null) return null;
	const cap = capMinor === undefined ? undefined : numberAtLeast(capMinor, 0);
	const step = roundUpMinor === undefined ? undefined : wholeAtLeast(roundUpMinor, 1);
	if (cap === null || step === null) return null;
	return {
		percent,
		fixedMinor: fixed,
		...(cap === undefined ? {} : { capMinor: cap }),
		...(step === undefined ? {} : { roundUpMinor: step })
	};
}

/**
 * the fee rules, holding only the rails whose price was readable.
 *
 * the cast restates what ./v1.ts already documents about this field: the type says every rail has
 * a rule and the response is not obliged to carry one. `estimateFee` in ./fee.ts takes
 * `undefined` as a first-class input for that reason, so a missing rail is a fee line that does
 * not render rather than a `TypeError` inside a state transition.
 */
function feeRules(value: unknown): FeeRules {
	const source = record(value) ?? {};
	const rules: Partial<Record<PaymentMethod, FeeRule>> = {};
	for (const method of PAYMENT_METHODS) {
		const rule = feeRule(source[method]);
		if (rule !== null) rules[method] = rule;
	}
	return rules as FeeRules;
}

/** an ISO 4217 code: three letters, read in capitals whatever case arrived. */
const CURRENCY_CODE = /^[A-Za-z]{3}$/;

/** the most decimals a currency has: `CLF` counts four. */
const MOST_DECIMALS = 4;

/** the rails that take a currency, each with its readable limits, `{}` where no list is stated. */
function methodsIn(value: unknown): Pick<FormCurrency, 'methods'> {
	const source = record(value);
	if (source === null) return {};
	const methods: Partial<Record<PaymentMethod, MethodLimits>> = {};
	for (const method of PAYMENT_METHODS) {
		const limits = record(source[method]);
		if (limits === null) continue;
		const most = wholeAtLeast(limits.maxTotalMinor, 1);
		const mostRecurring = wholeAtLeast(limits.maxRecurringTotalMinor, 1);
		methods[method] = {
			...(most === null ? {} : { maxTotalMinor: most }),
			...(mostRecurring === null ? {} : { maxRecurringTotalMinor: mostRecurring })
		};
	}
	return { methods };
}

/**
 * one currency, or `null` where its code, its decimals or its bounds are unreadable: read past any of
 * them, a gift would be charged in another unit than the one typed, or taken at an amount the
 * currency refuses.
 *
 * presets are held to the bounds: a tile the bounds would refuse does nothing when pressed.
 */
function currency(value: unknown, form: AmountBounds): FormCurrency | null {
	const source = record(value);
	const code = source === null ? null : text(source.code);
	if (source === null || code === null || !CURRENCY_CODE.test(code)) return null;
	const { decimals, minAmountMinor, maxAmountMinor } = source;
	const places = decimals === undefined ? undefined : wholeAtLeast(decimals, 0);
	const least = minAmountMinor === undefined ? undefined : wholeAtLeast(minAmountMinor, 1);
	const most = maxAmountMinor === undefined ? undefined : wholeAtLeast(maxAmountMinor, 1);
	if (places === null || (places ?? 0) > MOST_DECIMALS || least === null || most === null) {
		return null;
	}
	const [min, max] = [least ?? form.minAmountMinor, most ?? form.maxAmountMinor];
	if (min > max) return null;
	const contribution = wholeAtLeast(source.maxContributionMinor, 1);
	return {
		code: code.toUpperCase(),
		suggestedAmountsMinor: list(source.suggestedAmountsMinor)
			.map((amount) => wholeAtLeast(amount, min))
			.filter((amount): amount is number => amount !== null && amount <= max),
		feeRules: feeRules(source.feeRules),
		...(places === undefined ? {} : { decimals: places }),
		...(least === undefined ? {} : { minAmountMinor: least }),
		...(most === undefined ? {} : { maxAmountMinor: most }),
		...(contribution === null ? {} : { maxContributionMinor: contribution }),
		...amountLabels(source.amountLabels),
		...methodsIn(source.methods)
	};
}

/**
 * the currencies a gift may be given in, holding only the entries it could read, each code once.
 *
 * an unreadable entry is dropped rather than refusing the config, for `providers`' reason: every
 * currency still on the list is one the form can price and present. a code served twice keeps its
 * first entry, so the pill never offers one currency at two prices.
 */
function currencies(value: unknown, form: AmountBounds): readonly FormCurrency[] {
	const entries: FormCurrency[] = [];
	for (const entry of list(value)) {
		const readable = currency(entry, form);
		if (readable === null || entries.some((held) => held.code === readable.code)) continue;
		entries.push(readable);
	}
	return entries;
}

/**
 * the program as the field a config carries, `{}` where the form has none, and `null` where the
 * response states one this file cannot read.
 *
 * three answers rather than two, because an absent program and an unreadable one are opposite
 * judgements here. this is the field on the response that says which cause the money goes to
 * (`sponsorship` below is the one that says which entity receives it), so there is no safe reading
 * of a mangled one: a pin whose name did not arrive draws a screen naming no cause, and a list
 * with one unreadable entry offers a donor fewer causes than the org set, with nothing on the card
 * to say one is missing. both are a gift credited somewhere the org did not say, so the whole
 * config goes and the element states which field it could not read.
 *
 * an entry is refused rather than dropped for that same reason, which is where this parts company
 * with `feeRules` above: a rail dropped is a fee line that does not render, and a cause dropped is
 * a cause nobody can give to.
 *
 * an empty `options` is the exception and is not a malformed list — it is a form that offers no
 * choice, which is what an absent program already means, so it reads as one.
 */
function program(value: unknown): Pick<FormConfig, 'program'> | null {
	if (value === undefined) return {};
	const source = record(value);
	if (source === null) return null;

	if (source.mode === 'pinned') {
		const name = text(source.name);
		return name === null ? null : { program: { mode: 'pinned', name } };
	}
	if (source.mode !== 'choice' || !Array.isArray(source.options)) return null;

	const options: { id: string; name: string }[] = [];
	for (const entry of source.options) {
		const option = record(entry);
		const id = option === null ? null : text(option.id);
		const name = option === null ? null : text(option.name);
		if (id === null || name === null) return null;
		options.push({ id, name });
	}
	return options.length === 0 ? {} : { program: { mode: 'choice', options } };
}

/**
 * an absolute `https:` url, and `null` for everything else.
 *
 * a processor's script, a coin's logo and the page a donor lands on are all read on a page this
 * project does not own, so a relative one would resolve against the host's own origin. `http:` is
 * refused with it: a script or an image fetched over it is blocked as mixed content there, and a
 * donor is not sent to a page that isn't secure.
 */
function httpsUrl(value: unknown): string | null {
	const held = text(value);
	if (held === null) return null;
	try {
		// the parser repairs `https:host` and `https:/host`, which an image or script on an https
		// page does not.
		return /^https:\/\//i.test(held) && new URL(held).protocol === 'https:' ? held : null;
	} catch {
		return null;
	}
}

/**
 * one coin, or `null` where any field a gift is built from is unreadable.
 *
 * the logo and the two flags are not among those. they are cosmetic, so an unreadable one takes its
 * own fallback — the lettered mark, and a flag reported false — where an unreadable `memoRequired`
 * drops the coin outright.
 */
function coin(value: unknown): PayableCoin | null {
	const source = record(value);
	if (source === null) return null;
	const code = text(source.coin);
	const ticker = text(source.ticker);
	const name = text(source.name);
	const network = text(source.network);
	if (code === null || ticker === null || name === null || network === null) return null;
	if (typeof source.memoRequired !== 'boolean') return null;
	const logo = httpsUrl(source.logo);
	return {
		coin: code,
		ticker,
		name,
		network,
		memoRequired: source.memoRequired,
		popular: source.popular === true,
		stablecoin: source.stablecoin === true,
		...(logo === null ? {} : { logo })
	};
}

/**
 * the coins a crypto gift may be sent in, holding only the entries it could read.
 *
 * an unreadable entry is dropped rather than refusing the config, for `providers`' reason: a coin
 * missing from the list is one the donor cannot pick, and every coin still on it is one the account
 * takes. a `memoRequired` that is not a boolean drops the coin rather than defaulting, because a
 * memo coin read as needing none is a deposit that reaches no gift; `coin` above states which fields
 * are not read that way.
 */
function coins(value: unknown): readonly PayableCoin[] {
	const entries: PayableCoin[] = [];
	for (const entry of list(value)) {
		const readable = coin(entry);
		if (readable !== null) entries.push(readable);
	}
	return entries;
}

/**
 * the fiscal sponsor and the contribution offered beside it, as the fields a config carries, `{}`
 * where the form has neither, and `null` where the response states a sponsor this file cannot read.
 *
 * the sponsor is `program`'s case and not `coins`': where one is present, `ein` and
 * `deductibilityStatement` are its and not the organisation's, so a sponsor that cannot be read
 * leaves a response stating the identity of a donee it never names, on a config a tax-deductible
 * gift is solicited under. an unreadable one is refused for that reason, and so is one whose `ein`
 * differs from the config's own, since two EINs on one response are two answers to who the donee is.
 * the two are compared by their digits, so `12-3456789` and `123456789` are one number written two
 * ways and not a disagreement, and the sponsor is stated with the config's `ein` as it arrived,
 * which keeps `FormConfig.sponsor.ein` equal to `FormConfig.ein` as ./v1.ts says. an absent sponsor
 * is the ordinary form.
 *
 * the contribution is the opposite judgement, dropped rather than refused: a form read without it
 * asks for the gift alone. it is read only beside a sponsor, because the sponsor is who receives it,
 * and dropped whole where any rate is not a fraction in [0, 1] or `startsAt` names no option: a row
 * offering fewer rates than the deployment set is a different question from the one served, and a
 * suggested rate the row does not offer is a response that disagrees with itself. the card starts
 * on no rate whatever `startsAt` says (./v1.ts), so the check is on the response and not on a pick.
 */
function sponsorship(
	sponsorValue: unknown,
	contributionValue: unknown,
	ein: string
): Pick<FormConfig, 'sponsor' | 'contribution'> | null {
	if (sponsorValue === undefined) return {};
	const source = record(sponsorValue);
	const legalName = source === null ? null : text(source.legalName);
	const sponsorEin = source === null ? null : text(source.ein);
	if (legalName === null || sponsorEin === null) return null;
	// a number with no digits has nothing to compare, so two such strings are not the same entity.
	const digits = sponsorEin.replace(/\D/g, '');
	if (digits === '' || digits !== ein.replace(/\D/g, '')) return null;
	return { sponsor: { legalName: legalName.trim(), ein }, ...contribution(contributionValue) };
}

function isRate(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function contribution(value: unknown): Pick<FormConfig, 'contribution'> {
	const source = record(value);
	if (source === null || !Array.isArray(source.options) || source.options.length === 0) return {};
	const options: unknown[] = [...source.options];
	if (!options.every(isRate)) return {};
	const { startsAt } = source;
	if (startsAt === undefined) return { contribution: { options } };
	return isRate(startsAt) && options.includes(startsAt)
		? { contribution: { options, startsAt } }
		: {};
}

/**
 * the mode every served config is read as, whatever it names.
 *
 * `FEE_COVERAGE_MODES` in ./v1.ts carries one member, so there is nothing to read off the
 * response and no unsafe reading left to guard against: a word this snippet does not know still
 * leaves the fee the donor's to decline. a second mode is what makes this a parse again.
 */
const DONOR_DECIDES_FEE: FeeCoverage = 'optional';

/** the locale a config that did not name a usable one is formatted in. */
const FALLBACK_LOCALE = 'en-US';

/**
 * the tile captions as the field a config carries, `{}` where none is readable. an entry is dropped
 * rather than the config, because a caption is decoration on a tile the donor can press without it.
 */
function amountLabels(value: unknown): Pick<FormConfig, 'amountLabels'> {
	const source = record(value);
	if (source === null) return {};
	const labels: Record<string, string> = {};
	for (const [key, words] of Object.entries(source)) {
		const label = text(words);
		if (/^[1-9]\d*$/.test(key) && label !== null) labels[key] = label.trim();
	}
	return Object.keys(labels).length === 0 ? {} : { amountLabels: labels };
}

/** `#` and six hex digits, in either case. the deployment serves `brandColour` in lowercase. */
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

/** the goal as a config carries it, and `null` where either figure is unreadable or it aims at nothing. */
function goal(value: unknown): FormGoal | null {
	const source = record(value);
	if (source === null) return null;
	const goalMinor = wholeAtLeast(source.goalMinor, 1);
	const raisedMinor = wholeAtLeast(source.raisedMinor, 0);
	return goalMinor === null || raisedMinor === null ? null : { goalMinor, raisedMinor };
}

/**
 * the response as a config the flow may be started on, or `null` when it is not one.
 *
 * `null` is a rendered message rather than a silent nothing: the element states which field the
 * response is missing, because CLAUDE.md's rule about 4xx bodies applies to whatever an
 * integrating agent can read, and an agent cannot see a console.
 */
export function readFormConfig(value: unknown): FormConfig | null {
	const source = record(value);
	if (source === null) return null;

	const formId = text(source.formId);
	const orgLegalName = text(source.orgLegalName);
	const ein = text(source.ein);
	const deductibilityStatement = text(source.deductibilityStatement);
	const paymentProviders = providers(source.providers);
	const minAmountMinor = wholeAtLeast(source.minAmountMinor, 1);
	const maxAmountMinor = wholeAtLeast(source.maxAmountMinor, 1);

	if (formId === null || paymentProviders.length === 0) return null;
	// the identity a gift is solicited under. the form does not render without it.
	if (orgLegalName === null || ein === null || deductibilityStatement === null) return null;
	// without both bounds no amount is ever complete, so the form would render and then refuse
	// every gift with nothing on screen to say why.
	if (minAmountMinor === null || maxAmountMinor === null) return null;
	if (minAmountMinor > maxAmountMinor) return null;
	// a form offering no currency is one no amount can be given in.
	const [own, ...others] = currencies(source.currencies, { minAmountMinor, maxAmountMinor });
	if (own === undefined) return null;
	const opensOn = text(source.openingCurrency)?.toUpperCase();

	const frequencies: readonly Frequency[] = vocabulary(source.frequencies, FREQUENCIES);
	const payableCoins = coins(source.coins);
	// a crypto rail with no coin to pick is one nothing can be quoted on, so it is not offered.
	const paymentMethods = rails(source.paymentMethods).filter(
		(method) => method !== 'crypto' || payableCoins.length > 0
	);
	if (frequencies.length === 0 || paymentMethods.length === 0) return null;

	const methodFrequencies = frequenciesByMethod(source.methodFrequencies, frequencies);

	const turnstileSiteKey = text(source.turnstileSiteKey);
	const altchaChallengeUrl = text(source.altchaChallengeUrl);
	const raising = goal(source.goal);
	const landingUrl = httpsUrl(source.landingUrl);
	const brandColour = text(source.brandColour);
	// two fields refuse the whole config rather than falling back when they are unreadable: this one,
	// for the reason written on `program` above, and the sponsor below, for the one on `sponsorship`.
	const cause = program(source.program);
	if (cause === null) return null;
	const sponsored = sponsorship(source.sponsor, source.contribution, ein);
	if (sponsored === null) return null;

	return {
		formId,
		providers: paymentProviders,
		currencies: [own, ...others],
		// one the form does not take is dropped, and the form opens on its own.
		...(opensOn !== undefined && others.some((offered) => offered.code === opensOn)
			? { openingCurrency: opensOn }
			: {}),
		minAmountMinor,
		maxAmountMinor,
		frequencies,
		paymentMethods,
		...(methodFrequencies === null ? {} : { methodFrequencies }),
		feeCoverage: DONOR_DECIDES_FEE,
		locale: text(source.locale) ?? FALLBACK_LOCALE,
		orgLegalName,
		ein,
		deductibilityStatement,
		// boolean true only. false, a missing field, and any other value promise no receipt, and
		// the config still parses (./views.ts reads this on the thank-you).
		...(source.receipts === true ? { receipts: true } : {}),
		// boolean true only. false, missing, and any other value leave the address unasked.
		...(source.askDonorAddress === true ? { askDonorAddress: true } : {}),
		...amountLabels(source.amountLabels),
		...(raising === null ? {} : { goal: raising }),
		...(landingUrl === null ? {} : { landingUrl }),
		...(brandColour !== null && HEX_COLOUR.test(brandColour) ? { brandColour } : {}),
		...cause,
		...(turnstileSiteKey === null ? {} : { turnstileSiteKey }),
		...(altchaChallengeUrl === null ? {} : { altchaChallengeUrl }),
		...(payableCoins.length === 0 ? {} : { coins: payableCoins }),
		...sponsored
	};
}
