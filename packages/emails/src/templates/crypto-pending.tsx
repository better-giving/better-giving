import type { CSSProperties, ReactNode } from 'react';
import { Divider, Heading, Layout, Paragraph, SmallPrint } from '../components/layout';
import { formatDateTime } from '../format';
import type { EmailTemplate } from '../template';
import {
	box,
	CODE_INK,
	DIVIDER,
	FONT_MONO,
	INK,
	INK_MUTED,
	PANEL_BG,
	RADIUS,
	RADIUS_PLANE,
	SPACE_1,
	SPACE_2,
	SPACE_6,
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
	/** the coin as a donor reads it — `Tether USD`, never the processor's code. */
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
	const subject = `Send your ${data.coinName} gift to ${data.legalName}`;
	const greeting = greetingFor(data.donorName);
	const split = data.lines.length > 0;
	const rows: readonly Row[] = [
		{ label: LABELS.coin, value: data.coinName, set: 'words' },
		{ label: LABELS.network, value: data.network, set: 'network', endsGroup: split },
		...data.lines.map(
			({ label, coinAmount }) => ({ label, value: coinAmount, set: 'figure' }) as const
		),
		{
			label: split ? LABELS.total : LABELS.amount,
			value: data.coinAmount,
			set: split ? 'total' : 'amount',
			endsGroup: split
		},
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
		text: textArm(data, greeting, rows, memoWarned, valued),
		node: (
			<Layout title={subject}>
				<Heading>{subject}</Heading>
				<Paragraph>{greeting}</Paragraph>
				<Paragraph>{SAID}</Paragraph>
				<Panel rows={rows} />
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

interface Row {
	readonly label: string;
	readonly value: string;
	/**
	 * how the HTML arm sets the value: read as words, matched against a wallet, added up into the
	 * total, sent alone, sent as the total of the lines above it, or copied.
	 */
	readonly set: 'words' | 'network' | 'figure' | 'amount' | 'total' | 'copied';
	/** whether a wider gap follows, which sets the lines and their total apart from the rest. */
	readonly endsGroup?: boolean;
}

/**
 * the plain-text arm, handed over rather than stripped: a stripper runs the block's cells into one
 * line, and an address a donor copies out of it has to sit on a line of its own with nothing
 * glued to either end.
 */
function textArm(
	data: CryptoPendingData,
	greeting: string,
	rows: readonly Row[],
	memoWarned: boolean,
	valued: string
): string {
	const labelWidth = Math.max(...rows.map(({ label }) => label.length)) + 2;
	return [
		greeting,
		'',
		SAID,
		'',
		...rows.map(({ label, value }) => `${label.padEnd(labelWidth)}${value}`),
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

/** ./receipt.tsx's block treatment: a tinted ground at the plane corner, a presentation table. */
const PANEL_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_6),
	padding: SPACE_6,
	background: PANEL_BG,
	borderRadius: RADIUS_PLANE
};
const TABLE_STYLE: CSSProperties = { margin: 0, borderCollapse: 'collapse' };
/* a label is a step under its value in size and ink, so neither reads as part of the other. */
const LABEL_CELL_STYLE: CSSProperties = {
	color: INK_MUTED,
	fontSize: TEXT_SMALL,
	whiteSpace: 'nowrap',
	verticalAlign: 'baseline'
};
/* a line's label comes from the quote at any length. up to this length it never wraps, as the labels
   around it never do, and a longer one wraps on a phone. */
const ONE_LINE_LABEL = 'Processing fee'.length;
/* an address is one unbroken run far wider than a phone, so it breaks anywhere rather than
   pushing the frame out. */
const COPIED_STYLE: CSSProperties = { fontFamily: FONT_MONO, wordBreak: 'break-all' };
/* a line is a step under the total it adds up to, so the figure to send is the one that
   stands out. */
const FIGURE_STYLE: CSSProperties = { ...COPIED_STYLE, fontSize: TEXT_SMALL };
const ASIDE_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_2),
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
	fontSize: TEXT_SMALL,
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
		case 'total':
			return (
				<strong>
					<code style={COPIED_STYLE}>{value}</code>
				</strong>
			);
		case 'figure':
			return <code style={FIGURE_STYLE}>{value}</code>;
		case 'copied':
			return <code style={COPIED_STYLE}>{value}</code>;
	}
}

/** the step under a row, wider where a group ends. */
function under({ endsGroup }: Row): number {
	return endsGroup ? SPACE_6 : SPACE_2;
}

function labelCell(row: Row): CSSProperties {
	return {
		...LABEL_CELL_STYLE,
		padding: box(0, SPACE_6, under(row), 0),
		...(row.set === 'total' ? { color: INK } : {}),
		...(row.set === 'figure' && row.label.length > ONE_LINE_LABEL ? { whiteSpace: 'normal' } : {})
	};
}

function valueCell(row: Row): CSSProperties {
	return { padding: box(0, 0, under(row)), verticalAlign: 'baseline' };
}

function Panel({ rows }: { readonly rows: readonly Row[] }) {
	return (
		<div style={PANEL_STYLE}>
			<table role="presentation" cellPadding="0" cellSpacing="0" border={0} style={TABLE_STYLE}>
				<tbody>
					{rows.map((row) => (
						<tr key={row.label}>
							<td style={labelCell(row)}>{row.label}</td>
							<td style={valueCell(row)}>{setValue(row)}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
