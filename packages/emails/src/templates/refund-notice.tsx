import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { RecordPanel, type RecordRow, recordLines } from '../components/record';
import { formatDate, formatMoney } from '../format';
import type { EmailTemplate } from '../template';
import { greetingFor } from './greeting';

// the donor's "we have refunded your gift" — a short notice, not a second receipt.
//
// pure, the same discipline ./receipt.tsx states: a model in, a subject and a body out, no
// database, no clock, no I/O. the caller works out every figure and decides whether this is a
// message worth sending; this decides only what it says.
//
// the figures are rows of the block the receipt uses, so each reads on its own. the receipt the
// donor already holds states the whole gift, and it is the document they file, so the deductible
// amount is the one that replaces it and the one set in bold — said as a number even when it is
// zero, because "nothing" printed as USD 0.00 is the reading a donor cannot get wrong. it is not re-issued as a receipt: no tax id, no
// goods-or-services statement, nothing a donor could file as a second acknowledgement of money
// the organisation no longer holds.
//
// a gift refunded in parts gets one notice per part, each naming its own part and the remainder
// after it. the subject says "part of" while anything is left, which is what lets the last part's
// notice read as the gift refunded. it reads `remainingMinor` for that, never `deductibleMinor`: a
// gift with a part that was never deductible has nothing deductible long before nothing is left.
//
// `legalName` arrives proven, as it does for ./uncollected.tsx: a donor told about money leaving
// their gift by somebody they cannot identify has been told nothing, and that refusal is the app's.

export interface RefundNoticeData {
	/** `org_profile.legal_name`, proven non-blank by the caller. */
	readonly legalName: string;
	/** who to address it to. `null` prints a neutral greeting rather than "Dear null". */
	readonly donorName: string | null;
	/** minor units — what the gift collected, which is how the donor recognises it. */
	readonly giftMinor: number;
	/** when the gift was made. */
	readonly givenAt: Date;
	/** minor units — this refund alone, never the running total of every refund. */
	readonly refundedMinor: number;
	/**
	 * minor units — what the gift collected less every refund of it that stands, this one included;
	 * zero once the whole gift is refunded. a dispute still open takes nothing off it. never printed —
	 * it picks the subject.
	 */
	readonly remainingMinor: number;
	/**
	 * minor units — `remainingMinor` less the part of the gift that was never deductible
	 * (`donation.non_deductible_minor`), never below zero. zero does not mean the whole gift was
	 * refunded.
	 */
	readonly deductibleMinor: number;
	/** ISO-4217, uppercase, as `payment.currency` holds it. every figure above is in it. */
	readonly currency: string;
}

/** the block's lead and labels, in one place so the two arms cannot word it differently. */
const LEAD = 'Your refund:';
const LABELS = {
	giftDate: 'Gift date',
	gift: 'Gift amount',
	refunded: 'This refund',
	deductible: 'Deductible amount'
} as const;

/** the text arm's label column, wide enough for the longest label and two spaces. */
const LABEL_WIDTH = Math.max(...Object.values(LABELS).map((label) => label.length)) + 2;

const REPLACES =
	'For your tax records, use this deductible amount in place of the one on your original receipt.';
const NOTHING_TO_DO = 'There is nothing else you need to do.';

/** the notice, as a subject and two arms. */
export function template(data: RefundNoticeData): EmailTemplate {
	const subject =
		data.remainingMinor === 0
			? `Your gift to ${data.legalName} has been refunded`
			: `Part of your gift to ${data.legalName} has been refunded`;
	const greeting = greetingFor(data.donorName);
	const money = (minor: number) => formatMoney(minor, data.currency);
	const rows: readonly RecordRow[] = [
		{ label: LABELS.giftDate, value: formatDate(data.givenAt) },
		{ label: LABELS.gift, value: money(data.giftMinor) },
		{ label: LABELS.refunded, value: money(data.refundedMinor) },
		{ label: LABELS.deductible, value: money(data.deductibleMinor) }
	];

	return {
		subject,
		text: [
			subject,
			'',
			greeting,
			'',
			LEAD,
			'',
			...recordLines(rows, LABEL_WIDTH),
			'',
			REPLACES,
			'',
			NOTHING_TO_DO,
			'',
			'--',
			data.legalName
		].join('\n'),
		node: (
			<Layout title={subject}>
				<Heading>{subject}</Heading>
				<Paragraph>{greeting}</Paragraph>
				<RecordPanel lead={LEAD} rows={rows} emphasised={[LABELS.deductible]} />
				<Paragraph>{REPLACES}</Paragraph>
				<Paragraph>{NOTHING_TO_DO}</Paragraph>
				<Divider />
				<SmallPrint>{data.legalName}</SmallPrint>
			</Layout>
		)
	};
}
