import { Field } from '@better-giving/operator/components/forms/Field';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import type { ReactNode, SyntheticEvent } from 'react';
import { currencySymbol } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { PROGRAM_FIELD_LABELS } from '$lib/programs/fields';
import { MAX_PROGRAM_DESCRIPTION } from '$lib/programs/input-schema';
import { drawAmountEntry, keyInAmountBox, regroupAmountBox } from '../amount-box';
import { type Box, boxProps } from '../use-admin-form';

// what a program is called, what it is for and what it is raising.
//
// the whole of a program, which is why it is one group and not several: a cause is a name, a
// sentence and a goal, and everything else a screen shows about one — the gifts recorded against
// it, whether it is still offered — is read rather than typed. it takes its own boxes rather than a
// form for the reason `../forms/giving-fields.tsx` states, and draws no division: the editor's card
// is one.
//
// the name is the donor-facing word. it is on a donation form's list wherever a form offers one
// (`$lib/forms/program-modes.ts`), so the box that carries it is not a staff label with a public
// twin somewhere — there is one string, and it heads the program's public page too.
//
// every element here is the library's, and each names its own describing blocks from the id it is
// handed, so this file composes no `aria-describedby` of its own. what is left is the arrangement,
// which packages/operator/src/styles/adm.css draws and this file names rather than restates.

type ProgramFieldsProps = {
	/** the boxes this group is, as conform's metadata describes them. */
	readonly boxes: {
		readonly name: Box;
		readonly description: Box;
		readonly goal_minor: Box;
	};
	/** the program's photo, beside the name: ./photo-control.tsx. */
	readonly photo?: ReactNode;
	/** the group's own submit, at the foot of the group it saves. */
	readonly footer?: ReactNode;
};

export function ProgramFields({ boxes, photo, footer }: ProgramFieldsProps) {
	const goal = boxes.goal_minor;
	const regroup = (event: SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
		regroupAmountBox(event, FORM_CURRENCY);
	};
	return (
		<div className="adm-stack">
			{/* the message is handed over as a node rather than as the string, so a sentence that
			    marks a value with backticks is drawn as code rather than shown with the marks in
			    it (`@better-giving/operator/code-spans`). `Field` hands whatever it is given to
			    `@better-giving/operator/components/forms/FieldMessage`, which wraps it whole. */}
			<Field
				label={PROGRAM_FIELD_LABELS.name}
				required
				{...boxProps(boxes.name)}
				error={
					boxes.name.errors?.[0] === undefined ? undefined : (
						<MarkedText text={boxes.name.errors[0]} />
					)
				}
			/>

			{photo}

			{/* a multi-line box, because what goes in it is a sentence and a single line hides
			    every word but the last few typed. */}
			<Field
				as="textarea"
				label={PROGRAM_FIELD_LABELS.description}
				required
				hint={`Up to ${MAX_PROGRAM_DESCRIPTION} characters.`}
				{...boxProps(boxes.description)}
				error={
					boxes.description.errors?.[0] === undefined ? undefined : (
						<MarkedText text={boxes.description.errors[0]} />
					)
				}
			/>

			<Field
				label={PROGRAM_FIELD_LABELS.goal_minor}
				optional
				className="adm-num"
				inputMode="decimal"
				{...boxProps(goal)}
				prefix={currencySymbol(FORM_CURRENCY)}
				defaultValue={
					goal.defaultValue === undefined
						? undefined
						: drawAmountEntry(goal.defaultValue, FORM_CURRENCY)
				}
				onKeyDown={(event) => keyInAmountBox(event, FORM_CURRENCY)}
				onInput={regroup}
				onCompositionEnd={regroup}
				error={goal.errors?.[0] === undefined ? undefined : <MarkedText text={goal.errors[0]} />}
			/>

			{footer}
		</div>
	);
}
