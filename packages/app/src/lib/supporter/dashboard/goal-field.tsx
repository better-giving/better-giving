import { ChoiceChips } from '@better-giving/operator/components/forms/ChoiceChips';
import { keyInAmountBox, regroupAmountBox } from '$lib/admin/amount-box';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { GOAL_CHOICES, type GoalMode } from '$lib/forms/goal-modes';
import { type BoxState, TextField } from '../area/field';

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
			{mode === 'fixed' ? (
				<div className="adm-chosen-box">
					<TextField
						box={goal}
						label="Amount to raise"
						prefix="$"
						inputMode="decimal"
						onKeyDown={(event) => keyInAmountBox(event, FORM_CURRENCY)}
						onInput={(event) => {
							regroupAmountBox(event, FORM_CURRENCY);
						}}
						onCompositionEnd={(event) => {
							regroupAmountBox(event, FORM_CURRENCY);
						}}
					/>
				</div>
			) : (
				<input type="hidden" name={goal.name} value="" />
			)}
		</div>
	);
}
