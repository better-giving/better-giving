import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { GoalChoiceField } from '$lib/forms/goal-choice-field';
import { GOAL_MODES, type GoalMode } from '$lib/forms/goal-modes';
import type { BoxState } from './field';

export const asGoalMode = (value: unknown, fallback: GoalMode): GoalMode =>
	typeof value === 'string' && (GOAL_MODES as readonly string[]).includes(value)
		? (value as GoalMode)
		: fallback;

/** tracks the selected goal mode across user picks, server rejections, and form resets. */
export function useGoalMode(
	formId: string,
	field: { readonly name: string; readonly initialValue?: unknown },
	defaultMode: GoalMode
): readonly [GoalMode, (next: GoalMode) => void] {
	// a failed submit can leave `initialValue` at its original value. keep the current choice
	// until reset (the refused end date test in ./start-form.dom.spec.tsx).
	const [mode, setMode] = useState(() => asGoalMode(field.initialValue, defaultMode));
	// keep the reset listener attached across `defaultMode` changes and read the latest value so
	// `useAdminForm`'s post-save reset does not miss it or revert to an earlier mode.
	const putBack = useEffectEvent(() => setMode(defaultMode));
	useEffect(() => {
		const form = document.forms.namedItem(formId);
		if (form === null) return;
		const onReset = () => putBack();
		form.addEventListener('reset', onReset);
		return () => form.removeEventListener('reset', onReset);
	}, [formId]);
	// notify conform after commit so form.dirty reads the enabled or blanked goal input beside the chosen mode.
	const lastMode = useRef(mode);
	useEffect(() => {
		if (lastMode.current === mode) return;
		lastMode.current = mode;
		document.forms
			.namedItem(formId)
			?.querySelector(`input[name="${CSS.escape(field.name)}"]:checked`)
			?.dispatchEvent(new Event('input', { bubbles: true }));
	}, [formId, field.name, mode]);
	return [mode, setMode] as const;
}

/** three-way Goal selector shared by public start and signed-in supporter forms. */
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
	return (
		<GoalChoiceField
			id={id}
			modeName={name}
			mode={mode}
			onModeChange={onModeChange}
			modeError={error}
			amountId={goal.id}
			amountName={goal.name}
			defaultValue={goal.defaultValue}
			amountError={goal.error}
		/>
	);
}
