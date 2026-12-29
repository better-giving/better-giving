// the goal a campaign or a program raises toward, in the one place both editors and both parsers
// import from. a component cannot import from `$lib/server/**`, so it is not there. the step a
// smart goal has reached is worked out in `$lib/server/pages/goal.ts`.

/** no goal, one amount, or one that moves up as gifts come in: what a `goal_mode` box posts. */
export const GOAL_MODES = ['none', 'fixed', 'smart'] as const;
export type GoalMode = (typeof GOAL_MODES)[number];

/** the modes as an editor offers them, in order. a smart goal's name does not say what it does. */
export const GOAL_CHOICES = [
	{ value: 'none', label: 'No goal' },
	{ value: 'fixed', label: 'Fixed amount' },
	{
		value: 'smart',
		label: 'Smart goal',
		note: 'A smart goal starts at $100 and doubles each time gifts reach it.'
	}
] as const satisfies readonly { value: GoalMode; label: string; note?: string }[];
