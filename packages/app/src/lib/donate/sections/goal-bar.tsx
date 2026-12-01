import { formatOffer } from '@better-giving/form/money';
import type { PageGoal, PageMoney } from './types';

// how far a campaign is toward its goal. the figure is what the route hands over (`PageGoal`), and
// the words carry the reading; the bar is the registry's `progress-css`
// (packages/operator/src/registry/styles/progress-css.css), a progressbar named for what it
// measures and valued in percent. the registry's percentage label is not drawn: the words beside
// the bar already say the figures. the percent is worked out as the item's usage note says
// (packages/operator/src/registry/styles/progress-css.usage.md), whole and rounded down, and drives
// the fill, `aria-valuenow` and the state alike; past the goal the bar stays full and
// `aria-valuetext` says the real figure. `goalMinor` is positive: `parsePage` in
// ../../page/catalog.ts refuses any other goal.

export function GoalBar({ goal, money }: { readonly goal: PageGoal; readonly money: PageMoney }) {
	const raised = formatOffer(goal.raisedMinor, money.locale, money.currency);
	const total = formatOffer(goal.goalMinor, money.locale, money.currency);
	const percent = Math.floor((goal.raisedMinor * 100) / goal.goalMinor);
	const capped = Math.min(percent, 100);
	const reached = percent >= 100;
	const meta = [
		reached ? 'Goal reached' : null,
		goal.endsAt === null ? null : `Ends ${goal.endsAt}`
	].filter((part) => part !== null);
	const track = (
		<div className="ds-progress">
			<div
				className="ds-progress-track"
				data-state={reached ? 'met' : percent === 0 ? 'empty' : undefined}
				role="progressbar"
				aria-label="Progress toward the goal"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={capped}
				aria-valuetext={`${percent}% of the goal`}
			>
				<div className="ds-progress-fill" style={{ width: `${capped}%` }} />
			</div>
		</div>
	);
	return (
		<div className="page-goal">
			<p className="page-goal-figures">
				<span className="page-goal-raised">{raised}</span>{' '}
				<span className="page-goal-of">raised of {total} goal</span>
			</p>
			{track}
			{meta.length === 0 ? null : <p className="page-goal-meta">{meta.join(' · ')}</p>}
		</div>
	);
}
