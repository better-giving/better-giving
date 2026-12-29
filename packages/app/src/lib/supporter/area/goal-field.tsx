import { useEffect, useState } from 'react';
import { keyInAmountBox, regroupAmountBox } from '$lib/admin/amount-box';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { GOAL_CHOICES, GOAL_MODES, type GoalMode } from '$lib/forms/goal-modes';
import { type BoxState, TextField } from './field';
import type { FormResult } from './supporter-form';

const asGoalMode = (value: unknown, fallback: GoalMode): GoalMode =>
	typeof value === 'string' && (GOAL_MODES as readonly string[]).includes(value)
		? (value as GoalMode)
		: fallback;

/** tracks the selected goal mode across user picks, server rejections, and form resets. */
export function useGoalMode(
	formId: string,
	field: { readonly initialValue?: unknown },
	defaultMode: GoalMode,
	lastResult: FormResult
): readonly [GoalMode, (next: GoalMode) => void] {
	const initial = asGoalMode(field.initialValue, defaultMode);
	const [mode, setMode] = useState<GoalMode>(initial);
	const [seenResult, setSeenResult] = useState(lastResult);
	if (lastResult !== seenResult) {
		setSeenResult(lastResult);
		setMode(initial);
	}
	useEffect(() => {
		const form = document.forms.namedItem(formId);
		if (form === null) return;
		const onReset = () => setMode(defaultMode);
		form.addEventListener('reset', onReset);
		return () => form.removeEventListener('reset', onReset);
	}, [formId, defaultMode]);
	return [mode, setMode] as const;
}

/** three-way goal selector styled with area.css for public screens where adm.css is not loaded. */
export function GoalField({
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
	const errorId = error ? `${id}-err` : undefined;
	return (
		<div className="sa-goal">
			<fieldset
				className="sa-goal-group"
				aria-invalid={errorId ? 'true' : undefined}
				aria-describedby={errorId}
			>
				<legend className="sa-goal-legend">Goal</legend>
				<div className="sa-goal-chips">
					{GOAL_CHOICES.map((choice) => {
						const noteId = 'note' in choice ? `${id}-${choice.value}-note` : undefined;
						return (
							<label className="sa-goal-chip" key={choice.value}>
								<input
									type="radio"
									className="ds-sr-only"
									name={name}
									value={choice.value}
									checked={mode === choice.value}
									onChange={() => onModeChange(choice.value)}
									aria-describedby={noteId}
								/>
								<span>{choice.label}</span>
							</label>
						);
					})}
				</div>
				{errorId ? (
					<p className="ds-field-err" id={errorId}>
						{error}
					</p>
				) : null}
				{GOAL_CHOICES.map((choice) =>
					'note' in choice ? (
						<p
							key={choice.value}
							className="sa-quiet sa-goal-note"
							id={`${id}-${choice.value}-note`}
							hidden={choice.value !== mode}
						>
							{choice.note}
						</p>
					) : null
				)}
			</fieldset>
			{mode === 'fixed' ? (
				<div className="sa-goal-amount">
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
