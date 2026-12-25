import { Field } from '@better-giving/operator/components/forms/Field';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import type { SyntheticEvent } from 'react';
import { currencySymbol } from '$lib/donations/money';
import { FORM_FIELD_LABELS } from '$lib/forms/fields';
import { BrandColourField } from '../settings/brand-colour-field';
import { drawAmountEntry, keyInAmountBox, regroupAmountBox } from '../amount-box';
import { type Box, boxProps } from '../use-admin-form';

// what a donation form is raising, where it leaves a donor who has given, and the colour it is drawn
// in: the optional boxes of a form that stands on a site of its own. the rules are `readGoal` and
// `FORM_FIELD_RULES.brand_colour` in `$lib/forms/input-schema.ts` and `readLandingUrl` in
// `$lib/forms/landing-url.ts`.

export function FormAppealFields({
	boxes,
	currency
}: {
	readonly boxes: {
		readonly goal_minor: Box;
		readonly landing_url: Box;
		readonly brand_colour: Box;
	};
	readonly currency: string;
}) {
	const { goal_minor: goal, landing_url: landing, brand_colour: colour } = boxes;
	const regroup = (event: SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
		regroupAmountBox(event, currency);
	};
	const message = (box: Box) =>
		box.errors?.[0] === undefined ? undefined : <MarkedText text={box.errors[0]} />;
	return (
		<>
			<Field
				label={FORM_FIELD_LABELS.goal_minor}
				optional
				className="adm-num"
				inputMode="decimal"
				{...boxProps(goal)}
				prefix={currencySymbol(currency)}
				defaultValue={
					goal.defaultValue === undefined ? undefined : drawAmountEntry(goal.defaultValue, currency)
				}
				onKeyDown={(event) => keyInAmountBox(event, currency)}
				onInput={regroup}
				onCompositionEnd={regroup}
				error={message(goal)}
			/>
			<Field
				label={FORM_FIELD_LABELS.landing_url}
				optional
				inputMode="url"
				autoCapitalize="none"
				spellCheck={false}
				placeholder="https://www.example.org/thank-you"
				{...boxProps(landing)}
				error={message(landing)}
			/>
			<BrandColourField
				label={FORM_FIELD_LABELS.brand_colour}
				wellLabel="Pick the color"
				optional
				placeholder="#1f6feb"
				{...boxProps(colour)}
				defaultValue={colour.defaultValue ?? ''}
				error={message(colour)}
			/>
		</>
	);
}
