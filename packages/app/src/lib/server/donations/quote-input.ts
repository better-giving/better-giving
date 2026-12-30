import { z } from 'zod';
import {
	boundsIn,
	giftCurrency,
	maxContributionIn,
	methodInCurrency
} from '@better-giving/form/currency';
import { PLEDGE_RAILS, type PledgeRail, type ProcessorRail } from '@better-giving/form/embed/rails';
import {
	FREQUENCIES,
	MAX_CUSTODIAN,
	TRIBUTE_KINDS,
	type Frequency,
	type FormConfig,
	type FormCurrency,
	type PaymentMethod,
	type TributeKind
} from '@better-giving/form/v1';
import type { PostalAddress } from '@better-giving/emails';
import { formatMinor } from '@better-giving/form/money';
import { EMAIL, MAX_EMAIL, MAX_NAME } from '../../contacts/input-schema';
import { MAX_SHARES, SHARE_DECIMALS, sharesFromText } from '../../donations/shares';
import { OFFERED_PAYMENT_METHODS } from '../../forms/offered-rails';
import { matchUsState } from '../../org/us-states';
import {
	parseContact,
	WHITESPACE_RUN,
	type ContactFormValues,
	type ParsedContact
} from '../contacts/contact-input';
import { DONOR_ADDRESS_MAX, matchCountryName, UNITED_STATES } from './donor-address';
import { asSecSymbol } from './tickers';

// what a donor posted, checked against the form record rather than believed.
//
// pure: no database, no clock, no network. every rule here is decidable from the body and the
// config the same request already read, which is the split ./record.ts draws against ./quote.ts and
// the one ../forms/form-input.ts draws against ../forms/queries.ts.
//
// the amounts are the reason it exists. `/api/v1` is public, unauthenticated and
// payment-initiating (CLAUDE.md), so an amount that arrived from a browser is an input to look up
// against the form record and never a figure to charge — a donor who edits the request body to
// `amountMinor: 1` is refused here, by the same bounds the element was served.
//
// how the rules are split, which is the same split ../contacts/contact-input.ts draws and a
// different answer to what a failure looks like. each field's own rule — is it a whole number, is
// it one of these, is it a string under this many characters — is a zod schema declaring its own
// message, so a sentence names the wire field rather than a type. the order those schemas run in
// is plain typescript below them, because the order is itself the rule: one problem at a time (see
// the note above `parseQuoteRequest`), so a check that has not run yet is a check whose message
// nobody is going to be shown.

/** one donor's submission, once every value in it has been checked against the form. */
export type ParsedQuoteRequest = {
	/** minor units, within the bounds of the currency given in. what the donor chose to give. */
	readonly amountMinor: number;
	/** a `FormCurrency.code` the served config lists, on a rail that takes it. */
	readonly currency: string;
	readonly frequency: Frequency;
	/** one of the rails this deployment offers. */
	readonly method: ProcessorRail;
	/** whether the donor is paying the processing fee on top. */
	readonly coversFee: boolean;
	/**
	 * minor units, 0 where the donor chose none, else within the contribution's bounds. charged on
	 * top of the gift; whether this form offers one is ./quote.ts's to decide.
	 */
	readonly contributionMinor: number;
	/** the payer, through the same parser /admin's create form uses. */
	readonly donor: ParsedContact;
	/** the donor's postal address, normalized when valid, or `null` when absent/blank and optional. */
	readonly donorAddress: PostalAddress | null;
	/**
	 * the donor's own answer about being written to, as they gave it — or `null` where the
	 * integrator never asked.
	 *
	 * three states rather than two, because `contact.consented_to_contact` is nullable and holds
	 * three (../db/schema.ts). `false` is a donor who was asked and declined; `null` is a donor
	 * nobody asked, which is not the same fact and must not be recorded as one. the field is still
	 * required on the wire — an absent one is refused — so every value that arrives here is a
	 * statement rather than an omission, and `null` is the statement "we did not ask".
	 */
	readonly consentedToContact: boolean | null;
	/**
	 * what the donor wrote for the organisation, trimmed — or absent where they wrote nothing.
	 *
	 * a message of whitespace is absent rather than empty, because `donation.note` carries no check
	 * of its own and `''` in that column is a message that was never written.
	 */
	readonly note: string | undefined;
	/**
	 * how the donor asked for `note` to be shown on the donate page, or absent where they kept it
	 * private. only ever present beside a note.
	 */
	readonly noteOnPage: NoteOnPage | undefined;
	/** the person this gift honors or remembers, or `null` where the donor marked none. */
	readonly tribute: Tribute | null;
	/**
	 * the cause the donor picked off the form's own list, or absent where they picked none.
	 *
	 * only ever a donor's own pick. a form pinned to one cause sends nothing here and the pin is
	 * written from the form record instead (`Program` in packages/form/src/v1.ts), so a value that
	 * survived this parser is always a form that offered a choice and a donor who made one.
	 */
	readonly programId: string | undefined;
	/**
	 * the program a program page was drawn for, or absent on every other page.
	 *
	 * checked against nothing here and against the form not at all: it credits the gift whatever the
	 * form's own program setting, and when present it is the gift's cause and `programId` is not read.
	 * whether it names an active program on this deployment, and whether the form is the Donation
	 * page's, are database questions, answered by `mintQuote` in ./quote.ts before anything is minted.
	 */
	readonly pageProgramId: string | undefined;
	/** whatever was presented as a challenge token, checked by nothing here. */
	readonly turnstileToken: string | undefined;
	/** whatever was presented as a solved ALTCHA challenge, checked by nothing here either. */
	readonly altchaPayload: string | undefined;
	/**
	 * what the fund's window handed back, on a donor-advised fund gift and on no other rail.
	 *
	 * the grant is created from `id` and the gift recorded from `authorizedMinor`, which the donor may
	 * have changed from `amountMinor` in that window; ./quote.ts splits it and checks the gift portion
	 * against the bounds its currency gives it (`boundsIn` in packages/form/src/currency.ts).
	 */
	readonly authorization: DafAuthorization | null;
	/**
	 * the coin a crypto gift is sent in, trimmed and lowercased as NOWPayments' codes are compared —
	 * or `null` on every other rail.
	 *
	 * checked against nothing here. which coins the account takes is read at the moment of the quote
	 * (`createIntent` in ../payments/nowpayments.ts), never off the served list, which may be older.
	 */
	readonly coin: string | null;
};

/** the fields every gift carries, whichever rail it is on. */
export type Giver = Pick<
	ParsedQuoteRequest,
	| 'donor'
	| 'donorAddress'
	| 'consentedToContact'
	| 'note'
	| 'noteOnPage'
	| 'tribute'
	| 'programId'
	| 'pageProgramId'
	| 'turnstileToken'
	| 'altchaPayload'
>;

/** what a stock or IRA (QCD) donor pledged, checked. */
export type PledgedInput =
	| { readonly method: 'stock'; readonly ticker: string; readonly sharesMillionths: number }
	| { readonly method: 'ira_qcd'; readonly amountMinor: number; readonly custodian: string };

/** one donor's pledge, once every value in it has been checked against the form. */
export type ParsedPledgeRequest = {
	/** the id the form minted for this pledge, which a resend of the same press carries again. */
	readonly pledgeId: string;
	readonly pledged: PledgedInput;
	readonly giver: Giver;
};

/** a donor-advised fund gift's authorization, both halves present and well formed. */
export type DafAuthorization = {
	/** Chariot's workflow session, trimmed. */
	readonly id: string;
	/** the whole-dollar total the donor authorized, in minor units. */
	readonly authorizedMinor: number;
};

/**
 * a gift marked as given in honor or in memory of a named person.
 *
 * the donation table allows the kind and honoree to be null independently. parse the five flat
 * tribute fields together so every dedication names an honoree and every recipient belongs to a
 * dedication.
 */
export type Tribute = {
	readonly kind: TributeKind;
	/** trimmed and non-blank. one of these without a `kind` is refused, and so is the reverse. */
	readonly honoree: string;
	/**
	 * the person to tell, or `null` where the donor asked for nobody to be told.
	 *
	 * name and email arrive together or not at all: an address with no name has nobody to greet,
	 * and a name with no address reaches no one. an optional message rides only beside that pair.
	 * the three columns behind it are nullable and independent, so this is the only place the
	 * grouping is held together.
	 */
	readonly notify: {
		readonly name: string;
		readonly email: string;
		readonly message: string | null;
	} | null;
};

/**
 * a body that was not accepted, and the sentence naming what to change.
 *
 * named because the tribute rules are parsed by a helper that returns one of these on its own — the
 * refusal it produces is the endpoint's refusal, and there is nothing to translate at the seam.
 */
export type Refusal = { readonly ok: false; readonly message: string; readonly fix: string };

/** a submission that may be quoted, or the first thing wrong with it. */
export type QuoteInputResult = { readonly ok: true; readonly value: ParsedQuoteRequest } | Refusal;

/**
 * the longest note this accepts.
 *
 * the donor's other stored values are bounded by `parseContact`, which has its own limits and its
 * own reasons. this one is bounded here because `donation.note` is not bounded there: unbounded, it
 * is a field a stranger can make arbitrarily large on an unauthenticated path, and the bound has to
 * hold before the write rather than at it, since a length check on that column would be a
 * constraint added to a table that already exists (../db/schema.ts).
 */
export const MAX_NOTE = 2_000;

/** the longest personal message addressed to the person a dedication notice is sent to. */
export const MAX_TRIBUTE_MESSAGE = 250;

/**
 * the body itself: a JSON object, and not an array.
 *
 * `looseObject` rather than a schema naming the fields, because every field below is read against a
 * schema of its own and in an order this one could not express. what it buys over
 * `typeof body === 'object'` is the array case, which that test answers `true` for.
 */
const BODY = z.looseObject({});

/**
 * a whole number of minor units.
 *
 * `z.int()` bounds the safe-integer range as well as integrality — the same rule
 * `Number.isSafeInteger` states, and the one a money figure needs: a number past 2^53 has already
 * been rounded by the time anything here could refuse it.
 */
const MINOR_UNITS = z.int({
	error: (issue) =>
		`\`amountMinor\` is ${describe(issue.input)}, which is not a whole number of minor units.`
});

const MINOR_UNITS_FIX =
	'Send the gift in minor units as an integer — $100.00 is `10000`, never `100` and never `100.00`.';

/**
 * the smallest and largest gift this form takes in `currency`, as bounds on a number already known to
 * be whole.
 *
 * built per call rather than declared once, because both numbers are the currency's or columns on
 * the form record, and a schema over them is only meaningful against the config this request read.
 * the amount is echoed into the message where a string never is: it is the donor's own figure, it is
 * bounded by `MINOR_UNITS` above, and an integrator comparing it against the range needs to see it.
 */
function withinFormBounds(config: FormConfig, currency: FormCurrency) {
	const { minAmountMinor, maxAmountMinor } = boundsIn(config, currency);
	const outside = (input: unknown) =>
		`\`amountMinor\` is ${String(input)}, outside this form's range of ${minAmountMinor} to ` +
		`${maxAmountMinor} minor units in ${currency.code}.`;
	return z
		.number()
		.min(minAmountMinor, { error: (issue) => outside(issue.input) })
		.max(maxAmountMinor, { error: (issue) => outside(issue.input) });
}

/** what to change: staff set the form's own range under Forms, and never one a currency states. */
function rangeFix({ code, minAmountMinor, maxAmountMinor }: FormCurrency): string {
	return minAmountMinor === undefined && maxAmountMinor === undefined
		? 'Send an amount within the range this form serves, or change the smallest and largest gift ' +
				'under Forms in /admin.'
		: `Send an amount within the range this form serves in \`${code}\`.`;
}

/**
 * how often a gift may repeat, which is the contract's vocabulary and not the form's.
 *
 * read off `FREQUENCIES` in packages/form/src/v1.ts rather than off the config this request was
 * handed, and the two do not have to agree: `readPublishedConfig` in ../forms/published-config.ts
 * fills `frequencies` from `offeredCadences` in ../forms/offered-cadences.ts, which narrows the
 * vocabulary to the cadences this deployment's processor account can collect, so a served config
 * offers a subset of what this accepts.
 *
 * the wider list is the rule CLAUDE.md states for the recurring capability, and the rail below
 * holds it for the same reason. the served config is cached and reaches pages this deployment
 * cannot recall, so a cadence we have stopped offering still arrives — and a submission that
 * arrives is charged rather than refused. narrowed to the served list, an account whose recurring
 * standing lapsed this morning would turn away every donor holding a page from yesterday. what
 * staff turned off is refused after this, by `mintQuote` in ./quote.ts, and so is a rail below.
 */
const OFFERED_FREQUENCY = z.enum(FREQUENCIES, {
	error: (issue) =>
		`\`frequency\` is ${describe(issue.input)}, which is not a cadence a gift may repeat at.`
});

/**
 * the rails a gift may arrive on, which is a fact about this deployment and not about the form.
 *
 * read off `OFFERED_PAYMENT_METHODS` in ../../forms/offered-rails.ts rather than off the config this
 * request was handed, and the two do not have to agree: `readPublishedConfig` in
 * ../forms/published-config.ts narrows that constant to the rails this deployment's processor
 * account is approved for, so a served config's processor rails are a subset of what this accepts.
 * the pledge rails a config may serve beside them are never accepted here: they are
 * `parsePledgeRequest`'s.
 *
 * the wider list is deliberate and is the rule CLAUDE.md states for the recurring capability, held
 * here for the same reason. the served config is cached and reaches pages this deployment cannot
 * recall, so a rail we have stopped offering still arrives — and a submission that arrives is
 * charged rather than refused. narrowed to the served list, an account whose bank-debit standing
 * lapsed this morning would turn away every donor holding a page from yesterday.
 */
const OFFERED_METHOD = z.enum(OFFERED_PAYMENT_METHODS, {
	error: (issue) =>
		`\`method\` is ${describe(issue.input)}, which is not a rail this deployment offers.`
});

/** the fund window's session id, bounded because it is a stranger's string on a public path. */
const AUTHORIZATION_ID = z
	.string({
		error: (issue) => `\`authorizationId\` is ${describe(issue.input)}, which is not a string.`
	})
	.trim()
	.min(1, { error: '`authorizationId` is empty.' })
	.max(200, { error: '`authorizationId` is over the 200-character maximum.' });

/** a positive whole-dollar total in minor units — the only kind a fund grants. */
const AUTHORIZED_MINOR = z
	.int({
		error: (issue) =>
			`\`authorizedMinor\` is ${describe(issue.input)}, which is not a whole number of minor units.`
	})
	.positive({
		error: (issue) => `\`authorizedMinor\` is ${String(issue.input)}, which is not positive.`
	})
	.multipleOf(100, {
		error: (issue) =>
			`\`authorizedMinor\` is ${String(issue.input)}, which is not a whole-dollar amount, and a fund grants only whole dollars.`
	});

const AUTHORIZATION_FIELDS = ['authorizationId', 'authorizedMinor'] as const;

const AUTHORIZATION_FIX =
	'Send `authorizationId` as the `workflowSessionId` and `authorizedMinor` as the grant amount the ' +
	'fund’s window returned on `CHARIOT_SUCCESS`, both on `method` `daf` and on no other.';

/**
 * the two fields a donor-advised fund gift carries, held to that rail in both directions.
 *
 * both on `daf` because the grant is created from the one and recorded from the other, and neither on
 * any other rail because nothing reads them there — a card body carrying a fund session is a client
 * that has confused two flows, and taking it silently would hide that.
 */
function parseAuthorization(
	posted: Record<string, unknown>,
	method: PaymentMethod,
	frequency: Frequency
): { readonly ok: true; readonly value: DafAuthorization | null } | Refusal {
	if (method !== 'daf') {
		const stray = AUTHORIZATION_FIELDS.find((field) => posted[field] !== undefined);
		if (stray === undefined) return { ok: true, value: null };
		return refusal(
			`\`${stray}\` was sent with \`method\` \`${method}\`, and only a donor-advised fund gift carries one.`,
			AUTHORIZATION_FIX
		);
	}

	if (frequency !== 'one_time') {
		return refusal(
			`\`frequency\` is \`${frequency}\`, and a donor-advised fund gift is one-time.`,
			'Send `frequency` `one_time` on `method` `daf`. A gift that repeats is given on another rail.'
		);
	}

	const missing = AUTHORIZATION_FIELDS.find((field) => posted[field] === undefined);
	if (missing !== undefined) {
		return refusal(
			`\`${missing}\` is missing, and a donor-advised fund gift is created from what the fund’s window returned.`,
			AUTHORIZATION_FIX
		);
	}
	const id = AUTHORIZATION_ID.safeParse(posted.authorizationId);
	if (!id.success) return refusal(first(id.error), AUTHORIZATION_FIX);
	const total = AUTHORIZED_MINOR.safeParse(posted.authorizedMinor);
	if (!total.success) return refusal(first(total.error), AUTHORIZATION_FIX);

	return { ok: true, value: { id: id.data, authorizedMinor: total.data } };
}

/** a coin code, bounded because it is a stranger's string on a public path. */
const COIN = z
	.string({ error: (issue) => `\`coin\` is ${describe(issue.input)}, which is not a string.` })
	.trim()
	.min(1, { error: '`coin` is empty.' })
	.max(40, { error: '`coin` is over the 40-character maximum.' });

const COIN_FIX =
	'Send `coin` as one entry’s `coin` from `coins` on this form’s config ' +
	'(`GET /api/v1/forms/:id/config`), and only with `method` `crypto`.';

/**
 * the coin a crypto gift carries, held to that rail in both directions and to one-time.
 *
 * one-time because a payment to an address is one deposit, and nothing collects it again.
 */
function parseCoin(
	posted: Record<string, unknown>,
	method: PaymentMethod,
	frequency: Frequency
): { readonly ok: true; readonly value: string | null } | Refusal {
	if (method !== 'crypto') {
		if (posted.coin === undefined) return { ok: true, value: null };
		return refusal(
			`\`coin\` was sent with \`method\` \`${method}\`, and only a crypto gift carries one.`,
			COIN_FIX
		);
	}
	if (frequency !== 'one_time') {
		return refusal(
			`\`frequency\` is \`${frequency}\`, and a crypto gift is one-time.`,
			'Send `frequency` `one_time` on `method` `crypto`. A gift that repeats is given on another rail.'
		);
	}
	if (posted.coin === undefined) {
		return refusal('`coin` is missing, and a crypto gift names the coin it is sent in.', COIN_FIX);
	}
	const coin = COIN.safeParse(posted.coin);
	if (!coin.success) return refusal(first(coin.error), COIN_FIX);
	return { ok: true, value: coin.data.toLowerCase() };
}

/** an ISO 4217 code, the one shape of a stranger's string a refusal may quote back. */
const CURRENCY_CODE = /^[A-Za-z]{3}$/;

/**
 * the currency a gift is given in: the entry of the served config its code names, on a rail that takes
 * it (`methodInCurrency` in packages/form/src/currency.ts, the form's own table). a crypto gift is
 * given in the deployment's own currency, the one a coin is valued in (`currencyGivenIn` there).
 *
 * held to the config this request read rather than to a vocabulary, unlike `method`: a currency
 * names a price, and a gift in one the form does not list has no rule to be quoted at.
 */
function parseCurrency(
	posted: Record<string, unknown>,
	method: PaymentMethod,
	config: FormConfig
): { readonly ok: true; readonly value: FormCurrency } | Refusal {
	const sent = posted.currency;
	const code = typeof sent === 'string' && CURRENCY_CODE.test(sent) ? sent.toUpperCase() : null;
	const currency = config.currencies.find((offered) => offered.code === code);
	if (currency === undefined) {
		return refusal(
			`\`currency\` is ${code === null ? describe(sent) : `\`${code}\``}, which is not a currency this form takes gifts in.`,
			`Send one of ${quoted(config.currencies.map((offered) => offered.code))}, the \`code\` of each entry in \`currencies\` on this form’s config route.`
		);
	}
	const own = giftCurrency(config);
	if (method === 'crypto' && currency.code !== own.code) {
		return refusal(
			`\`method\` \`crypto\` takes a gift valued in \`${own.code}\`, and \`currency\` is \`${currency.code}\`.`,
			`Send \`currency\` \`${own.code}\` on \`method\` \`crypto\`, or give in ${currency.code} on another rail.`
		);
	}
	const taken = methodInCurrency(method, currency);
	if (!taken.ok) {
		return taken.reason === 'usd_only'
			? refusal(
					`\`method\` \`${method}\` takes a gift in USD alone, and \`currency\` is \`${currency.code}\`.`,
					config.currencies.some((offered) => offered.code === 'USD')
						? `Send \`currency\` \`USD\` on \`method\` \`${method}\`, or give in ${currency.code} on another rail.`
						: `Give in ${currency.code} on another rail. This form takes no gift in USD.`
				)
			: refusal(
					`\`method\` \`${method}\` takes no gift in \`${currency.code}\`.`,
					`Send another \`currency\` on \`method\` \`${method}\`, or give in ${currency.code} on a rail listed in that currency’s \`methods\` on this form’s config route.`
				);
	}
	return { ok: true, value: currency };
}

/** whether the donor is paying the processing fee. a real boolean, never a string spelling one. */
const COVERS_FEE = z.boolean({
	error: (issue) => `\`coversFee\` is ${describe(issue.input)}, which is not a boolean.`
});

/**
 * the donor's contribution: absent or `0` for none, else a whole number of minor units from `1` up
 * to the most `currency` takes (`maxContributionIn` in packages/form/src/currency.ts). a contribution
 * rides on the gift's charge, so it needs no floor above `1`. checked against the bounds alone; whether
 * the form offers one at all is a fact about the deployment, not the body.
 */
function parseContribution(
	posted: Record<string, unknown>,
	config: FormConfig,
	currency: FormCurrency
): { readonly ok: true; readonly value: number } | Refusal {
	const most = maxContributionIn(currency);
	const money = (minor: number) => formatMinor(minor, config.locale, currency);
	const contribution = z
		.int({
			error: (issue) =>
				`\`contributionMinor\` is ${describe(issue.input)}, which is not a whole number of minor units.`
		})
		.refine((minor) => minor >= 0 && minor <= most, {
			error: (issue) =>
				`\`contributionMinor\` is ${String(issue.input)}, outside a contribution’s range of ${money(1)} to ${money(most)}.`
		})
		.optional()
		.safeParse(posted.contributionMinor);
	if (contribution.success) return { ok: true, value: contribution.data ?? 0 };
	return refusal(
		first(contribution.error),
		`Send the contribution in minor units as an integer from \`1\` (${money(1)}) to \`${most}\` ` +
			`(${money(most)}), or send \`0\` or leave \`contributionMinor\` out for none.`
	);
}

/**
 * a contribution on a stock or IRA (QCD) pledge, refused in its own words: a pledge states shares or a
 * custodian's amount and nothing is charged, so there is no charge for a contribution to sit beside
 * (`StockPledgeRequest` in packages/form/src/v1.ts carries no such field, and an IRA (QCD) request
 * is a `QuoteRequest` and is refused all the same).
 */
const NO_PLEDGE_CONTRIBUTION = z
	.literal(0, {
		error: (issue) => `\`contributionMinor\` is ${describe(issue.input)}, and a pledge takes none.`
	})
	.optional();

const NO_PLEDGE_CONTRIBUTION_FIX =
	'Leave `contributionMinor` out or send `0`. A stock or IRA (QCD) pledge carries no contribution.';

/**
 * the donor's consent answer, or `null` for an integrator who never asked.
 *
 * nullable and still required: `.nullable()` admits `null` and refuses `undefined`, which is the
 * distinction this field is for. an absent one is a form that forgot the question rather than one
 * that chose not to ask it, and the two are told apart here or nowhere — the column takes `null`
 * from both.
 */
const CONSENTED_TO_CONTACT = z
	.boolean({
		error: (issue) =>
			`\`consentedToContact\` is ${describe(issue.input)}, which is not \`true\`, \`false\` or \`null\`.`
	})
	.nullable();

/**
 * a note shown on the donate page: signed with the donor's first name and last initial, or as
 * "Anonymous" (`shownName` in ../pages/shown-name.ts).
 */
export type NoteOnPage = 'named' | 'anonymous';

/** one of the two consent boxes, which an unticked box leaves out of the body: absent is no. */
const noteConsent = (field: string) =>
	z
		.boolean({
			error: (issue) => `\`${field}\` is ${describe(issue.input)}, which is not a boolean.`
		})
		.optional();
const NOTE_PUBLIC = noteConsent('note_public');
const NOTE_ANONYMOUS = noteConsent('note_anonymous');
const NOTE_CONSENT_FIX =
	'Send `true` where the donor ticked the box, or leave the field out. `note_anonymous` counts only beside `note_public`.';

/** the donor's message, where they wrote one. absence and blankness are settled below. */
const NOTE = z
	.string({ error: (issue) => `\`note\` is ${describe(issue.input)}, which is not a string.` })
	.optional();

const NOTE_LENGTH = z.string().max(MAX_NOTE, {
	error: (issue) =>
		`\`note\` is ${String(issue.input).length} characters, over the ${MAX_NOTE}-character maximum.`
});

/**
 * which of the two a tribute is.
 *
 * this schema and the three checks under `parseTribute` are what holds a stored
 * `donation.tribute_kind` to the vocabulary on the path a donor submits. the column carries no
 * CHECK and cannot be given one without rebuilding a table that has children — the same argument
 * `note` is under, stated at both columns in ../db/schema.ts. the other path is a collection under
 * a commitment, which arrives from the rail and is narrowed by `tributeOf` in ./collect.ts.
 */
const TRIBUTE_KIND = z.enum(TRIBUTE_KINDS, {
	error: (issue) =>
		`\`tributeKind\` is ${describe(issue.input)}, which is not a kind of tribute a gift may carry.`
});

const TRIBUTE_KIND_FIX = `Send one of ${quoted(TRIBUTE_KINDS)} together with \`tributeHonoree\`, or leave every tribute field out.`;

/**
 * one submitted tribute string, bounded and trimmed, where `''` is a box the donor left alone.
 *
 * a name is folded onto one line first — every run of whitespace becomes one space — and the cap is
 * measured on the folded value, which is the one stored. a name is a single line on every surface
 * that carries it (the receipt, the tribute notice's subject, webhooks, Zapier, the integrations
 * API), and a direct `/api/v1` caller can send a CR/LF no box in the element can type.
 *
 * the address is not folded, and its cap is measured on what arrived rather than on the trimmed
 * value, for the reason the note's is: it exists to stop a stranger making the field arbitrarily
 * large on an unauthenticated path, and whitespace costs the same bytes. the trim is `.trim()` and
 * so unicode-aware, which a check on the column could not be — and the column has none anyway.
 */
function tributeText(
	value: unknown,
	field: string,
	max: number,
	{ singleLine }: { readonly singleLine: boolean }
): { readonly ok: true; readonly value: string } | Refusal {
	const shape = z
		.string({
			error: (issue) => `\`${field}\` is ${describe(issue.input)}, which is not a string.`
		})
		.optional()
		.safeParse(value);
	if (!shape.success) {
		return refusal(
			first(shape.error),
			`Send \`${field}\` as a string, or leave the field out entirely.`
		);
	}
	const raw = shape.data ?? '';
	const text = singleLine ? raw.replace(WHITESPACE_RUN, ' ').trim() : raw;
	// match packages/form/src/value.ts:618. the message limit counts UTF-16 units, but
	// `z.string().max()` counts code points.
	const isMessage = field === 'tributeNotifyMessage';
	const error = () => {
		const length = isMessage ? text.length : z.util.codePointLength(text);
		return `\`${field}\` is ${length} characters, over the ${max}-character maximum.`;
	};
	const limit = isMessage
		? z.string().refine((message) => message.length <= max, { error })
		: z.string().max(max, { error });
	const bounded = limit.safeParse(text);
	if (!bounded.success) return refusal(first(bounded.error), `Send at most ${max} characters.`);

	return { ok: true, value: bounded.data.trim() };
}

/**
 * the five submitted tribute fields as one value, or the first thing wrong with them.
 *
 * every rule here is one the database does not hold. the five columns are nullable, independent and
 * unconstrained, so a kind naming nobody, a person to tell about nobody, a message with nobody to
 * tell, and a `tribute_kind` spelled some third way are all rows `donation` accepts — see the
 * columns in ../db/schema.ts for why none of it can be a CHECK.
 *
 * the text fields are checked before the kind is looked at, so a body that got a field's type or
 * length wrong is told which field rather than told to send a `tributeKind` it already sent.
 */
function parseTribute(
	posted: Record<string, unknown>
): { ok: true; value: Tribute | null } | Refusal {
	const honoree = tributeText(posted.tributeHonoree, 'tributeHonoree', MAX_NAME, {
		singleLine: true
	});
	if (!honoree.ok) return honoree;
	const notifyName = tributeText(posted.tributeNotifyName, 'tributeNotifyName', MAX_NAME, {
		singleLine: true
	});
	if (!notifyName.ok) return notifyName;
	const notifyEmail = tributeText(posted.tributeNotifyEmail, 'tributeNotifyEmail', MAX_EMAIL, {
		singleLine: false
	});
	if (!notifyEmail.ok) return notifyEmail;
	// line endings normalize before the cap so CRLF counts as one break, and whitespace still counts
	// toward the cap before trimming (consistent with `note` and `tributeNotifyEmail`).
	const notifyMessage = tributeText(
		typeof posted.tributeNotifyMessage === 'string'
			? posted.tributeNotifyMessage.replace(/\r\n?/g, '\n')
			: posted.tributeNotifyMessage,
		'tributeNotifyMessage',
		MAX_TRIBUTE_MESSAGE,
		{ singleLine: false }
	);
	if (!notifyMessage.ok) return notifyMessage;

	if (posted.tributeKind === undefined) {
		// a name with no kind is a gift no screen can put a sentence to, and a person to tell about
		// nobody is a stranger we would be mailing for no stated reason. neither is refused by
		// anything downstream, so both are refused here.
		const orphan = [honoree, notifyName, notifyEmail, notifyMessage].some(
			(field) => field.value !== ''
		);
		if (orphan) {
			return refusal(
				'A tribute field was sent without `tributeKind`.',
				`${TRIBUTE_KIND_FIX} A gift given in honor or in memory of someone states which of the two it is.`
			);
		}
		return { ok: true, value: null };
	}

	const kind = TRIBUTE_KIND.safeParse(posted.tributeKind);
	if (!kind.success) return refusal(first(kind.error), TRIBUTE_KIND_FIX);

	if (honoree.value === '') {
		return refusal(
			'`tributeHonoree` is empty, and a tribute is given in honor or in memory of a named person.',
			'Send the name of the person this gift honors or remembers.'
		);
	}

	if (notifyName.value === '' && notifyEmail.value === '') {
		if (notifyMessage.value !== '') {
			return refusal(
				'`tributeNotifyMessage` was sent without `tributeNotifyName` and `tributeNotifyEmail`.',
				'Send `tributeNotifyName` and `tributeNotifyEmail` alongside `tributeNotifyMessage`, or ' +
					'leave all three out when the donor asked for nobody to be told.'
			);
		}
		return { ok: true, value: { kind: kind.data, honoree: honoree.value, notify: null } };
	}
	if (notifyName.value === '' || notifyEmail.value === '') {
		return refusal(
			`\`${notifyName.value === '' ? 'tributeNotifyName' : 'tributeNotifyEmail'}\` is empty, and the person to tell needs both a name and an address.`,
			'Send `tributeNotifyName` and `tributeNotifyEmail` together, or leave both out when the ' +
				'donor asked for nobody to be told.'
		);
	}
	if (!EMAIL.test(notifyEmail.value)) {
		// the notification goes to somebody who never gave us their address, on the domain every
		// receipt also leaves from — so a value that is plainly not an address is refused here rather
		// than becoming a bounce scored against that domain.
		return refusal(
			'`tributeNotifyEmail` does not look like an email address.',
			'Send the address the notification is written to, or leave it and `tributeNotifyName` out.'
		);
	}

	return {
		ok: true,
		value: {
			kind: kind.data,
			honoree: honoree.value,
			notify: {
				name: notifyName.value,
				email: notifyEmail.value,
				message: notifyMessage.value === '' ? null : notifyMessage.value
			}
		}
	};
}

/** the cause a donor picked, where the form asked. whether it is one of the form's is settled below. */
const PROGRAM_ID = z
	.string({
		error: (issue) => `\`programId\` is ${describe(issue.input)}, which is not a string.`
	})
	.optional();

const PROGRAM_ID_FIX =
	'Send one of the `id` values in `program.options` from `GET` on this form’s config route, or ' +
	'leave the field out where the donor chose no cause.';

const PROGRAM_PINNED_FIX =
	'Leave `programId` out. A form pinned to one cause credits the gift from its own record, so ' +
	'there is nothing here for a donor to choose — `GET` on this form’s config route carries the ' +
	'pin under `program.mode`.';

/**
 * the other half, and it is a different instruction rather than the same one worded twice.
 *
 * an absent `program` is two states the wire does not tell apart: a form that never asked about a
 * cause, and a form that offered a choice until the last cause on it was archived — an empty
 * `options` is served as no `program` at all (`packages/form/src/v1.ts`). the second is what puts a
 * body here: the page was drawn while the choice still stood, so the caller is holding a config
 * this deployment no longer serves and re-reading it is the whole of the fix. a sentence claiming a
 * pin would send them looking for one the form does not have.
 */
const PROGRAM_NONE_FIX =
	'Leave `programId` out. This form offers no cause: it asks about none, or every cause it ' +
	'offered has been archived since the page was drawn. `GET` on this form’s config route carries ' +
	'no `program` at all, and re-reading it is what brings the page back in step.';

/**
 * the submitted cause, checked against the list this form was actually served with.
 *
 * the same rule the amount is under and for the same reason: `/api/v1` is public and
 * payment-initiating (CLAUDE.md), so which causes a form offers is the server's answer and an id
 * from a browser is an input to look up against it. unchecked, a donor could credit their gift to
 * any cause on the deployment — including one no form offers and one the organisation retired.
 *
 * and unlike the cadence and the rail above, the served list is the *narrower* one and is the one
 * that governs. those two are vocabularies this deployment publishes a subset of, so a stale page
 * is charged rather than refused; this is a set of the org's own causes, where a cached page
 * offering a retired one is a gift credited somewhere an operator has already said it may not go.
 * a refusal is the right answer there: the donor is asked again with the list as it stands.
 *
 * an absent field is accepted everywhere, because absence is what "no cause" means on every one of
 * the three shapes — `NO_PROGRAM_LABEL` in packages/form/src/v1.ts is the words for it, and nothing
 * is ever parsed back out of them.
 */
function parseProgramId(
	value: string | undefined,
	config: FormConfig
): { readonly ok: true; readonly value: string | undefined } | Refusal {
	if (value === undefined) return { ok: true, value: undefined };

	const program = config.program;
	if (program === undefined) {
		return refusal('`programId` was sent to a form that offers no cause.', PROGRAM_NONE_FIX);
	}
	if (program.mode !== 'choice') {
		return refusal('`programId` was sent to a form pinned to one cause.', PROGRAM_PINNED_FIX);
	}
	if (!program.options.some((option) => option.id === value)) {
		return refusal(
			`\`programId\` is ${describe(value)}, which is not a cause this form offers.`,
			PROGRAM_ID_FIX
		);
	}
	return { ok: true, value };
}

const PAGE_PROGRAM_ID = z
	.string({
		error: (issue) => `\`pageProgramId\` is ${describe(issue.input)}, which is not a string.`
	})
	.optional();

const PAGE_PROGRAM_ID_FIX =
	'Send the id of the program the page was drawn for, or leave the field out on any page that is ' +
	'not a program’s own.';

/**
 * the challenge token, carried and never touched.
 *
 * no trim: a token altered on the way through is a token Cloudflare will not recognise, and
 * whether it is one at all is the challenge module's answer rather than this one's.
 */
const TURNSTILE_TOKEN = z
	.string({
		error: (issue) => `\`turnstileToken\` is ${describe(issue.input)}, which is not a string.`
	})
	.optional();

/** the solved proof of work, carried and never touched for the same reason as the token above. */
const ALTCHA_PAYLOAD = z
	.string({
		error: (issue) => `\`altchaPayload\` is ${describe(issue.input)}, which is not a string.`
	})
	.optional();

/**
 * a submitted body as a quotable request, or a sentence naming what to change.
 *
 * one problem at a time rather than all of them, which is the opposite call from `parseContact` and
 * `parseFormInput` and for a reason those two do not have: the reader here is an integrating agent
 * or the element's own flow, not a person looking at six inputs with six messages under them. a
 * body reaching this endpoint was assembled by code, so the first thing wrong with it is the thing
 * to fix, and reporting five more costs a sentence nobody is going to act on.
 *
 * every message names the field as the wire spells it — `amountMinor`, not `total_minor` — because
 * that is what whoever is reading has in front of them. CLAUDE.md: a 4xx names the offending value
 * and where to fix it.
 */
export function parseQuoteRequest(body: unknown, config: FormConfig): QuoteInputResult {
	const shape = BODY.safeParse(body);
	if (!shape.success) {
		return refusal(
			'The request body is not a JSON object.',
			'POST a JSON object with `amountMinor`, `currency`, `frequency`, `method`, `coversFee`, `email`, ' +
				'`firstName`, `lastName` and `consentedToContact`, under `content-type: application/json`.'
		);
	}
	const posted: Record<string, unknown> = shape.data;

	const whole = MINOR_UNITS.safeParse(posted.amountMinor);
	if (!whole.success) return refusal(first(whole.error), MINOR_UNITS_FIX);
	const frequency = OFFERED_FREQUENCY.safeParse(posted.frequency);
	if (!frequency.success) {
		return refusal(
			first(frequency.error),
			`Send one of ${quoted(FREQUENCIES)}. \`GET\` on this form's config route reports which of ` +
				'them this form offers, and one staff turned off is refused.'
		);
	}

	const method = OFFERED_METHOD.safeParse(posted.method);
	if (!method.success) {
		return refusal(
			first(method.error),
			`Send one of ${quoted(OFFERED_PAYMENT_METHODS)}. \`GET\` on this form's config route reports ` +
				'which of them this form offers, and one staff turned off is refused.'
		);
	}

	const currency = parseCurrency(posted, method.data, config);
	if (!currency.ok) return currency;

	// after the currency, which is what the amount's bounds are stated in.
	const amount = withinFormBounds(config, currency.value).safeParse(whole.data);
	if (!amount.success) return refusal(first(amount.error), rangeFix(currency.value));

	const authorization = parseAuthorization(posted, method.data, frequency.data);
	if (!authorization.ok) return authorization;

	const coin = parseCoin(posted, method.data, frequency.data);
	if (!coin.ok) return coin;

	const coversFee = COVERS_FEE.safeParse(posted.coversFee);
	if (!coversFee.success) return refusal(first(coversFee.error), COVERS_FEE_FIX);

	const contribution = parseContribution(posted, config, currency.value);
	if (!contribution.ok) return contribution;

	const giver = parseGiver(posted, config);
	if (!giver.ok) return giver;

	return {
		ok: true,
		value: {
			amountMinor: amount.data,
			currency: currency.value.code,
			frequency: frequency.data,
			method: method.data,
			coversFee: coversFee.data,
			contributionMinor: contribution.value,
			...giver.value,
			authorization: authorization.value,
			coin: coin.value
		}
	};
}

const COVERS_FEE_FIX =
	'Send `true` when the donor is paying the processing fee on top of their gift, `false` when ' +
	'the organization absorbs it.';

/**
 * who is giving and what they said about the gift — every field a gift carries whichever rail it is
 * on, read in the order `parseQuoteRequest` reads them, so a pledge and a payment are
 * refused alike for the same field.
 */
function parseGiver(
	posted: Record<string, unknown>,
	config: FormConfig
): { readonly ok: true; readonly value: Giver } | Refusal {
	const consentedToContact = CONSENTED_TO_CONTACT.safeParse(posted.consentedToContact);
	if (!consentedToContact.success) {
		return refusal(
			first(consentedToContact.error),
			'Send the donor’s own answer: `true` where they asked to be written to, `false` where they ' +
				'were asked and declined, and `null` where you never asked. Pre-ticked consent is not ' +
				'consent under GDPR, and `false` is a donor who said no rather than one nobody asked.'
		);
	}

	const note = NOTE.safeParse(posted.note);
	if (!note.success) {
		return refusal(
			first(note.error),
			'Send the donor’s message as a string, or leave the field out entirely.'
		);
	}
	// the cap is measured on what arrived rather than on the trimmed message: it exists to stop a
	// stranger making the field arbitrarily large, and whitespace costs the same bytes. an absent
	// note is a note of no characters, which is why this runs over every case rather than only the
	// one that sent a string.
	const bounded = NOTE_LENGTH.safeParse(note.data ?? '');
	if (!bounded.success) {
		return refusal(first(bounded.error), `Send at most ${MAX_NOTE} characters.`);
	}
	// a message of nothing but whitespace is no message. `.trim()` is unicode-aware where a sqlite
	// check could not be, which is the reason this holds here rather than on the column.
	const message = note.data?.trim() ?? '';

	const notePublic = NOTE_PUBLIC.safeParse(posted.note_public);
	if (!notePublic.success) return refusal(first(notePublic.error), NOTE_CONSENT_FIX);
	const noteAnonymous = NOTE_ANONYMOUS.safeParse(posted.note_anonymous);
	if (!noteAnonymous.success) return refusal(first(noteAnonymous.error), NOTE_CONSENT_FIX);
	// a box over no note shows nothing, and Anonymous without Show my note is a private note: the
	// columns' checks refuse anonymous without public (../db/schema.ts).
	const noteOnPage: NoteOnPage | undefined =
		message === '' || notePublic.data !== true
			? undefined
			: noteAnonymous.data === true
				? 'anonymous'
				: 'named';

	const tribute = parseTribute(posted);
	if (!tribute.ok) return tribute;

	const pageProgram = PAGE_PROGRAM_ID.safeParse(posted.pageProgramId);
	if (!pageProgram.success) return refusal(first(pageProgram.error), PAGE_PROGRAM_ID_FIX);

	const submittedProgram = PROGRAM_ID.safeParse(posted.programId);
	if (!submittedProgram.success) return refusal(first(submittedProgram.error), PROGRAM_ID_FIX);
	// a page program outranks the donor's pick, so a pick sent beside it is not checked against a
	// form setting it would never be credited under.
	const program =
		pageProgram.data === undefined
			? parseProgramId(submittedProgram.data, config)
			: ({ ok: true, value: undefined } as const);
	if (!program.ok) return program;

	const turnstileToken = TURNSTILE_TOKEN.safeParse(posted.turnstileToken);
	if (!turnstileToken.success) {
		return refusal(
			first(turnstileToken.error),
			'Send the token the Turnstile widget produced, unmodified.'
		);
	}

	const altchaPayload = ALTCHA_PAYLOAD.safeParse(posted.altchaPayload);
	if (!altchaPayload.success) {
		return refusal(
			first(altchaPayload.error),
			'Send the payload the ALTCHA widget produced, unmodified.'
		);
	}

	// the donor goes through the same parser /admin's create form uses, so `display_name` is derived
	// by the one function that derives it and the branded `ParsedContact` a write needs cannot be
	// assembled any other way. `kind` is not on the wire and is not a donor's decision: a donation
	// form asks for a first name, a last name and an address, which is an individual.
	const donorValues: ContactFormValues = { kind: 'individual' };
	// assigned only where a string arrived, because `exactOptionalPropertyTypes` makes an explicit
	// `undefined` a different thing from an absent key — and the parser's own "missing" branch is
	// the one that should answer for a field nobody sent.
	if (typeof posted.firstName === 'string') donorValues.first_name = posted.firstName;
	if (typeof posted.lastName === 'string') donorValues.last_name = posted.lastName;
	if (typeof posted.email === 'string') donorValues.primary_email = posted.email;
	const parsedDonor = parseContact(donorValues);
	if (!parsedDonor.ok) {
		// the parser's keys are column names and its messages are written for a fundraiser reading a
		// form in /admin. what an agent needs is the wire field, so the key is mapped back to the
		// name it was posted under and the parser's own sentence is carried as the reason.
		const [field = 'first_name', reason = ''] = firstReported(parsedDonor.errors);
		return refusal(
			`\`${WIRE_FIELD[field] ?? field}\` was not accepted: ${reason}`,
			'Send the donor’s own first name, last name and email address. Either name alone is enough; ' +
				'the address is what a receipt goes to.'
		);
	}
	if (parsedDonor.value.primaryEmail === null) {
		// `parseContact` treats an address as optional, because a staff member entering a cheque may
		// not have one. a gift taken through a form is not that case: the address is the only way the
		// receipt reaches the donor, and it is what the returning-donor lookup matches on.
		return refusal(
			'`email` is empty, and a gift taken through a donation form needs one.',
			'Send the donor’s email address. It is what the receipt is sent to and what a repeat gift ' +
				'is matched against.'
		);
	}

	const donorAddress = parseDonorAddress(posted.donorAddress, config);
	if (!donorAddress.ok) return donorAddress;

	return {
		ok: true,
		value: {
			donor: parsedDonor.value,
			donorAddress: donorAddress.value,
			consentedToContact: consentedToContact.data,
			note: message === '' ? undefined : message,
			noteOnPage,
			tribute: tribute.value,
			programId: program.value,
			pageProgramId: pageProgram.data,
			turnstileToken: turnstileToken.data,
			altchaPayload: altchaPayload.data
		}
	};
}

const DONOR_ADDRESS_FIELDS = ['street', 'city', 'state', 'postalCode', 'country'] as const;

const DONOR_ADDRESS_FIX =
	'Send `donorAddress` as an object with `country`, `street`, `city`, `postalCode` (and `state` for United States).';

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null) return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function parseDonorAddress(
	raw: unknown,
	config: FormConfig
): { readonly ok: true; readonly value: PostalAddress | null } | Refusal {
	const required = config.askDonorAddress === true;
	if (raw === undefined || raw === null) {
		if (!required) return { ok: true, value: null };
		return refusal(
			'`donorAddress` is missing, and this form asks for a postal address.',
			DONOR_ADDRESS_FIX
		);
	}
	if (!isPlainObject(raw)) {
		return refusal(
			`\`donorAddress\` is ${describe(raw)}, which is not an object.`,
			DONOR_ADDRESS_FIX
		);
	}

	const values: Record<(typeof DONOR_ADDRESS_FIELDS)[number], string> = {
		street: '',
		city: '',
		state: '',
		postalCode: '',
		country: ''
	};
	for (const field of DONOR_ADDRESS_FIELDS) {
		const entry = raw[field];
		if (entry === undefined) continue;
		if (typeof entry !== 'string') {
			return refusal(
				`\`donorAddress.${field}\` is ${describe(entry)}, which is not a string.`,
				`Send \`donorAddress.${field}\` as a string, or leave it out where optional.`
			);
		}
		const max = DONOR_ADDRESS_MAX[field];
		// measure raw length before folding/trimming so whitespace padding cannot bypass the cap.
		if (entry.length > max) {
			return refusal(
				`\`donorAddress.${field}\` is ${entry.length} characters, over the ${max}-character maximum.`,
				`Send at most ${max} characters for \`donorAddress.${field}\`.`
			);
		}
		values[field] = entry.replace(WHITESPACE_RUN, ' ').trim();
	}

	const unknownCountry = () =>
		refusal(
			'`donorAddress.country` does not match a supported country name.',
			'Send an English country name such as `United States`.'
		);
	const unknownUsState = () =>
		refusal(
			'`donorAddress.state` does not match a US state or District of Columbia.',
			'Send a two-letter US state code such as `TX`, or the full state name.'
		);

	if (required) {
		if (values.country === '') {
			return refusal('`donorAddress.country` is required.', DONOR_ADDRESS_FIX);
		}
		const country = matchCountryName(values.country);
		if (country === null) return unknownCountry();
		if (values.street === '') {
			return refusal('`donorAddress.street` is required.', DONOR_ADDRESS_FIX);
		}
		if (values.city === '') {
			return refusal('`donorAddress.city` is required.', DONOR_ADDRESS_FIX);
		}
		let state: string | null;
		if (country === UNITED_STATES) {
			if (values.state === '') {
				return refusal(
					'`donorAddress.state` is required for United States addresses.',
					'Send a two-letter US state code such as `TX`, or the full state name.'
				);
			}
			const matched = matchUsState(values.state);
			if (matched === null) return unknownUsState();
			state = matched;
		} else {
			state = values.state === '' ? null : values.state;
		}
		if (values.postalCode === '') {
			return refusal('`donorAddress.postalCode` is required.', DONOR_ADDRESS_FIX);
		}
		return {
			ok: true,
			value: {
				street: values.street,
				city: values.city,
				state,
				postalCode: values.postalCode,
				country
			}
		};
	}

	if (
		values.street === '' &&
		values.city === '' &&
		values.state === '' &&
		values.postalCode === '' &&
		values.country === ''
	) {
		return { ok: true, value: null };
	}
	const country = values.country === '' ? null : matchCountryName(values.country);
	if (values.country !== '' && country === null) return unknownCountry();
	const state =
		values.state === ''
			? null
			: country === UNITED_STATES
				? matchUsState(values.state)
				: values.state;
	if (country === UNITED_STATES && values.state !== '' && state === null) return unknownUsState();
	return {
		ok: true,
		value: {
			street: values.street === '' ? null : values.street,
			city: values.city === '' ? null : values.city,
			state,
			postalCode: values.postalCode === '' ? null : values.postalCode,
			country
		}
	};
}

/** a pledge field the donor fills in, which a refusal names so the form can mark that box. */
export type PledgeField = 'ticker' | 'shares' | 'custodian';

/** a pledge body that was not accepted; `field` is set where the donor's own entry is at fault. */
export type PledgeRefusal = Refusal & { readonly field?: PledgeField };

/** a pledge that may be saved, or the first thing wrong with it. */
export type PledgeInputResult =
	| { readonly ok: true; readonly value: ParsedPledgeRequest }
	| PledgeRefusal;

const PLEDGE_METHOD = z.enum(PLEDGE_RAILS, {
	error: (issue) =>
		`\`method\` is ${describe(issue.input)}, which is not a rail a gift is pledged on.`
});

/** minted by the form, so a resend of the same press names the pledge it already saved. */
const PLEDGE_ID = z.uuid({
	error: (issue) => `\`pledgeId\` is ${describe(issue.input)}, which is not a UUID.`
});

const PLEDGE_ID_FIX =
	'Mint one UUID per pledge before you send it (`crypto.randomUUID()`), and send that same id ' +
	'again on every retry of it.';

/** the SEC's symbols run to ten characters; twenty bounds a stranger's string with room to spare. */
const MAX_TICKER = 20;

const TICKER = z
	.string({ error: (issue) => `\`ticker\` is ${describe(issue.input)}, which is not a string.` })
	.trim()
	.min(1, { error: '`ticker` is empty, and a stock gift names the stock it gives.' })
	.max(MAX_TICKER, { error: `\`ticker\` is over the ${MAX_TICKER}-character maximum.` });

const TICKER_FIX =
	'Send `ticker` as one `symbol` from `GET /api/v1/forms/{formId}/tickers`, the list this ' +
	'deployment takes stock gifts in.';

const SHARES_FIX = `Send \`shares\` as decimal text above zero and at most ${MAX_SHARES.toLocaleString('en-US')}, with at most ${SHARE_DECIMALS} decimal places: \`"50"\` or \`"12.5"\`, never a number.`;

const CUSTODIAN_FIX = `Send the name of the donor’s IRA custodian, 1 to ${MAX_CUSTODIAN} characters once trimmed.`;

/**
 * a submitted stock or IRA (QCD) body as a pledge to save, or a sentence naming what to change.
 *
 * the same rules every gift is under, through the same pieces: the cadence vocabulary, the stray
 * fund and coin fields refused, the form's own bounds on an amount, and `parseGiver` for the donor
 * and everything they said. what it adds is what each rail pledges — shares of a ticker, or an
 * amount from a custodian — and that a pledge is one-time, since nothing collects one again.
 *
 * a stock gift carries no `amountMinor` and no bounds: the donor states shares, and its value is
 * what staff record when the shares arrive. `coversFee` is read where it is sent and changes nothing,
 * since neither rail has a fee.
 *
 * whether the ticker is one this deployment lists, and whether the rail is on, are reads, so they
 * are the caller's (`mintQuote` in ./quote.ts).
 */
export function parsePledgeRequest(body: unknown, config: FormConfig): PledgeInputResult {
	const shape = BODY.safeParse(body);
	if (!shape.success) {
		return refusal(
			'The request body is not a JSON object.',
			'POST a JSON object under `content-type: application/json`.'
		);
	}
	const posted: Record<string, unknown> = shape.data;

	const method = PLEDGE_METHOD.safeParse(posted.method);
	if (!method.success) {
		return refusal(first(method.error), `Send one of ${quoted(PLEDGE_RAILS)}.`);
	}
	const rail: PledgeRail = method.data;

	const pledgeId = PLEDGE_ID.safeParse(posted.pledgeId);
	if (!pledgeId.success) return refusal(first(pledgeId.error), PLEDGE_ID_FIX);

	const frequency = OFFERED_FREQUENCY.safeParse(posted.frequency);
	if (!frequency.success)
		return refusal(first(frequency.error), `Send \`frequency\` \`one_time\`.`);
	if (frequency.data !== 'one_time') {
		const gift = rail === 'stock' ? 'a stock gift' : 'an IRA (QCD) gift';
		return refusal(
			`\`frequency\` is \`${frequency.data}\`, and ${gift} is one-time.`,
			`Send \`frequency\` \`one_time\` on \`method\` \`${rail}\`. A gift that repeats is given on another rail.`
		);
	}

	const pledged = rail === 'stock' ? parseStockPledge(posted) : parseIraPledge(posted, config);
	if (!pledged.ok) return pledged;

	const authorization = parseAuthorization(posted, rail, frequency.data);
	if (!authorization.ok) return authorization;
	const coin = parseCoin(posted, rail, frequency.data);
	if (!coin.ok) return coin;

	const coversFee = COVERS_FEE.optional().safeParse(posted.coversFee);
	if (!coversFee.success) return refusal(first(coversFee.error), COVERS_FEE_FIX);

	const contribution = NO_PLEDGE_CONTRIBUTION.safeParse(posted.contributionMinor);
	if (!contribution.success) {
		return refusal(first(contribution.error), NO_PLEDGE_CONTRIBUTION_FIX);
	}

	const giver = parseGiver(posted, config);
	if (!giver.ok) return giver;

	return {
		ok: true,
		value: { pledgeId: pledgeId.data, pledged: pledged.value, giver: giver.value }
	};
}

/** the ticker, spelled as the list holds it (`BRK.B` as `BRK-B`), and the shares in millionths. */
function parseStockPledge(
	posted: Record<string, unknown>
): { readonly ok: true; readonly value: PledgedInput } | PledgeRefusal {
	if (posted.amountMinor !== undefined) {
		return refusal(
			'`amountMinor` was sent with `method` `stock`, and a stock gift has no amount: its value is set when the shares arrive.',
			'Leave `amountMinor` out and send `shares` instead.'
		);
	}
	const ticker = TICKER.safeParse(posted.ticker);
	if (!ticker.success) return fieldRefusal('ticker', first(ticker.error), TICKER_FIX);

	if (typeof posted.shares !== 'string') {
		return fieldRefusal(
			'shares',
			`\`shares\` is ${describe(posted.shares)}, which is not decimal text.`,
			SHARES_FIX
		);
	}
	const millionths = sharesFromText(posted.shares);
	if (millionths === null) {
		return fieldRefusal(
			'shares',
			'`shares` is not a number of shares above zero with at most six decimal places, within the most one pledge may name.',
			SHARES_FIX
		);
	}
	return {
		ok: true,
		value: { method: 'stock', ticker: asSecSymbol(ticker.data), sharesMillionths: millionths }
	};
}

/** the amount, held to the bounds of its currency, and the custodian folded onto one line. */
function parseIraPledge(
	posted: Record<string, unknown>,
	config: FormConfig
): { readonly ok: true; readonly value: PledgedInput } | PledgeRefusal {
	const whole = MINOR_UNITS.safeParse(posted.amountMinor);
	if (!whole.success) return refusal(first(whole.error), MINOR_UNITS_FIX);
	const currency = parseCurrency(posted, 'ira_qcd', config);
	if (!currency.ok) return currency;
	const within = withinFormBounds(config, currency.value).safeParse(whole.data);
	if (!within.success) return refusal(first(within.error), rangeFix(currency.value));

	const custodian = tributeText(posted.custodian, 'custodian', MAX_CUSTODIAN, {
		singleLine: true
	});
	if (!custodian.ok) return fieldRefusal('custodian', custodian.message, CUSTODIAN_FIX);
	if (custodian.value === '') {
		return fieldRefusal(
			'custodian',
			'`custodian` is empty, and an IRA (QCD) gift names the custodian that sends it.',
			CUSTODIAN_FIX
		);
	}
	return {
		ok: true,
		value: { method: 'ira_qcd', amountMinor: within.data, custodian: custodian.value }
	};
}

function fieldRefusal(field: PledgeField, message: string, fix: string): PledgeRefusal {
	return { ok: false, message, fix, field };
}

/**
 * the wire's name for a field `parseContact` reports under a column name.
 *
 * the two vocabularies are deliberately different — the contact parser's keys are the `contact`
 * table's columns, and `QuoteRequest` in packages/form/src/v1.ts is camelCase and permanent — so the map is
 * the seam between them rather than a translation anyone should do at a call site.
 *
 * its key order is also the order `firstReported` picks in — see there.
 */
const WIRE_FIELD: Record<string, string> = {
	first_name: 'firstName',
	last_name: 'lastName',
	primary_email: 'email',
	display_name: 'firstName'
};

/**
 * the one field out of a rejected contact this refusal speaks about, and its sentence.
 *
 * `parseContact` reports every offending field at once and this endpoint reports one, so one of
 * them has to be chosen. the order is `WIRE_FIELD`'s own — the order the fields appear on the wire
 * — rather than the order the parser happened to fill its map in, which is issue order and would
 * make the answer depend on which check inside another module ran first. anything the parser
 * reports that has no wire name falls through to whatever it listed first, so a field added there
 * is still spoken about rather than silently swallowed.
 */
function firstReported(
	errors: Readonly<Record<string, string | undefined>>
): [string, string] | [] {
	for (const field of Object.keys(WIRE_FIELD)) {
		const reason = errors[field];
		if (reason !== undefined) return [field, reason];
	}
	for (const [field, reason] of Object.entries(errors)) {
		if (reason !== undefined) return [field, reason];
	}
	return [];
}

/** the sentence a rejected parse leads with — each schema above declares its own, per check. */
function first(error: z.ZodError): string {
	return error.issues[0]?.message ?? '';
}

/**
 * a rejected value as a message may name it: its type, or the value itself when it is a number or
 * a boolean.
 *
 * a string is never echoed. every one of these fields is a stranger's, on an unauthenticated path,
 * and the length check that would bound it is the one that just failed — so the sentence says what
 * kind of thing arrived and the caller, who sent it, already knows what was in it.
 */
function describe(value: unknown): string {
	if (value === undefined) return 'missing';
	if (value === null) return 'null';
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	if (Array.isArray(value)) return 'an array';
	return `a ${typeof value}`;
}

/** a vocabulary as a message names it: every member, quoted, joined with `or`. */
function quoted(values: readonly string[]): string {
	return values.map((value) => `\`${value}\``).join(' or ');
}

function refusal(message: string, fix: string): Refusal {
	return { ok: false, message, fix };
}
