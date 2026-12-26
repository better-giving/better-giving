import type { CSSProperties, ReactNode } from 'react';
import {
	box,
	FONT_MONO,
	INK_MUTED,
	PANEL_BG,
	RADIUS_PLANE,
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
	padding: box(0, SPACE_6, SPACE_4, 0),
	color: INK_MUTED,
	fontSize: TEXT_SMALL,
	whiteSpace: 'nowrap',
	verticalAlign: 'baseline'
};
const VALUE_CELL_STYLE: CSSProperties = { padding: box(0, 0, SPACE_4), verticalAlign: 'baseline' };
/* the last row leaves the space under it to the panel. */
const LAST_LABEL_CELL_STYLE: CSSProperties = {
	...LABEL_CELL_STYLE,
	padding: box(0, SPACE_6, 0, 0)
};
const LAST_VALUE_CELL_STYLE: CSSProperties = { ...VALUE_CELL_STYLE, padding: 0 };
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
	readonly rows: readonly { readonly label: string; readonly value: ReactNode }[];
}) {
	return (
		<div style={PANEL_STYLE}>
			{lead === null ? null : <p style={LEAD_STYLE}>{lead}</p>}
			<table role="presentation" cellPadding="0" cellSpacing="0" border={0} style={TABLE_STYLE}>
				<tbody>
					{rows.map(({ label, value }, index) => {
						const last = index === rows.length - 1;
						return (
							<tr key={label}>
								<td style={last ? LAST_LABEL_CELL_STYLE : LABEL_CELL_STYLE}>{label}</td>
								<td style={last ? LAST_VALUE_CELL_STYLE : VALUE_CELL_STYLE}>{value}</td>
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
