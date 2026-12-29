import { formatOffer } from '@better-giving/form/money';
import type { PageMoney } from '../../donate/sections/types';
import * as copy from './copy';
import type { FundraiserTotals } from './types';

// what a live fundraiser has raised, on a plane: the figure, the goal beside it when there is one,
// the registry's goal bar (`progress-css`, packages/operator/src/registry/styles), and the gift
// count under it. no gift's amount is listed. without a goal it shows the raised figure and the
// count alone, with no badge or bar. at 0% the bar is `empty`, and with no gifts a line in the
// count's place invites the first one. at the goal or past it the bar is `met`, a badge says so
// over the figure, and a line under the count says gifts are still open. the label may pass 100%;
// the fill and `aria-valuenow` stop there.

/** the whole percent of the goal raised, rounded down, uncapped: the registry's own arithmetic. */
export function percentOfGoal({
	raisedMinor,
	goalMinor
}: {
	readonly raisedMinor: number;
	readonly goalMinor: number;
}): number {
	return Math.floor((Math.max(0, raisedMinor) * 100) / goalMinor);
}

export function FundraiserRaised({
	totals,
	goalReached,
	money,
	countdown = null,
	ended = false
}: {
	readonly totals: FundraiserTotals;
	readonly goalReached: boolean;
	readonly money: PageMoney;
	readonly countdown?: string | null | undefined;
	readonly ended?: boolean | undefined;
}) {
	const none = totals.gifts === 0;
	const goalMinor = totals.goalMinor;
	const meta = (
		<div className="fundraiser-raised-meta">
			<p className="fundraiser-raised-note">
				{none && !ended ? copy.NO_GIFTS_YET : copy.giftCount(totals.gifts, money.locale)}
			</p>
			{!ended && countdown !== null ? <p className="fundraiser-raised-note">{countdown}</p> : null}
		</div>
	);
	if (goalMinor === null) {
		return (
			<div className="fundraiser-raised" data-area="raised">
				<p className="fundraiser-figures">
					<span className="fundraiser-figure">
						{formatOffer(totals.raisedMinor, money.locale, money.currency)}
					</span>{' '}
					<span className="fundraiser-figure-label">{copy.RAISED}</span>
				</p>
				{meta}
			</div>
		);
	}
	const percent = percentOfGoal({ raisedMinor: totals.raisedMinor, goalMinor });
	const shown = Math.min(100, percent);
	const label = copy.raisedOfGoal(formatOffer(goalMinor, money.locale, money.currency));
	return (
		<div className="fundraiser-raised" data-area="raised">
			{goalReached ? (
				<p>
					<span className="ds-badge ds-badge-success">{copy.GOAL_REACHED}</span>
				</p>
			) : null}
			<p className="fundraiser-figures">
				<span className="fundraiser-figure">
					{formatOffer(totals.raisedMinor, money.locale, money.currency)}
				</span>{' '}
				<span className="fundraiser-figure-label">{label}</span>
			</p>
			<div className="ds-progress">
				<div
					className="ds-progress-track"
					data-state={goalReached ? 'met' : shown === 0 ? 'empty' : undefined}
					role="progressbar"
					aria-label={copy.AMOUNT_RAISED}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={shown}
					aria-valuetext={copy.ofGoal(percent)}
				>
					<div className="ds-progress-fill" style={{ width: `${shown}%` }} />
				</div>
				<span className="ds-progress-label" aria-hidden="true">
					{percent}%
				</span>
			</div>
			{meta}
			{goalReached && !ended ? <p className="fundraiser-raised-note">{copy.STILL_OPEN}</p> : null}
		</div>
	);
}
