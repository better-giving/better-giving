import type { CSSProperties, ReactNode } from 'react';
import {
	box,
	FONT_MONO,
	INK,
	INK_MUTED,
	PANEL_BG,
	RADIUS_PLANE,
	SPACE_2,
	SPACE_4,
	SPACE_6,
	TEXT_BODY,
	TEXT_SMALL
} from '../tokens';

// the labelled block a mail states a record in — the receipt's gift, the match pack's filing
// details, the crypto notice's payment — so two mails about one gift set their figures the same way.

/** one line of the block: a label, and a value already spelled. */
export interface RecordRow {
	readonly label: string;
	readonly value: string;
}

/**
 * the ground the block sits on, carrying no border at all. ../templates/receipt.tsx keeps the
 * heavy treatment — a border, and a heading over it — for its statutory disclosure alone, and a
 * second block matching that rule would be two blocks competing for the same eye.
 */
const PANEL_STYLE: CSSProperties = {
	margin: box(0, 0, SPACE_6),
	padding: SPACE_6,
	background: PANEL_BG,
	borderRadius: RADIUS_PLANE
};

const LEAD_STYLE: CSSProperties = { margin: box(0, 0, SPACE_6) };
const TABLE_STYLE: CSSProperties = { margin: 0, borderCollapse: 'collapse' };
/* a label is smaller than body text and in the muted ink, so it does not read as part of the value
   beside it. it keeps to one line, so `Gift amount` never breaks in two, and both cells sit on the
   first line's baseline, so the label stays level with the first line of a value that wraps. */
const LABEL_CELL_STYLE: CSSProperties = {
	color: INK_MUTED,
	fontSize: TEXT_SMALL,
	whiteSpace: 'nowrap',
	verticalAlign: 'baseline'
};
/* a part's label is worded by whatever priced it, at any length. up to this length it keeps to one
   line as the labels around it do, and a longer one wraps rather than widening the table past a
   phone. */
const ONE_LINE_LABEL = 'Processing fee'.length;
/* the values are set in the system's monospace stack, so the column reads down. the labels do not
   take it: a label set like a figure reads as another figure. each value sits in a `<code>`, which
   ./layout.tsx keeps in monospace in Outlook for Windows. a value with no space in it breaks inside
   the cell rather than widening the table past a phone; `word-break: break-word` is the same break
   for a client that predates `overflow-wrap: anywhere`. */
const VALUE_STYLE: CSSProperties = {
	fontFamily: FONT_MONO,
	fontSize: TEXT_BODY,
	overflowWrap: 'anywhere',
	wordBreak: 'break-word'
};

/** a row of the HTML arm's block, its value already set. */
interface PanelRow {
	readonly label: string;
	readonly value: ReactNode;
	/** set on a row that is part of a total, and on the total under those rows. absent on any other. */
	readonly sum?: 'part' | 'total';
}

/**
 * the space under a row: a closer step under each part, and a wider one before the first part and
 * after the total, so a sum reads as one group. the last row leaves the space under it to the panel.
 */
function under({ sum }: PanelRow, next: PanelRow | undefined): number {
	if (next === undefined) return 0;
	if (sum === 'part') return SPACE_2;
	const groupEdge = sum === 'total' || next.sum === 'part';
	return groupEdge ? SPACE_6 : SPACE_4;
}

/** whether a part's label is long enough to wrap (`ONE_LINE_LABEL`). */
function wraps({ label, sum }: PanelRow): boolean {
	return sum === 'part' && label.length > ONE_LINE_LABEL;
}

/**
 * a total's label takes the full ink, so it is told from its parts by more than its value.
 *
 * this and `valueCell` name their object before returning it, because ../raw-values.spec.ts reads a
 * style only where it is assigned to a `CSSProperties`.
 */
function labelCell(row: PanelRow, below: number): CSSProperties {
	const style: CSSProperties = {
		padding: box(0, SPACE_6, below, 0),
		...LABEL_CELL_STYLE,
		...(row.sum === 'total' ? { color: INK } : {}),
		...(wraps(row) ? { whiteSpace: 'normal' } : {})
	};
	return style;
}

function valueCell(below: number): CSSProperties {
	const style: CSSProperties = {
		padding: below === 0 ? 0 : box(0, 0, below),
		verticalAlign: 'baseline'
	};
	return style;
}

/**
 * the block in the HTML arm: a label and its value, one row each, in the order they were decided,
 * on a tinted panel. a value arrives as its caller sets it.
 *
 * a table inside the panel rather than the panel doing the work, because a background is among the
 * first things a client drops and a `<td>` is not — which is the state ./layout.tsx says an email
 * arrives in. stripped of every style this is still labelled rows; a block leaning on CSS to
 * separate them collapses into one line, where it reads as a single wrong number.
 * `role="presentation"` because it is a layout, not data with headers.
 */
export function LabelledPanel({
	lead,
	rows
}: {
	/** a line over the rows, inside the panel, or `null` for none. */
	readonly lead: string | null;
	readonly rows: readonly PanelRow[];
}) {
	return (
		<div style={PANEL_STYLE}>
			{lead === null ? null : <p style={LEAD_STYLE}>{lead}</p>}
			<table role="presentation" cellPadding="0" cellSpacing="0" border={0} style={TABLE_STYLE}>
				<tbody>
					{rows.map((row, index) => {
						const below = under(row, rows[index + 1]);
						return (
							<tr key={row.label}>
								{/* a wrapping label asks for no width, so the column stays as wide as the labels that
								    don't wrap and the values keep the rest. */}
								<td width={wraps(row) ? 1 : undefined} style={labelCell(row, below)}>
									{row.label}
								</td>
								<td style={valueCell(below)}>{row.value}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

/**
 * the block with every value set as a figure.
 *
 * `emphasised` is matched on the label rather than on the position, so the emphasis follows the
 * row wherever the order is edited.
 */
export function RecordPanel({
	lead,
	rows,
	emphasised
}: {
	readonly lead: string | null;
	readonly rows: readonly RecordRow[];
	/** the labels whose values are set in bold. */
	readonly emphasised: readonly string[];
}) {
	return (
		<LabelledPanel
			lead={lead}
			rows={rows.map(({ label, value }) => ({
				label,
				value: (
					<code style={VALUE_STYLE}>
						{emphasised.includes(label) ? <strong>{value}</strong> : value}
					</code>
				)
			}))}
		/>
	);
}

/**
 * the block in the text arm: one line per row, the labels padded to `width`, because this arm is
 * what gets pasted into a spreadsheet and read down, so the values have to line up when it is.
 */
export function recordLines(rows: readonly RecordRow[], width: number): string[] {
	return rows.map(({ label, value }) => `${label.padEnd(width)}${value}`);
}
