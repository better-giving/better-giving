import { Mark } from '@better-giving/operator/components/status/Mark';
import {
	choice_amount,
	sync_choice_amount
} from '@better-giving/operator/registry/styles/choice-amount-css.js';
import { type ReactNode, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';
import {
	drawAmountEntry,
	isComposing,
	keyInAmountBox,
	regroupAmountBox
} from '$lib/admin/amount-box';
import { currencySymbol } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { type GoalMode, goalAmountLabel, smartGoalTip } from '$lib/forms/goal-modes';
import { useTips } from '$lib/use-tips';

// one compound Goal field shared across all five forms (public start, signed-in create and edit,
// nonprofit campaign Goal card, and program editor), built on the registry's `choice-amount-css`
// and `tooltip-css` items. None, Smart (with an independent press-to-open help button), and Fixed
// (which expands in place into the currency input) stay in one fieldset under one regular `.ds-label`
// legend. switching away disables the input while retaining its draft and posts a single blank
// substitute so every box a form states still arrives (`$lib/server/conform.ts`).

type ControlledAmount = {
	readonly value: string;
	readonly onValueChange: (next: string) => void;
	readonly defaultValue?: undefined;
	readonly inputKey?: undefined;
};

type UncontrolledAmount = {
	readonly defaultValue?: string | undefined;
	readonly inputKey?: string | undefined;
	readonly value?: undefined;
	readonly onValueChange?: undefined;
};

export type GoalChoiceFieldProps = {
	readonly id: string;
	readonly legend?: string | undefined;
	readonly modeName: string;
	readonly mode: GoalMode;
	readonly onModeChange: (next: GoalMode) => void;
	readonly modeError?: ReactNode;
	readonly amountId: string;
	readonly amountName: string;
	readonly amountError?: ReactNode;
	readonly currency?: string | undefined;
} & (ControlledAmount | UncontrolledAmount);

export function GoalChoiceField({
	id,
	legend = 'Goal',
	modeName,
	mode,
	onModeChange,
	modeError,
	amountId,
	amountName,
	amountError,
	currency = FORM_CURRENCY,
	value,
	onValueChange,
	defaultValue,
	inputKey
}: GoalChoiceFieldProps) {
	useTips();
	const rootRef = useRef<HTMLFieldSetElement>(null);
	const uniqueTip = useId();
	const tipId = `${id}-${uniqueTip}-smart-tip`;
	const fixed = mode === 'fixed';
	const modeErrorId = modeError ? `${id}-err` : undefined;
	const amountErrorId = fixed && amountError ? `${amountId}-err` : undefined;
	const controlled = onValueChange !== undefined;
	const [composed, setComposed] = useState<string | null>(null);

	useEffect(() => {
		const root = rootRef.current;
		if (root === null) return undefined;
		return choice_amount(root);
	}, []);

	useEffect(() => {
		const root = rootRef.current;
		if (root !== null) sync_choice_amount(root);
	}, [mode, value, defaultValue, inputKey, modeError, amountError]);

	const handleUncontrolledInput = (event: SyntheticEvent<HTMLInputElement>) => {
		regroupAmountBox(event, currency);
	};

	const amountInputProps = controlled
		? {
				value: composed ?? drawAmountEntry(value ?? '', currency),
				onChange: (event: SyntheticEvent<HTMLInputElement>) => {
					const entry = regroupAmountBox(event, currency);
					setComposed(isComposing(event) ? event.currentTarget.value : null);
					onValueChange(entry);
				},
				onCompositionEnd: (event: SyntheticEvent<HTMLInputElement>) => {
					setComposed(null);
					onValueChange(regroupAmountBox(event, currency));
				}
			}
		: {
				defaultValue:
					defaultValue === undefined ? undefined : drawAmountEntry(defaultValue, currency),
				onInput: handleUncontrolledInput,
				onCompositionEnd: handleUncontrolledInput
			};

	return (
		<>
			<fieldset
				ref={rootRef}
				className="ds-choice-amount adm-choice-amount"
				aria-invalid={modeErrorId ? 'true' : undefined}
				aria-describedby={modeErrorId}
			>
				<legend className="ds-label">{legend}</legend>
				<div className="ds-choice-amount-row">
					<label className="ds-choice-amount-chip">
						<input
							type="radio"
							name={modeName}
							value="none"
							checked={mode === 'none'}
							onChange={() => onModeChange('none')}
							aria-invalid={modeErrorId ? 'true' : undefined}
						/>
						<span>None</span>
					</label>
					<div className="ds-choice-amount-pill">
						<label className="ds-choice-amount-option">
							<input
								type="radio"
								name={modeName}
								value="smart"
								checked={mode === 'smart'}
								onChange={() => onModeChange('smart')}
								aria-invalid={modeErrorId ? 'true' : undefined}
							/>
							<span>Smart</span>
						</label>
						<button
							type="button"
							className="ds-icon-bare ds-icon-bare-xs-plus ds-choice-amount-tip"
							aria-label="How Smart works"
							aria-describedby={tipId}
							data-ds-tip-press="open"
						>
							<Mark name="circle-question-mark" />
						</button>
					</div>
					<div className="ds-choice-amount-expand">
						<label className="ds-choice-amount-face">
							<input
								type="radio"
								name={modeName}
								value="fixed"
								checked={fixed}
								onChange={() => onModeChange('fixed')}
								aria-controls={amountId}
								aria-invalid={modeErrorId ? 'true' : undefined}
							/>
							<span>Fixed</span>
						</label>
						<div className="ds-choice-amount-editor">
							<span className="ds-choice-amount-prefix" aria-hidden="true">
								{currencySymbol(currency)}
							</span>
							<input
								key={inputKey}
								type="text"
								id={amountId}
								name={amountName}
								className="ds-choice-amount-input"
								inputMode="decimal"
								autoComplete="off"
								aria-label={goalAmountLabel(currency)}
								aria-required={fixed ? 'true' : undefined}
								aria-invalid={amountErrorId ? 'true' : undefined}
								aria-describedby={amountErrorId}
								data-manual-invalid=""
								disabled={!fixed}
								onKeyDown={(event) => keyInAmountBox(event, currency)}
								{...amountInputProps}
							/>
						</div>
					</div>
				</div>
				{modeErrorId ? (
					<p className="ds-field-err" id={modeErrorId} role="alert">
						{modeError}
					</p>
				) : null}
				{amountErrorId ? (
					<p className="ds-field-err ds-choice-amount-err" id={amountErrorId} role="alert">
						{amountError}
					</p>
				) : null}
			</fieldset>
			{fixed ? null : <input type="hidden" name={amountName} value="" />}
			<div id={tipId} className="ds-tip" popover="manual" role="tooltip">
				{smartGoalTip(currency)}
			</div>
		</>
	);
}
