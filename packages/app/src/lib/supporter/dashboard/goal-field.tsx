import { ChoiceChips } from '@better-giving/operator/components/forms/ChoiceChips';
import { GOAL_CHOICES, type GoalMode } from '$lib/forms/goal-modes';
import type { BoxState } from '../area/field';
import { GoalAmount } from '../area/goal-field';

/** three-way goal selector for signed-in supporter forms where adm.css is loaded. */
export function DashboardGoalField({
	id,
	name,
	mode,
	onModeChange,
	goal,
	error
}: {
	readonly id: string;
	readonly name: string;
	readonly mode: GoalMode;
	readonly onModeChange: (next: GoalMode) => void;
	readonly goal: BoxState;
	readonly error?: string | undefined;
}) {
	return (
		<div className="adm-owngoal">
			<ChoiceChips
				id={id}
				name={name}
				legend="Goal"
				taken={mode}
				error={error}
				options={GOAL_CHOICES.map((choice) => ({
					...choice,
					checked: mode === choice.value,
					onChange: () => onModeChange(choice.value)
				}))}
			/>
			<GoalAmount goal={goal} mode={mode} className="adm-chosen-box" />
		</div>
	);
}
