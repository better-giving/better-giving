import { type CSSProperties, useId } from 'react';
import { type Figures, figuresText, Tip, TipFigures } from './tip';

/** the share of `part` in `whole`, as a percentage to two places. */
export const shareOf = (part: number, whole: number) =>
	whole <= 0 ? 0 : Math.round((part / whole) * 10_000) / 100;

export type MonthBar = {
	readonly month: string;
	readonly amount: number;
	/** what the bar counts: its name to a reader, its tip to everyone else. */
	readonly figures: Figures;
	/** a month whose money is not all in, drawn dashed. */
	readonly unfinished: boolean;
};

/** month-bars-css: one bar per month on one scale, and the run's two ends under the axis. */
export function MonthBars({
	label,
	bars,
	lastIsNow = false
}: {
	label: string;
	bars: readonly MonthBar[];
	lastIsNow?: boolean;
}) {
	const top = Math.max(...bars.map((bar) => bar.amount), 0);
	const base = useId();
	return (
		<div className="ds-month-bars">
			<ol className="ds-month-bars-plot" aria-label={label}>
				{bars.map(({ month, amount, figures, unfinished }) => {
					const tip = `${base}-${month}`;
					return (
						<li
							key={month}
							className="ds-month-bars-period"
							data-empty={amount > 0 ? undefined : ''}
						>
							<button
								type="button"
								className="ds-month-bars-hit"
								aria-label={figuresText(figures)}
								data-ds-tip={tip}
								data-ds-tip-press="open"
							>
								{amount > 0 ? (
									<span
										className="ds-month-bars-bar"
										data-unfinished={unfinished ? '' : undefined}
										style={{ '--ds-bar': `${shareOf(amount, top)}%` } as CSSProperties}
									/>
								) : null}
							</button>
							<Tip id={tip} hidden>
								<TipFigures {...figures} />
							</Tip>
						</li>
					);
				})}
			</ol>
			<div className="ds-month-bars-axis" aria-hidden="true">
				<span>{bars[0]?.month}</span>
				<span data-now={lastIsNow ? '' : undefined}>{bars.at(-1)?.month}</span>
			</div>
		</div>
	);
}
