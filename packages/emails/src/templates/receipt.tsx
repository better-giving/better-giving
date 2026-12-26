import { Fragment, type CSSProperties } from 'react';
import { Divider, Layout, Paragraph, SmallPrint } from '../components/layout';
import { RecordPanel, type RecordRow, recordLines } from '../components/record';
import { formatDate, formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { BLOCK_BG, BORDER_WIDTH_STRONG, box, INK, SPACE_4, SPACE_6, WEIGHT_BOLD } from '../tokens';
import { withoutNetwork } from './coin-name';
import { GiftPageSentence, giftPageLine } from './gift-page';
import { greetingFor } from './greeting';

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
// required on every one: the organization's legal name, the amount, a goods-or-services
// statement, and the date of the contribution. a gift of stock states its shares in the amount's
// place and no value (`PledgeReceived`).
//
// it is shaped as a record and not as a letter: a greeting, one thank-you naming the
// organization, then the gift as a labelled block — donor, recipient, date, amount — and the
// statutory sentences under it. no heading, because the subject already identifies the document
// and a heading repeats it word for word to somebody who has just read it. no figure above the
// block either: a number stated twice on a document somebody files is a number somebody
// reconciles.
//
// the EIN and the address are not legally required and are printed anyway. donors verify a
// charity through the IRS's Tax Exempt Organization Search, which is keyed on the number, and
// a receipt without one is the receipt that comes back with a question attached. the address
// is not required for a cash gift either; it is what makes the document read as coming from
// an institution.
//
// $250 is per contribution, never aggregated — a donor who gives $100 three times has no
// $250 gift. so one template serves every size and there is no branch on amount for the
// acknowledgement itself. the single amount branch in this file is §6115's, below, which is a
// different rule with a different threshold.
//
// the goods-or-services sentence branches exactly three ways and one of them always prints:
// nothing was provided; something was, with a description and a good-faith estimate of its
// fair market value; or the only benefit was an intangible religious one. an IRA (QCD) gift
// prints its own sentence in their place (`QCD_GOODS_STATEMENT`). there is no "leave it out"
// case — the statement is what makes the document a receipt.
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
 * every required field is a `string` and none of them is nullable, which is why there is not a
 * single `??` in this file. a nullable one would invite three, and only two of them fail safe:
 * `org.addressLine1 ?? ''` and `org.country ?? ''` produce `''` and get dropped by the empty-line
 * filter in `identityLines`. the third does not. `` `EIN: ${…?? ''}` `` is `'EIN: '`, which is not
 * `''`, so it survives the filter and prints a bare label with nothing after it — a receipt with a
 * blank field, standing one dropped list entry away. proving the fields in the type makes the
 * fallback fail to compile, and the caller is what proves them: a deployment whose organisation
 * details are unsaved has no receipt to print, and finding that out is the caller's job.
 */
export interface ReceiptOrg {
	readonly legalName: string;
	/** printed under the label `EIN`, exactly as the caller stored it — nothing here reformats it. */
	readonly taxId: string;
	readonly addressLine1: string;
	readonly city: string;
	readonly country: string;
	/** a suite number. */
	readonly addressLine2: string | null;
	/** the two plenty of countries do not have, so a receipt must read correctly without them. */
	readonly region: string | null;
	readonly postalCode: string | null;
}

/** the gift, as the `donation` row holds it. */
export interface ReceiptContribution {
	/** `donation.total_minor` — the gross payment, which is what §6115's threshold measures. */
	readonly totalMinor: number;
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
 * value of what arrived at the moment it arrived — a figure this document labels as exactly that,
 * and never as an appraisal.
 */
export interface CryptoReceived {
	/** the coin's name as the processor lists it, or its code, uppercased, where the list lacks it. */
	readonly coinName: string;
	/** the network it travelled on, or `null` where the payment names none. */
	readonly network: string | null;
	/** a canonical decimal string, printed verbatim: never parsed, so never rounded. */
	readonly coinAmount: string;
}

/**
 * a gift that arrived as a pledge said it would.
 *
 * `stock`: the shares as a donor reads them — `50 shares of AAPL` — printed verbatim, with the day
 * they arrived and no dollar figure anywhere: the donor values a gift of stock, and
 * `ReceiptContribution.totalMinor` is the organisation's own record of it, never the donor's.
 *
 * `ira_qcd`: the amount and the date as on any gift, with `QCD_GOODS_STATEMENT` as its
 * goods-or-services sentence.
 */
export type PledgeReceived =
	| { readonly method: 'stock'; readonly shares: string }
	| { readonly method: 'ira_qcd' };

export interface ReceiptData {
	readonly org: ReceiptOrg;
	/** who to address it to. `null` prints a neutral greeting rather than "Dear null". */
	readonly donorName: string | null;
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
	 * against no cause has no row here, and a gift recorded against a cause that has since been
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
	 * giving portal asks for are printed. given, the receipt closes on `MATCH_NOTE`; absent, it prints
	 * no note. a stock receipt drops both: the page states the gift's amount, and a stock receipt
	 * states no dollar value.
	 */
	readonly giftPageUrl?: string;
}

/**
 * §6115's threshold, in minor units: a quid pro quo contribution over $75 must carry the
 * disclosure, and it must be "in a manner likely to come to the attention of the donor" —
 * which is why it is a prominent block in both arms below and not a footer.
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

/** the receipt, as a subject and two arms. */
export function template(data: ReceiptData): EmailTemplate {
	const { org } = data;
	const goods = data.goodsOrServices;

	// every value below is decided once and used by both arms, so the text and the HTML
	// cannot say different things about the same gift.
	const amount = formatMoney(data.contribution.totalMinor, data.contribution.currency);
	const date = formatDate(data.contribution.receivedAt);
	const value = formatMoney(data.contribution.nonDeductibleMinor, data.contribution.currency);
	const discloses =
		goods.kind === 'provided' && data.contribution.totalMinor > QUID_PRO_QUO_THRESHOLD_MINOR;
	const pledge = data.pledge ?? null;
	const statement =
		pledge?.method === 'ira_qcd' ? QCD_GOODS_STATEMENT : goodsStatement(goods, value);
	const closing = `${statement} ${KEEP_THIS}`;
	const subject = `Your donation receipt from ${org.legalName}`;
	const greeting = greetingFor(data.donorName);
	const thanks = `Thank you for your gift to ${org.legalName}. ${SUPPORT}`;
	/**
	 * the block, assembled once rather than per arm — which is what makes "the same rows in the
	 * same order in both arms" a property of this file instead of a coincidence between two
	 * functions further down.
	 *
	 * an unnamed donor drops the row and keeps the document. a labelled row with nothing after it
	 * is the same blank field `identityLines` proves away below, and nobody's name is not a reason
	 * to refuse somebody the receipt for a gift they made.
	 */
	const rows: readonly RecordRow[] = [
		...(data.donorName === null ? [] : [{ label: RECEIPT_LABELS.donor, value: data.donorName }]),
		{ label: RECEIPT_LABELS.recipient, value: org.legalName },
		...(pledge?.method === 'stock'
			? [
					{ label: STOCK_LABELS.dateReceived, value: date },
					{ label: STOCK_LABELS.shares, value: pledge.shares }
				]
			: [{ label: RECEIPT_LABELS.date, value: date }, ...amountRows(data.crypto, amount)]),
		// after the four and never among them: the quartet is what the law asks a receipt for and
		// its order is settled, and this is a fact about the gift the donor stated and the document
		// states back. a gift given for nobody drops the row, the way an unnamed donor drops theirs.
		...(data.tribute === null
			? []
			: [
					{
						label: RECEIPT_LABELS.dedication,
						value: `${data.tribute.label} ${data.tribute.honoree}`
					}
				]),
		// last, and under the dedication for the same reason it is under the four: it is a fact
		// about this gift the donor chose and the document states back, rather than one of the
		// things the law asks a receipt for. a gift recorded against no cause drops the row, the
		// way an unnamed donor drops theirs.
		...(data.program === null ? [] : [{ label: RECEIPT_LABELS.program, value: data.program }])
	];

	const giftPageUrl = pledge?.method === 'stock' ? null : (data.giftPageUrl ?? null);
	const copy: ReceiptCopy = { org, greeting, thanks, rows, closing, discloses, giftPageUrl };
	return {
		subject,
		text: textArm(copy),
		node: <ReceiptDocument {...copy} subject={subject} />
	};
}

/** what both arms are built from, once the input has been resolved into sentences. */
interface ReceiptCopy {
	readonly org: ReceiptOrg;
	readonly greeting: string;
	readonly thanks: string;
	/** the receipt block, in print order. */
	readonly rows: readonly RecordRow[];
	/** the goods-or-services statement and the keep-this line, one paragraph. */
	readonly closing: string;
	readonly discloses: boolean;
	/** the gift page the match note ends on, or `null` where the receipt prints no note. */
	readonly giftPageUrl: string | null;
}

/**
 * the lead and every label, in one place so the two arms cannot word the record differently.
 *
 * none of them may partition the payment by tax character — no deductible, non-deductible, or
 * "not part of your donation", in a label or in the lead. `DISCLOSURE` below is the only sentence
 * on this document that relates the payment to what is deductible, and a narrower claim beside it
 * would be a figure for the donor's return that this template deliberately does not compute (see
 * `nonDeductibleMinor`).
 *
 * `Recipient` states who received the money on the same footing as `Donor` states who gave it,
 * which is what a record does and what a letterhead does not.
 *
 * `Dedication` is the fundraiser's own word and the word the donor was asked in —
 * packages/form/src/views.ts writes `Dedicate this gift` on the tick that opens the boxes. it names
 * the honoree only: the person the donor asked us to tell never appears on this document.
 *
 * `Program` is the fundraiser's own word for a cause and the word a donor was offered on the form,
 * and it names what the gift went to rather than which fund it posts to — the receipt states the
 * organisation's own record of the gift and never the chart of accounts.
 */
const RECEIPT_LEAD = 'Your receipt:';

const RECEIPT_LABELS = {
	donor: 'Donor',
	recipient: 'Recipient',
	date: 'Date',
	amount: 'Amount',
	dedication: 'Dedication',
	program: 'Program'
} as const;

/**
 * a crypto gift's amount, in three rows where every other gift has one, in the same place. a coin
 * listed under its network, `Tether USD (Tron)`, has the network in a fourth.
 *
 * `Value when received` is the dollar figure, named for what it is: the coins' value at the moment
 * they arrived, not an appraisal.
 */
const CRYPTO_LABELS = {
	coin: 'Coin',
	network: 'Network',
	amountReceived: 'Amount received',
	valueWhenReceived: 'Value when received'
} as const;

/** a stock gift's day and shares, in the date's row and the amount's, with no value row. */
const STOCK_LABELS = { dateReceived: 'Date received', shares: 'Shares received' } as const;

/** the labels only a crypto or stock receipt prints. */
const RAIL_LABELS: readonly string[] = [
	...Object.values(CRYPTO_LABELS),
	...Object.values(STOCK_LABELS)
];

/**
 * the label column in the text arm: two past the longest `RECEIPT_LABELS` entry, printed or not.
 *
 * a receipt printing any rail label is widened by every one of them, crypto's and stock's alike,
 * so every other receipt's column stays where it was.
 */
function labelWidth(rows: readonly RecordRow[]): number {
	const railed = rows.some((row) => RAIL_LABELS.includes(row.label));
	const labels = [...Object.values(RECEIPT_LABELS), ...(railed ? RAIL_LABELS : [])];
	return Math.max(...labels.map((label) => label.length)) + 2;
}

/** the amount row, or a crypto gift's own in its place. */
function amountRows(crypto: CryptoReceived | null, amount: string): RecordRow[] {
	if (crypto === null) return [{ label: RECEIPT_LABELS.amount, value: amount }];
	const { coinName, network, coinAmount } = crypto;
	const coin = network === null ? coinName : withoutNetwork(coinName, network);
	return [
		{ label: CRYPTO_LABELS.coin, value: coin },
		...(network === null || coin === coinName
			? []
			: [{ label: CRYPTO_LABELS.network, value: network }]),
		{ label: CRYPTO_LABELS.amountReceived, value: coinAmount },
		{ label: CRYPTO_LABELS.valueWhenReceived, value: amount }
	];
}

/**
 * the words a donor gets from this deployment that are not a figure or a statutory sentence.
 *
 * it closes the one thank-you, whose first sentence names the organisation. neither of them
 * carries a figure or a date: those are rows of the block below, and the sentence a donor reads
 * first cannot disagree with a number it does not state.
 *
 * it stays above the block and the disclosure. a gratitude line under the figures is a footer.
 *
 * ungated on purpose. it prints on every receipt that goes out, a one-off gift and every
 * collection under a standing commitment alike, because that is what
 * packages/app/src/lib/server/donations/receipt.ts sends — there is no first-charge case for it to
 * know about and adding one would mean thanking a repeating donor once and billing them monthly.
 *
 * static copy, and that is a property to keep: that caller claims `receipt_sent_at` before it
 * renders and releases the claim when the send fails, so anything here able to fail to render
 * turns every receipt into a release — and a release that itself fails leaves a donor recorded as
 * receipted who received nothing.
 */
const SUPPORT = 'Your support is what makes our work possible.';

/**
 * what to do with the document, and the second half of the paragraph the receipt closes with.
 *
 * one paragraph with the goods-or-services statement rather than two: they are the same
 * instruction to the same reader — what the gift bought, and what to keep — and split apart they
 * read as two footers stacked under the record.
 */
const KEEP_THIS = 'Please keep this receipt with your tax records.';

/**
 * the employer match note, up to the gift page address it ends on — after the keep-this paragraph
 * and never among the statutory sentences, because it is an offer and not part of the record.
 *
 * it names no employer, no ratio and no deadline: it goes to every donor, and only the employer's
 * own portal knows whether it matches.
 */
const MATCH_NOTE =
	'Does your employer match gifts? Everything their giving portal will ask for is on your gift ' +
	"page, including our legal name, EIN and address and this gift's date and amount:";

/**
 * the goods-or-services sentence in its three forms, printed on every receipt but an IRA (QCD)
 * gift's, which prints `QCD_GOODS_STATEMENT` below instead.
 *
 * the wording follows IRS Publication 1771 closely on purpose. it is the phrasing donors'
 * accountants recognise, and "we didn't give you anything" is not the same sentence in the
 * eyes of the person auditing it.
 */
function goodsStatement(goods: GoodsOrServices, value: string): string {
	switch (goods.kind) {
		case 'none':
			return 'No goods or services were provided to you in exchange for this contribution.';
		case 'provided':
			return (
				`In exchange for this contribution you received ${goods.description}. ` +
				`We estimate the fair market value of what you received at ${value}.`
			);
		case 'intangible_religious':
			return (
				'The only benefits you received in exchange for this contribution were intangible ' +
				'religious benefits.'
			);
	}
}

/**
 * the goods-or-services sentence on a qualified charitable distribution from an IRA, in place of
 * `goodsStatement`'s: the custodian pays the organisation directly, and the donor's custodian and
 * preparer read this sentence off the receipt as the acknowledgement that nothing came back.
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

/**
 * how a block is set apart where there is no styling to set it apart with.
 *
 * one character and one width for both blocks that use it, so the receipt and the disclosure read
 * as one document rather than as two conventions that met in a mailbox.
 */
const TEXT_RULE = '-------------------------------------------------------------';

/**
 * the plain-text arm.
 *
 * not a fallback. it is the copy that survives being forwarded, printed and pasted into a
 * tax filing, and it is the only arm some clients ever render — so the disclosure gets the
 * same prominence here as in the HTML: its own block, set off by rules, above the details
 * rather than under them. "likely to come to the attention of the donor" is the standard, and
 * a line at the bottom of a wall of text is not it.
 *
 * it is handed to the caller rather than stripped out of the jsx below, which is what
 * ../template.ts's optional `text` is for: none of the layout in this function survives a stripper.
 */
function textArm(copy: ReceiptCopy): string {
	const lines: string[] = [];

	// the block between rules, because this arm has no background to tint it with. it takes no
	// capitals: that treatment belongs to the disclosure alone, for the same reason its border
	// does in the other arm.
	lines.push(copy.greeting, '', copy.thanks, '', TEXT_RULE, RECEIPT_LEAD, '');

	// one line per row, and the labels padded to a column: this arm is what gets pasted into a
	// spreadsheet and read down, so the values have to line up when it is.
	lines.push(...recordLines(copy.rows, labelWidth(copy.rows)));
	lines.push(TEXT_RULE, '');

	if (copy.discloses) {
		lines.push(TEXT_RULE, DISCLOSURE_HEADING.toUpperCase(), '', DISCLOSURE, TEXT_RULE, '');
	}

	lines.push(copy.closing, '');
	if (copy.giftPageUrl !== null) lines.push(giftPageLine(MATCH_NOTE, copy.giftPageUrl), '');
	lines.push('--');
	lines.push(...identityLines(copy.org).map((line) => line.text));

	return lines.join('\n');
}

/** the HTML arm. same content, same order, same sentences — only the presentation differs. */
function ReceiptDocument(copy: ReceiptCopy & { readonly subject: string }) {
	return (
		<Layout title={copy.subject}>
			<Paragraph>{copy.greeting}</Paragraph>
			<Paragraph>{copy.thanks}</Paragraph>
			<RecordPanel lead={RECEIPT_LEAD} rows={copy.rows} emphasised={EMPHASISED} />
			{copy.discloses ? <Disclosure /> : null}
			<Paragraph>{copy.closing}</Paragraph>
			{copy.giftPageUrl === null ? null : (
				<GiftPageSentence lead={MATCH_NOTE} url={copy.giftPageUrl} />
			)}
			<Divider />
			<SmallPrint>
				{identityLines(copy.org).map((line, index) => (
					<Fragment key={line.field}>
						{index === 0 ? null : <br />}
						{line.text}
					</Fragment>
				))}
			</SmallPrint>
		</Layout>
	);
}

/**
 * a bordered, tinted block above the details, not a footnote under them — the statutory standard
 * is prominence, and inline styles are the only styling an email client can be relied on to keep.
 * it still reads correctly with every style stripped, because the heading is a real paragraph whose
 * bold is structural — a `<strong>`, which survives the styles going — and the block is in document
 * order where it matters.
 */
function Disclosure() {
	return (
		<div style={DISCLOSURE_STYLE}>
			<p style={DISCLOSURE_HEADING_STYLE}>
				<strong>{DISCLOSURE_HEADING}</strong>
			</p>
			<p style={{ margin: 0 }}>{DISCLOSURE}</p>
		</div>
	);
}

const DISCLOSURE_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_6),
	padding: SPACE_6,
	border: `${BORDER_WIDTH_STRONG}px solid ${INK}`,
	background: BLOCK_BG
};

const DISCLOSURE_HEADING_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_4),
	fontWeight: WEIGHT_BOLD
};

/**
 * the rows set apart in the HTML arm. only the amount is emphasised: it is the figure the donor's
 * bank shows and the one an eye scanning the document is looking for. on a crypto gift that is the
 * amount received, the figure the donor's wallet shows, and on a stock gift the shares, which their
 * brokerage statement shows.
 */
const EMPHASISED: readonly string[] = [
	RECEIPT_LABELS.amount,
	CRYPTO_LABELS.amountReceived,
	STOCK_LABELS.shares
];

/** one line of the identity block: which detail it came from, and the text to print. */
interface IdentityLine {
	/**
	 * a key for the HTML arm's list that is neither the text nor the index. the text is not unique
	 * — a city-state prints its own name as the city line and again as the country — and an index
	 * is what React tells you not to key on.
	 */
	readonly field: string;
	readonly text: string;
}

/**
 * who sent it — name, address, EIN, one line each.
 *
 * shared by both arms so the two can never carry different addresses, and returned as lines
 * rather than as a string so the HTML arm can put each on its own `<br>`.
 *
 * `taxId` is labelled `EIN`, which is the word a US donor and their preparer look for, and the
 * value is printed exactly as stored: the caller settles the spelling at the save, so nothing here
 * formats it. the optional lines are the ones plenty of countries do not have, so a receipt must
 * read correctly without them.
 *
 * it takes a `ReceiptOrg`, whose five required fields are strings, which is why there is not a
 * single `??` in it — that type's own comment argues what the third fallback would print.
 */
function identityLines(org: ReceiptOrg): IdentityLine[] {
	return [
		{ field: 'legalName', text: org.legalName },
		{ field: 'addressLine1', text: org.addressLine1 },
		...(org.addressLine2 === null ? [] : [{ field: 'addressLine2', text: org.addressLine2 }]),
		{
			field: 'locality',
			text: [org.city, org.region, org.postalCode].filter((part) => part !== null).join(' ')
		},
		{ field: 'country', text: org.country },
		{ field: 'taxId', text: `EIN: ${org.taxId}` }
	].filter((line) => line.text !== '');
}
