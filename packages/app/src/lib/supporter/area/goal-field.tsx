import { useEffect, useState } from 'react';
import { keyInAmountBox, regroupAmountBox } from '$lib/admin/amount-box';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { GOAL_CHOICES, GOAL_MODES, type GoalMode } from '$lib/forms/goal-modes';
import { type BoxState, TextField } from './field';

const asGoalMode = (value: unknown, fallback: GoalMode): GoalMode =>
	typeof value === 'string' && (GOAL_MODES as readonly string[]).includes(value)
		? (value as GoalMode)
		: fallback;

/** tracks the selected goal mode across user picks, server rejections, and form resets. */
export function useGoalMode(
	formId: string,
	field: { readonly initialValue?: unknown },
	defaultMode: GoalMode
): readonly [GoalMode, (next: GoalMode) => void] {
	// a failed submit can leave `initialValue` at its original value. keep the current choice
	// until reset (the refused end date test in ./start-form.dom.spec.tsx).
	const [mode, setMode] = useState(() => asGoalMode(field.initialValue, defaultMode));
	useEffect(() => {
		const form = document.forms.namedItem(formId);
		if (form === null) return;
		const onReset = () => setMode(defaultMode);
		form.addEventListener('reset', onReset);
		return () => form.removeEventListener('reset', onReset);
	}, [formId, defaultMode]);
	return [mode, setMode] as const;
}

/** the public form uses the registry's native radio group. */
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
				className="ds-check-group sa-goal-group"
				aria-invalid={errorId ? 'true' : undefined}
				aria-describedby={errorId}
			>
				<legend className="ds-label">Goal</legend>
				<div className="sa-goal-choices">
					{GOAL_CHOICES.map((choice) => {
						const noteId = 'note' in choice ? `${id}-${choice.value}-note` : undefined;
						return (
							<label className="ds-radio" key={choice.value}>
								<input
									type="radio"
									aria-invalid={errorId ? 'true' : undefined}
									name={name}
									value={choice.value}
									checked={mode === choice.value}
									onChange={() => onModeChange(choice.value)}
									aria-describedby={noteId}
								/>
								{choice.label}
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
							className="ds-field-help"
							id={`${id}-${choice.value}-note`}
							hidden={choice.value !== mode}
						>
							{choice.note}
						</p>
					) : null
				)}
			</fieldset>
			<GoalAmount goal={goal} mode={mode} />
		</div>
	);
}

/** Keep the draft through mode changes. Only the active amount or its blank substitute posts. */
export function GoalAmount({
	goal,
	mode,
	className
}: {
	readonly goal: BoxState;
	readonly mode: GoalMode;
	readonly className?: string;
}) {
	const fixed = mode === 'fixed';
	return (
		<>
			{fixed ? null : <input type="hidden" name={goal.name} value="" />}
			<div className={className} hidden={!fixed}>
				<TextField
					box={fixed ? goal : { ...goal, name: '' }}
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
		</>
	);
}
