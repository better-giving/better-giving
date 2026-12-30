// the goal a campaign or a program raises toward, in the one place both editors and both parsers
// import from. a component cannot import from `$lib/server/**`, so it is not there. the step a
// smart goal has reached is worked out in `$lib/server/pages/goal.ts`.

/** no goal, a growing goal, or one fixed amount: what a `goal_mode` box posts. */
export const GOAL_MODES = ['none', 'smart', 'fixed'] as const;
export type GoalMode = (typeof GOAL_MODES)[number];

/** the modes as an editor offers them, in chip order. */
export const GOAL_CHOICES = [
	{ value: 'none', label: 'None' },
	{ value: 'smart', label: 'Smart' },
	{ value: 'fixed', label: 'Fixed' }
] as const satisfies readonly { value: GoalMode; label: string }[];

/** how Smart works, shown in the on-demand tooltip inside the Smart chip. */
export function smartGoalTip(currency: string): string {
	const start = new Intl.NumberFormat('en-US', {
		style: 'currency',
		currency,
		maximumFractionDigits: 0
	}).format(100);
	return `Starts at ${start} and doubles each time donations reach it.`;
}

/** accessible name for the inline Fixed amount input, naming its currency unit. */
export function goalAmountLabel(currency: string): string {
	const unit =
		new Intl.NumberFormat('en-US', {
			style: 'currency',
			currency,
			currencyDisplay: 'name'
		})
			.formatToParts(100)
			.find((part) => part.type === 'currency')?.value ?? currency;
	return `Goal amount (${unit})`;
}
