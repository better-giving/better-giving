import { type CSSProperties, Fragment } from 'react';
import { SheetLayout } from '../components/layout';
import { formatDate, formatFigure } from '../format';
import type { EmailTemplate } from '../template';
import {
	BORDER_WIDTH,
	box,
	DIVIDER,
	FONT_MONO,
	INK_MUTED,
	LINK,
	RECEIPT_CLOSING_LINE,
	RECEIPT_LINE,
	RECEIPT_NOTE_GAP,
	RECEIPT_REFERENCE_LINE,
	SPACE_1,
	SPACE_2,
	SPACE_6,
	SPACE_7,
	SPACE_8,
	TEXT_BODY,
	TEXT_CODE,
	TEXT_REFERENCE,
	WEIGHT_BOLD
} from '../tokens';
import { type AddressParts, addressLine, type PostalAddress, postalAddressLine } from './address';
import { coinAmountShown } from './coin-amount';
import { withoutNetwork } from './coin-name';
import { giftPageLine } from './gift-page';
import { greetingFor } from './greeting';
import { standardThanks } from './standard-thanks';

// the donor's receipt — the one document this app produces that somebody else files with a
// tax authority.
//
// pure: no database, no clock, no I/O, no randomness. it takes a model and returns a subject and
// two arms, the same discipline packages/app/src/lib/server/ledger/posting.ts states for `post()`,
// and for a sharper reason here: a template that read the profile itself would be a template that
// could render a different receipt for the same gift depending on when it ran, and the whole value
// of a receipt is that it is reproducible. the caller reads the row; this decides what it says.
//
// it refuses nothing. a gift whose record contradicts itself — a fair market value with nothing
// recorded as provided, a value larger than the payment it came out of, an organisation whose
// details are not saved — is refused by the caller, which is where the words for a gap and the
// backlog it leaves behind both live. this renders what it is given.
//
// ---------------------------------------------------------------------------
// what is on a receipt and why — the content below is researched and settled, not sketched.
//
// required on every one: the organization's legal name, the amount or what was given, a
// goods-or-services statement, and the date of the contribution.
//
// it is a short letter with a record under it. the letter is the charity's: its own message, or a
// standard thank-you, signed with its name. the record is under its own title and a line, one fact
// to a line, each a label and its value: when the gift was made and its ID, who issued the receipt,
// who gave, the money, and what came back.
//
// the EIN and the address are not legally required and are printed anyway. donors verify a
// charity through the IRS's Tax Exempt Organization Search, which is keyed on the number, and
// a receipt without one is the receipt that comes back with a question attached. the address
// is not required for a cash gift either; it is what makes the document read as coming from
// an institution.
//
// exactly one line of money is bold throughout: what the gift came to. a sum stands under its
// parts, and a gift that was not money states what was given right over its value.
//
// $250 is per contribution, never aggregated — a donor who gives $100 three times has no
// $250 gift. so one template serves every size and there is no branch on amount for the
// acknowledgement itself. the single amount branch in this file is §6115's, below, which is a
// different rule with a different threshold.
//
// the goods-or-services statement always prints, in one of four forms: what was provided and a
// good-faith estimate of its fair market value, as two lines under the money; or a closing sentence
// that nothing was, that the only benefit was an intangible religious one, or an IRA (QCD) gift's
// own (`QCD_GOODS_STATEMENT`). there is no "leave it out" case — the statement is what makes the
// document a receipt.
//
// this is not legal advice and a tax professional reviews the final copy. that sentence
// belongs in this comment and not in the email: a disclaimer on a receipt is a receipt a
// donor's accountant queries.
// ---------------------------------------------------------------------------

/**
 * what, if anything, the donor got back.
 *
 * a closed union rather than a nullable description, because "no goods or services" is a
 * positive statement the receipt has to make, not the absence of one. an optional field
 * would let a caller pass nothing and mean either "nothing was provided" or "nobody
 * recorded it", and only the first of those is safe to print.
 */
export type GoodsOrServices =
	| { readonly kind: 'none' }
	| {
			readonly kind: 'provided';
			/** what the donor received, in their words — "two gala tickets", "a tote bag". */
			readonly description: string;
	  }
	| { readonly kind: 'intangible_religious' };

/**
 * who sent it, as the receipt prints them.
 *
 * the name, the EIN, the street, the city and the country are `string`s and not nullable, so no
 * line can print a label with nothing after it. the caller is what proves them: a deployment whose
 * organisation details are unsaved has no receipt to print, and finding that out is the caller's
 * job.
 */
export interface ReceiptOrg extends AddressParts {
	readonly legalName: string;
	/** printed under the label `EIN`, exactly as the caller stored it — nothing here reformats it. */
	readonly taxId: string;
}

/** the gift, as the `donation` row holds it. */
export interface ReceiptContribution {
	/** `donation.total_minor` — the gross payment, which is what §6115's threshold measures. */
	readonly totalMinor: number;
	/**
	 * `donation.fee_minor` — the processing fee the donor chose to add, included in `totalMinor`, and
	 * zero where nobody covered one. never the fee the processor took. a money gift that has one
	 * states the donation and the fee over their sum, because a donor who picked 100 would otherwise
	 * find a total they don't know.
	 */
	readonly coveredFeeMinor: number;
	/**
	 * `donation.non_deductible_minor` — the good-faith estimate of the fair market value of
	 * anything the donor received back, and the only source for that figure.
	 *
	 * `donation.tax_minor` (the deductible remainder) is deliberately not in this model. the
	 * required §6115 disclosure is a statement — that the deductible amount is limited to the
	 * excess of the payment over the value received — and not a figure the charity computes for
	 * the donor. carrying a stored deductible amount would mean printing two numbers that can
	 * disagree with each other by a rounding error, on the one document where the arithmetic
	 * has to hold. so this template prints the payment and the value received, and says how the
	 * two relate.
	 */
	readonly nonDeductibleMinor: number;
	/** ISO-4217, uppercase — `donation.currency`, whose check already enforces the shape. */
	readonly currency: string;
	/** `donation.received_at` — the business date of the gift, which is the tax year it lands in. */
	readonly receivedAt: Date;
}

/**
 * what a gift was given for — the phrase, and the person it names.
 *
 * `label` is the phrase already worded — "In honor of", "In memory of" — and not a kind anything
 * in this package maps. the two words are the donor's own vocabulary, which the app states where
 * the donor was asked in; a lookup here would be a second copy of it, one word apart, printing a
 * true document for half of them.
 *
 * shared with ./tribute.tsx and ./grant.ts, so no two mails about one gift can word it two ways.
 */
export interface Dedication {
	readonly label: string;
	readonly honoree: string;
}

/**
 * what arrived on a gift given in crypto: the coin and how much of it.
 *
 * the dollar figure is not here. it is `ReceiptContribution.totalMinor`, which on this rail is the
 * value of what arrived at the moment it arrived, and the receipt prints it as approximate.
 */
export interface CryptoReceived {
	/** the coin's name as the processor lists it, or its code, uppercased, where the list lacks it. */
	readonly coinName: string;
	/** the network it travelled on, or `null` where the payment names none. */
	readonly network: string | null;
	/** the exact amount as a canonical decimal string, rounded to print by ./coin-amount.ts. */
	readonly coinAmount: string;
}

/**
 * a gift that arrived as a pledge said it would.
 *
 * `stock`: the count and the ticker, printed over `ReceiptContribution.totalMinor`, their value on
 * the day they arrived as the organisation recorded it, printed as approximate.
 *
 * `ira_qcd`: the amount as on any gift, named as a donation from the donor's IRA, with
 * `QCD_GOODS_STATEMENT` as its goods-or-services sentence.
 */
export type PledgeReceived =
	| {
			readonly method: 'stock';
			readonly ticker: string;
			/** how many, as decimal text with no separators: `50`, `12.5`. at most six decimals. */
			readonly shares: string;
	  }
	| { readonly method: 'ira_qcd' };

export interface ReceiptData {
	readonly org: ReceiptOrg;
	/**
	 * the gift's own ID, exactly as stored: what a donor names the gift by when they write to the
	 * charity, and what staff open it by.
	 */
	readonly transactionId: string;
	/** who to address it to. `null` prints a neutral greeting rather than "Dear null". */
	readonly donorName: string | null;
	/**
	 * the donor's postal address, or `null` where none was collected. a required key with a nullable
	 * value, for `tribute`'s reason: a caller that forgot it would silently omit what was recorded.
	 */
	readonly donorAddress: PostalAddress | null;
	/**
	 * what the charity says to its donors in place of the standard thank-you, or `null` where it has
	 * written nothing. plain text: a blank line starts a paragraph and a single break stays one. a
	 * required key, so a caller that forgot it cannot send the standard words over the charity's own.
	 */
	readonly message: string | null;
	readonly contribution: ReceiptContribution;
	readonly goodsOrServices: GoodsOrServices;
	/**
	 * who the gift was given in honor or in memory of, or `null` where it was given for nobody.
	 *
	 * a required key with a nullable value: a caller that forgot it would otherwise print a receipt
	 * silently missing a fact the donor stated, and the gift most likely to be dedicated is the one
	 * somebody reads closest.
	 *
	 * it names the honoree and nothing else. the person the donor asked us to tell is a third
	 * party — their name and their address, typed into a form — and this document goes to the
	 * donor, so there is no field here for either and none may be added.
	 */
	readonly tribute: Dedication | null;
	/**
	 * what the organisation calls the cause this gift went to, or `null` where the form recorded
	 * none.
	 *
	 * a required key with a nullable value, for `tribute`'s reason: a caller that forgot it would
	 * print a receipt silently missing what the donor chose, on the one document they keep.
	 *
	 * the name and nothing else. it is the fundraiser's own wording — the same string a donor read
	 * on the form — and this template neither looks one up nor falls back to one: a gift recorded
	 * against no cause has no line here, and a gift recorded against a cause that has since been
	 * retired prints the name it was given under.
	 */
	readonly program: string | null;
	/**
	 * the coin, its network and the amount a crypto gift arrived as, or `null` on every other rail.
	 *
	 * a required key with a nullable value, for `tribute`'s reason: a caller that forgot it would
	 * print a crypto gift as a bare dollar amount, and a donor holding a wallet record of coins
	 * could match nothing on it.
	 */
	readonly crypto: CryptoReceived | null;
	/**
	 * the pledge a received stock or IRA (QCD) gift was, or absent on every other rail, whose
	 * receipt is unchanged by it.
	 */
	readonly pledge?: PledgeReceived;
	/**
	 * the address of the donor's own page for this gift, where the filing details an employer's
	 * giving portal asks for are printed. given, the letter carries the employer match sentence;
	 * absent, it does not.
	 */
	readonly giftPageUrl?: string;
	/**
	 * how often the gift repeats, or absent on a one-time gift. given beside `giftPageUrl`, the
	 * letter says the page is where the donor cancels it; without a page it says nothing.
	 */
	readonly repeats?: 'monthly' | 'yearly';
}

/**
 * §6115's threshold, in minor units: a quid pro quo contribution over $75 must carry the
 * disclosure, and it must be "in a manner likely to come to the attention of the donor" —
 * which is why it has a heading of its own in both arms below and is not in the closing line.
 *
 * over, not at: a payment of exactly $75.00 does not trigger it.
 *
 * it is compared against the gross payment, not against the deductible part. that is the
 * rule, and it is the one people get wrong: a $90 dinner ticket worth $60 is a $90 payment,
 * so it discloses, even though only $30 of it is a contribution.
 *
 * denominated in US dollars and applied to whatever currency the gift is in. §6115 is a US
 * rule and this is a US number; a deployment taking another currency compares its minor units
 * against 7500, which under-discloses in a currency worth more than the dollar (EUR, GBP, CHF)
 * and over-discloses in one worth less. under-disclosing is the costly direction — a penalty per
 * contribution against a sentence a donor did not need — and every form charges USD today
 * (`FORM_CURRENCY` in packages/app/src/lib/forms/amounts.ts).
 */
const QUID_PRO_QUO_THRESHOLD_MINOR = 7500;

/** one line of the record, in print order. */
interface Line {
	/** `null` on the value of a gift that was not money, and on the custodian's sentence. */
	readonly label: string | null;
	readonly value: string;
	/** the end of `value` that never breaks across two lines: a figure with its unit, a country. */
	readonly unbroken?: string;
	/**
	 * `reference`: small and gray, a fact somebody looks up rather than reads. `total`: bold
	 * throughout, the one line of money the gift came to. absent: a bold label and a plain value.
	 */
	readonly tone?: 'reference' | 'total';
	/** an identifier, read character by character. */
	readonly code?: true;
	/** the sum of the lines over it, under a rule in the HTML arm. */
	readonly sum?: true;
}

/** a figure in one of the record's lines. */
const figure = (label: string | null, value: string): Line => ({ label, value, unbroken: value });

/** the receipt, as a subject and two arms. */
export function template(data: ReceiptData): EmailTemplate {
	const { org, contribution, goodsOrServices: goods } = data;
	const pledge = data.pledge ?? null;
	const donorAddress = data.donorAddress === null ? null : postalAddressLine(data.donorAddress);
	const donorCountry = data.donorAddress?.country?.trim();

	// every value below is decided once and used by both arms, so the text and the HTML
	// cannot say different things about the same gift.
	const copy: ReceiptCopy = {
		subject: `Your donation receipt from ${org.legalName}`,
		greeting: greetingFor(data.donorName),
		thanks: paragraphsOf(data.message ?? standardThanks(org.legalName)),
		giftPage:
			data.giftPageUrl === undefined
				? null
				: {
						url: data.giftPageUrl,
						notes: [MATCH_NOTE, ...(data.repeats === undefined ? [] : [cancelNote(data.repeats)])]
					},
		signature: org.legalName,
		record: [
			[
				{
					label: pledge === null ? LABELS.date : LABELS.dateReceived,
					value: formatDate(contribution.receivedAt),
					tone: 'reference'
				},
				{
					label: LABELS.transactionId,
					value: data.transactionId,
					tone: 'reference',
					code: true
				}
			],
			[
				{ label: LABELS.issuedBy, value: org.legalName },
				{ label: LABELS.ein, value: org.taxId, tone: 'reference', code: true },
				{
					label: LABELS.address,
					value: addressLine(org),
					unbroken: org.country,
					tone: 'reference'
				}
			],
			// each only where there is one: a label with nothing after it reads as a fact somebody
			// lost, and an unnamed donor is no reason to refuse the receipt for their gift.
			[
				...(data.donorName === null ? [] : [{ label: LABELS.donor, value: data.donorName }]),
				...(donorAddress === null
					? []
					: [
							{
								label: LABELS.donorAddress,
								value: donorAddress,
								...(donorCountry ? { unbroken: donorCountry } : {})
							}
						]),
				...(data.tribute === null
					? []
					: [
							{
								label: LABELS.dedication,
								value: `${data.tribute.label} ${data.tribute.honoree}`
							}
						]),
				...(data.program === null ? [] : [{ label: LABELS.program, value: data.program }])
			],
			moneyLines(data),
			goods.kind === 'provided'
				? [
						{ label: LABELS.inExchange, value: goods.description },
						figure(
							LABELS.fairMarketValue,
							formatFigure(contribution.nonDeductibleMinor, contribution.currency)
						)
					]
				: []
		],
		discloses: goods.kind === 'provided' && contribution.totalMinor > QUID_PRO_QUO_THRESHOLD_MINOR,
		closing:
			goods.kind === 'provided'
				? KEEP_THIS
				: `${pledge?.method === 'ira_qcd' ? QCD_GOODS_STATEMENT : GOODS_STATEMENTS[goods.kind]} ${KEEP_THIS}`
	};
	return { subject: copy.subject, text: textArm(copy), node: <ReceiptDocument {...copy} /> };
}

/** what both arms are built from, once the input has been resolved into sentences. */
interface ReceiptCopy {
	readonly subject: string;
	readonly greeting: string;
	/** the charity's message or the standard thank-you, as paragraphs, each a list of lines. */
	readonly thanks: readonly (readonly string[])[];
	/**
	 * the gift page and the sentences that link it, each a paragraph written up to `GIFT_PAGE`, or
	 * `null` where there is no page and so no sentence.
	 */
	readonly giftPage: { readonly url: string; readonly notes: readonly string[] } | null;
	readonly signature: string;
	/** the record's lines, in groups. a group with no lines is not drawn. */
	readonly record: readonly (readonly Line[])[];
	readonly discloses: boolean;
	/** the last line: the goods-or-services sentence, where nothing was provided, and keep-this. */
	readonly closing: string;
}

/** plain text as paragraphs, each a list of lines. a blank line starts a paragraph. */
function paragraphsOf(message: string): string[][] {
	return message.split(/\n\s*\n/).map((paragraph) => paragraph.split('\n'));
}

/** the title over the record, the subject's own words for the document. */
const TITLE = 'Your donation receipt';

/**
 * every label, in one place so the two arms cannot word the record differently.
 *
 * none of them may partition the payment by tax character — no deductible, non-deductible, or
 * "not part of your donation". `DISCLOSURE` below is the only sentence on this document that
 * relates the payment to what is deductible, and a narrower claim beside it would be a figure for
 * the donor's return that this template deliberately does not compute (see `nonDeductibleMinor`).
 *
 * `Dedication` is the word the donor was asked in — packages/form/src/views.ts writes
 * `Dedicate this gift` on the tick that opens the boxes. `Program` is the word a donor was offered
 * on the form, and it names what the gift went to rather than which fund it posts to.
 */
const LABELS = {
	date: 'Date',
	/** shares and a custodian's check arrive some days after the donor sent them. */
	dateReceived: 'Date received',
	transactionId: 'Transaction ID',
	issuedBy: 'Issued by',
	ein: 'EIN',
	address: 'Address',
	donor: 'Donor',
	donorAddress: 'Donor address',
	dedication: 'Dedication',
	program: 'Program',
	donation: 'Donation',
	coveredFee: 'Covered processing fee',
	total: 'Total',
	amount: 'Amount',
	item: 'Item',
	inExchange: 'You received in exchange',
	fairMarketValue: 'Estimated fair market value'
} as const;

/**
 * what the gift came to, in bold, under what it was made of or what was given.
 *
 * crypto and shares never state a covered fee: what arrived is one sum, and its value is an
 * estimate, so a split would be two made-up figures.
 */
function moneyLines({ contribution, crypto, pledge }: ReceiptData): Line[] {
	const { totalMinor, coveredFeeMinor, currency } = contribution;
	const total = formatFigure(totalMinor, currency);
	const given =
		crypto !== null
			? coinsGiven(crypto, totalMinor)
			: pledge?.method === 'stock'
				? sharesGiven(pledge.shares, pledge.ticker)
				: null;

	if (given !== null) {
		return [
			{ label: LABELS.amount, value: given },
			{ ...figure(null, `approx. ${total}`), tone: 'total' }
		];
	}
	if (pledge?.method === 'ira_qcd') {
		return [
			{ label: LABELS.item, value: 'Donation from your IRA' },
			{
				label: null,
				value: 'We received this gift from your IRA custodian on your behalf.',
				tone: 'reference'
			},
			{ ...figure(LABELS.amount, total), tone: 'total' }
		];
	}
	if (coveredFeeMinor > 0) {
		return [
			figure(LABELS.donation, formatFigure(totalMinor - coveredFeeMinor, currency)),
			figure(LABELS.coveredFee, formatFigure(coveredFeeMinor, currency)),
			{ ...figure(LABELS.total, total), tone: 'total', sum: true }
		];
	}
	return [{ ...figure(LABELS.amount, total), tone: 'total' }];
}

/**
 * `0.041873 Ethereum on Base`. the network is named only where the coin's listed name carries it,
 * so a coin with a network of its own is never `Bitcoin on Bitcoin`.
 */
function coinsGiven({ coinName, network, coinAmount }: CryptoReceived, valueMinor: number): string {
	const amount = coinAmountShown(coinAmount, valueMinor);
	const coin = network === null ? coinName : withoutNetwork(coinName, network);
	return coin === coinName ? `${amount} ${coin}` : `${amount} ${coin} on ${network}`;
}

/** `50 shares of AAPL`, `1,200 shares of AAPL`, `1 share of AAPL`. */
function sharesGiven(shares: string, ticker: string): string {
	const count = Number(shares).toLocaleString('en-US', { maximumFractionDigits: 6 });
	return `${count} ${shares === '1' ? 'share' : 'shares'} of ${ticker}`;
}

/** what to do with the document, the last words of every receipt. */
const KEEP_THIS = 'Please keep this receipt with your tax records.';

/** the letter's close, over the charity's name. */
const CLOSE = 'Warm regards,';

/**
 * the employer match sentence, in the letter and never in the record, because it is an offer and
 * not part of the gift.
 *
 * it names no employer, no ratio and no deadline: it goes to every donor, and only the employer's
 * own portal knows whether it matches.
 */
const MATCH_NOTE =
	'Does your employer match gifts? Everything their giving portal will ask for, including our ' +
	"legal name, EIN and address and this gift's date and amount, is on your";

/** where a donor cancels a repeating gift, after the employer match sentence. */
const cancelNote = (repeats: 'monthly' | 'yearly') =>
	`To see or cancel your ${repeats} gift, open your`;

/** the words each of those sentences ends on, and the link in the html arm. */
const GIFT_PAGE = 'gift page';

/**
 * the goods-or-services sentence where nothing was provided, printed on every such receipt but an
 * IRA (QCD) gift's, which prints `QCD_GOODS_STATEMENT` below instead.
 *
 * the wording follows IRS Publication 1771 closely on purpose. it is the phrasing donors'
 * accountants recognise, and "we didn't give you anything" is not the same sentence in the
 * eyes of the person auditing it.
 */
const GOODS_STATEMENTS = {
	none: 'No goods or services were provided to you in exchange for this contribution.',
	intangible_religious:
		'The only benefits you received in exchange for this contribution were intangible ' +
		'religious benefits.'
} as const;

/**
 * the goods-or-services sentence on a qualified charitable distribution from an IRA: the custodian
 * pays the organisation directly, and the donor's custodian and preparer read this sentence off the
 * receipt as the acknowledgement that nothing came back.
 */
const QCD_GOODS_STATEMENT = 'No goods or services were provided in return for this gift.';

/**
 * the §6115 disclosure itself, printed only when a quid pro quo payment cleared the
 * threshold. one string, so the two arms disclose in identical words.
 */
const DISCLOSURE =
	'The amount of your contribution that is deductible for federal income tax purposes is ' +
	'limited to the excess of the money you contributed over the value of the goods and ' +
	'services we provided to you.';

const DISCLOSURE_HEADING = 'Important for your tax return';

/** the line over the record, and the two around the disclosure. */
const TEXT_RULE = '-------------------------------------------------------------';

/**
 * the plain-text arm.
 *
 * not a fallback. it is the copy that survives being forwarded, printed and pasted into a
 * tax filing, and it is the only arm some clients ever render. the disclosure is the one part of it
 * between rules and under capitals, because this arm has no size to set a heading in and "likely to
 * come to the attention of the donor" is the standard.
 *
 * it is handed to the caller rather than stripped out of the jsx below, which is what
 * ../template.ts's optional `text` is for: none of the layout in this function survives a stripper.
 */
function textArm(copy: ReceiptCopy): string {
	const letter = [
		copy.greeting,
		...copy.thanks.map((lines) => lines.join('\n')),
		...giftPageLines(copy.giftPage),
		`${CLOSE}\n${copy.signature}`
	];
	const [dated = [], ...groups] = copy.record;
	const record = [
		[TEXT_RULE, TITLE, ...dated.map(textLine)].join('\n'),
		...groups.filter((lines) => lines.length > 0).map((lines) => lines.map(textLine).join('\n'))
	];
	const disclosure = copy.discloses
		? [[TEXT_RULE, DISCLOSURE_HEADING.toUpperCase(), '', DISCLOSURE, TEXT_RULE].join('\n')]
		: [];
	return [...letter, ...record, ...disclosure, copy.closing].join('\n\n');
}

function giftPageLines(page: ReceiptCopy['giftPage']): string[] {
	return page === null
		? []
		: page.notes.map((note) => giftPageLine(`${note} ${GIFT_PAGE}:`, page.url));
}

function textLine({ label, value }: Line): string {
	return label === null ? value : `${label}: ${value}`;
}

/** the HTML arm. same content, same order, same sentences — only the presentation differs. */
function ReceiptDocument(copy: ReceiptCopy) {
	const [dated = [], ...groups] = copy.record;
	const { giftPage } = copy;
	return (
		<SheetLayout title={copy.subject}>
			<p style={GREETING_STYLE}>{copy.greeting}</p>
			{copy.thanks.map((lines) => (
				<p key={lines.join('\n')} style={LETTER_STYLE}>
					<Broken lines={lines} />
				</p>
			))}
			{giftPage?.notes.map((note) => (
				<p key={note} style={LETTER_STYLE}>
					{note}{' '}
					<a href={giftPage.url} style={LINK_STYLE} target="_blank" rel="noopener">
						{GIFT_PAGE}
					</a>
					.
				</p>
			))}
			<p style={LETTER_STYLE}>
				{CLOSE}
				<br />
				<strong>{copy.signature}</strong>
			</p>
			<hr style={RULE_STYLE} />
			<h2 style={TITLE_STYLE}>{TITLE}</h2>
			<Group lines={dated} over={SPACE_2} />
			{groups.map((lines) =>
				lines[0] === undefined ? null : <Group key={lines[0].label} lines={lines} over={SPACE_7} />
			)}
			{copy.discloses ? (
				<>
					<h2 style={NOTE_TITLE_STYLE}>{DISCLOSURE_HEADING}</h2>
					<p style={NOTE_STYLE}>{DISCLOSURE}</p>
				</>
			) : null}
			<p style={CLOSING_STYLE}>{copy.closing}</p>
		</SheetLayout>
	);
}

/** lines with a break between each two. */
function Broken({ lines }: { readonly lines: readonly string[] }) {
	return lines.map((line, index) => (
		<Fragment key={index}>
			{index === 0 ? null : <br />}
			{line}
		</Fragment>
	));
}

/** a group of the record's lines, `over` it the space that sets it apart. */
function Group({ lines, over }: { readonly lines: readonly Line[]; readonly over: number }) {
	return lines.map((line, index) => (
		<Fragment key={line.label ?? line.value}>
			{line.sum ? <hr style={SUM_RULE_STYLE} /> : null}
			<Fact line={line} over={index === 0 ? over : line.sum ? SPACE_2 : SPACE_1} />
		</Fragment>
	));
}

/**
 * one line: its label and value in one paragraph, so stripped of every style it still reads as
 * `Donor: Ada Lovelace` on a line of its own. a total is one `<strong>` around both, because one
 * inside another is heavier still in a face that has a black weight.
 */
function Fact({ line, over }: { readonly line: Line; readonly over: number }) {
	const { label, tone } = line;
	const style: CSSProperties = {
		...(tone === 'reference' ? REFERENCE_STYLE : FACT_STYLE),
		margin: box(over, 0, 0)
	};
	const value = <Value line={line} />;
	if (tone === 'total') {
		return (
			<p style={style}>
				<strong style={BOLD_STYLE}>
					{label === null ? null : `${label}: `}
					{value}
				</strong>
			</p>
		);
	}
	return (
		<p style={style}>
			{label === null ? null : (
				<>
					<strong style={BOLD_STYLE}>{label}</strong>
					{': '}
				</>
			)}
			{line.code ? <code style={CODE_STYLE}>{value}</code> : value}
		</p>
	);
}

function Value({ line: { value, unbroken } }: { readonly line: Line }) {
	if (unbroken === undefined) return value;
	return (
		<>
			{value.slice(0, value.length - unbroken.length)}
			<span style={UNBROKEN_STYLE}>{unbroken}</span>
		</>
	);
}

/* a value with no space in it, a long name or an ID, breaks inside its line rather than widening
   the sheet past a phone; `word-break: break-word` is the same break for a client that predates
   `overflow-wrap: anywhere`. */
const BREAKS_ANYWHERE: CSSProperties = { overflowWrap: 'anywhere', wordBreak: 'break-word' };

const FACT_STYLE: CSSProperties = { ...BREAKS_ANYWHERE };
const REFERENCE_STYLE: CSSProperties = {
	...BREAKS_ANYWHERE,
	color: INK_MUTED,
	fontSize: TEXT_REFERENCE,
	lineHeight: RECEIPT_REFERENCE_LINE
};
const CODE_STYLE: CSSProperties = { fontFamily: FONT_MONO, fontSize: TEXT_CODE };
const BOLD_STYLE: CSSProperties = { fontWeight: WEIGHT_BOLD };
const UNBROKEN_STYLE: CSSProperties = { whiteSpace: 'nowrap' };

const GREETING_STYLE: CSSProperties = { ...BREAKS_ANYWHERE, margin: 0 };
const LETTER_STYLE: CSSProperties = { ...BREAKS_ANYWHERE, margin: box(SPACE_6, 0, 0) };
/* underlined, so the link is told from the sentence by more than its colour. */
const LINK_STYLE: CSSProperties = { color: LINK, textDecoration: 'underline' };

const RULE_STYLE: CSSProperties = {
	margin: box(SPACE_8, 0),
	border: 'none',
	borderTop: `${BORDER_WIDTH}px solid ${DIVIDER}`
};
const SUM_RULE_STYLE: CSSProperties = { ...RULE_STYLE, margin: box(SPACE_2, 0, 0) };

const TITLE_STYLE: CSSProperties = {
	margin: 0,
	fontSize: TEXT_BODY,
	fontWeight: WEIGHT_BOLD,
	lineHeight: RECEIPT_LINE
};
const NOTE_TITLE_STYLE: CSSProperties = { ...TITLE_STYLE, margin: box(RECEIPT_NOTE_GAP, 0, 0) };
const NOTE_STYLE: CSSProperties = { margin: box(SPACE_2, 0, 0) };
const CLOSING_STYLE: CSSProperties = {
	margin: box(SPACE_7, 0, 0),
	color: INK_MUTED,
	fontSize: TEXT_REFERENCE,
	lineHeight: RECEIPT_CLOSING_LINE
};
