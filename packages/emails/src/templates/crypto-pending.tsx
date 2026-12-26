import type { CSSProperties, ReactNode } from 'react';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { LabelledPanel, type RecordRow, recordLines } from '../components/record';
import { formatDateTime } from '../format';
import type { EmailTemplate } from '../template';
import {
	box,
	CODE_INK,
	DIVIDER,
	FONT_MONO,
	INK_MUTED,
	RADIUS,
	SPACE_1,
	SPACE_2,
	SPACE_4,
	TEXT_BODY,
	TEXT_CODE,
	TEXT_SMALL
} from '../tokens';
import { greetingFor } from './greeting';

// the donor's "here is where to send your crypto gift", sent when they are shown an address.
//
// pure, the same discipline ./receipt.tsx states: a model in, a subject and two arms out, no
// database, no clock, no I/O. when it is sent, and that it is sent once, is the caller's.
//
// `legalName` arrives proven rather than nullable, for ./uncollected.tsx's reason: a donor cannot
// be told where to send money by somebody they cannot identify.
//
// it is not a receipt and says so: nothing has arrived. it states no dollar figure either — the
// gift is recorded at the value of what arrives, which nobody knows yet.
//
// everything a donor copies is text, set in monospace: ../components/layout.tsx carries no image. the
// network is a chip wherever it is named, since a donor matches it against their wallet.

export interface CryptoPendingData {
	/** `org_profile.legal_name`, proven non-blank by the caller. */
	readonly legalName: string;
	/** who to address it to. `null` prints a neutral greeting rather than "Dear null". */
	readonly donorName: string | null;
	/**
	 * the coin's name as the processor lists it: `Bitcoin`, or `Tether USD (Tron)` for a token. its
	 * code, uppercased, where the list lacks it.
	 */
	readonly coinName: string;
	/** the network the coin travels on, printed as it arrives. */
	readonly network: string;
	/** a canonical decimal string, printed verbatim: never parsed, so never rounded. */
	readonly coinAmount: string;
	/** what the amount is made of, adding up to it. empty where the amount is the one figure. */
	readonly lines: readonly { readonly label: string; readonly coinAmount: string }[];
	readonly address: string;
	/** the memo the payment carries, or `null` where it carries none. */
	readonly memo: string | null;
	/** whether a payment sent without `memo` cannot be matched to the gift. */
	readonly memoRequired: boolean;
	/** when the address stops taking this gift. */
	readonly validUntil: Date;
}

/**
 * the labels, in one place so the two arms cannot word the block differently.
 *
 * `Amount today` names the figure as today's: it was priced when the address was made, and what
 * arrives is what the gift records. `Total to send` names the same figure under the lines that add
 * up to it, since one of those may be called an amount too.
 */
const LABELS = {
	coin: 'Coin',
	network: 'Network',
	amount: 'Amount today',
	total: 'Total to send',
	address: 'Address',
	memo: 'Memo',
	sendBy: 'Send by'
} as const;

/** the notice, as a subject and two arms. */
export function template(data: CryptoPendingData): EmailTemplate {
	const coinName = withoutNetwork(data.coinName, data.network);
	const subject = `Send your ${coinName} gift to ${data.legalName}`;
	const greeting = greetingFor(data.donorName);
	const split = data.lines.length > 0;
	const rows: readonly Row[] = [
		{ label: LABELS.coin, value: coinName, set: 'words' },
		{ label: LABELS.network, value: data.network, set: 'network' },
		...data.lines.map(
			({ label, coinAmount }) => ({ label, value: coinAmount, set: 'part', sum: 'part' }) as const
		),
		split
			? { label: LABELS.total, value: data.coinAmount, set: 'amount', sum: 'total' }
			: { label: LABELS.amount, value: data.coinAmount, set: 'amount' },
		{ label: LABELS.address, value: data.address, set: 'copied' },
		...(data.memo === null
			? []
			: [{ label: LABELS.memo, value: data.memo, set: 'copied' } as const]),
		{ label: LABELS.sendBy, value: formatDateTime(data.validUntil), set: 'words' }
	];
	const memoWarned = data.memo !== null && data.memoRequired;
	const valued = split ? TOTAL_VALUED : AMOUNT_VALUED;

	return {
		subject,
		text: textArm(data, subject, greeting, rows, memoWarned, valued),
		node: (
			<Layout title={subject}>
				<Heading>{subject}</Heading>
				<Paragraph>{greeting}</Paragraph>
				<Paragraph>{SAID}</Paragraph>
				<LabelledPanel lead={null} rows={rows.map((row) => ({ ...row, value: setValue(row) }))} />
				{/* the two things that lose a gift outright, stated before anything softer. */}
				<Paragraph>
					<strong>
						Send on the <Network>{data.network}</Network> network only.
					</strong>{' '}
					{OTHER_NETWORK}
				</Paragraph>
				{memoWarned ? (
					<Paragraph>
						<strong>{INCLUDE_MEMO}</strong> {NO_MEMO}
					</Paragraph>
				) : null}
				<Aside>{valued}</Aside>
				<Aside>{NOT_A_RECEIPT}</Aside>
				<Divider />
				<SmallPrint>{data.legalName}</SmallPrint>
			</Layout>
		)
	};
}

const SAID = 'Thank you. Your gift is made when these coins arrive.';
const OTHER_NETWORK = 'Coins sent on any other network cannot be received.';
const INCLUDE_MEMO = 'Include the memo when you send.';
const NO_MEMO = 'A payment without it cannot be matched to your gift.';
const AMOUNT_VALUED =
	'The amount is priced at today’s rate. Your gift is recorded at the value of what arrives.';
const TOTAL_VALUED =
	'The total is priced at today’s rate. Your gift is recorded at the value of what arrives.';

/** nothing has arrived, so nothing may read as receipted. */
export const NOT_A_RECEIPT = 'This email is not a receipt. Nothing has arrived yet.';

/**
 * the coin's name without the `(network)` it ends on, where that names this payment's network: the
 * network has a row of its own.
 */
function withoutNetwork(coinName: string, network: string): string {
	const bracketed = ` (${network})`;
	return coinName.toLowerCase().endsWith(bracketed.toLowerCase())
		? coinName.slice(0, -bracketed.length)
		: coinName;
}

interface Row extends RecordRow {
	/**
	 * how the HTML arm sets the value: read as words, matched against a wallet, added up into the
	 * total, sent, or copied.
	 */
	readonly set: 'words' | 'network' | 'part' | 'amount' | 'copied';
	/** `LabelledPanel`'s, on the lines and the total they add up to. */
	readonly sum?: 'part' | 'total';
}

/**
 * the plain-text arm, handed over rather than stripped: a stripper runs the block's cells into one
 * line, and an address a donor copies out of it has to sit on a line of its own with nothing
 * glued to either end.
 */
function textArm(
	data: CryptoPendingData,
	subject: string,
	greeting: string,
	rows: readonly Row[],
	memoWarned: boolean,
	valued: string
): string {
	const labelWidth = Math.max(...rows.map(({ label }) => label.length)) + 2;
	return [
		subject,
		'',
		greeting,
		'',
		SAID,
		'',
		...recordLines(rows, labelWidth),
		'',
		`Send on the ${data.network} network only. ${OTHER_NETWORK}`,
		'',
		...(memoWarned ? [`${INCLUDE_MEMO} ${NO_MEMO}`, ''] : []),
		valued,
		'',
		NOT_A_RECEIPT,
		'',
		'--',
		data.legalName
	].join('\n');
}

/* an address is one unbroken run far wider than a phone, so it breaks anywhere rather than
   pushing the frame out. */
const COPIED_STYLE: CSSProperties = {
	fontFamily: FONT_MONO,
	fontSize: TEXT_BODY,
	wordBreak: 'break-all'
};
/* a line is a step under the total it adds up to, so the figure to send is the one that
   stands out. */
const PART_STYLE: CSSProperties = { ...COPIED_STYLE, fontSize: TEXT_SMALL };
const ASIDE_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_4),
	color: INK_MUTED,
	fontSize: TEXT_SMALL
};

/** what a donor may want to know and acts on nowhere, under what they have to do. */
function Aside({ children }: { readonly children: ReactNode }) {
	return <p style={ASIDE_STYLE}>{children}</p>;
}

/**
 * the network as `.adm-chip` draws a literal, in the row and in the warning alike, so the one can be
 * matched to the other. its ground is the edge's step, since the code ground is the panel's own and
 * would not show on it.
 */
const NETWORK_STYLE: CSSProperties = {
	fontFamily: FONT_MONO,
	fontSize: TEXT_CODE,
	fontWeight: 'normal',
	background: DIVIDER,
	color: CODE_INK,
	borderRadius: RADIUS,
	padding: box(SPACE_1, SPACE_2)
};

function Network({ children }: { readonly children: ReactNode }) {
	return <code style={NETWORK_STYLE}>{children}</code>;
}

function setValue({ value, set }: Row): ReactNode {
	switch (set) {
		case 'words':
			return value;
		case 'network':
			return <Network>{value}</Network>;
		case 'amount':
			return (
				<strong>
					<code style={COPIED_STYLE}>{value}</code>
				</strong>
			);
		case 'part':
			return <code style={PART_STYLE}>{value}</code>;
		case 'copied':
			return <code style={COPIED_STYLE}>{value}</code>;
	}
}
