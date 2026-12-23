import { Fragment, type ReactNode } from 'react';

/** tooltip-css: a tip beside its control, named by that control. a screen drawing one calls `useTips`. */
export function Tip({
	id,
	hidden,
	children
}: {
	id: string;
	hidden?: true | undefined;
	children: ReactNode;
}) {
	return (
		<span id={id} className="ds-tip adm-tip" popover="manual" role="tooltip" aria-hidden={hidden}>
			{children}
		</span>
	);
}

/** what a tip counts: a row to each figure, under the one period they share where they do. */
export type Figures = {
	readonly period?: string | undefined;
	readonly rows: readonly { readonly label: string; readonly figure: string }[];
};

/** the figures in one line, for a control's accessible name. */
export const figuresText = ({ period, rows }: Figures) =>
	[
		...(period === undefined ? [] : [period]),
		...rows.map((row) => `${row.label}: ${row.figure}`)
	].join('. ');

/**
 * the figures as a tip draws them, labels in one column and amounts in the other. the columns are
 * all that parts them on the screen, so the marks between them are for a screen reader alone.
 */
export function TipFigures({ period, rows }: Figures) {
	return (
		<span className="adm-tipfigures">
			{period === undefined ? null : (
				<span className="adm-tipfigures__period">
					{period}
					<span className="adm-vh">. </span>
				</span>
			)}
			{rows.map(({ label, figure }, i) => (
				<Fragment key={label}>
					<span>
						{label}
						<span className="adm-vh">: </span>
					</span>
					<span className="adm-tipfigures__figure adm-num">
						{figure}
						{i === rows.length - 1 ? null : <span className="adm-vh">. </span>}
					</span>
				</Fragment>
			))}
		</span>
	);
}
