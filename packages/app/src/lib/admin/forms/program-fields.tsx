import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { useState } from 'react';
import { FORM_FIELD_LABELS } from '$lib/forms/fields';
import {
	programChoices,
	PROGRAM_CHOICE_NOTE,
	PROGRAM_MODE_LABELS,
	PROGRAM_MODES,
	type ProgramMode
} from '$lib/forms/program-modes';
import type { Box } from '../use-admin-form';

// `form_program_pinned_check` in $lib/server/db/schema.ts ties the id to the mode.
// $lib/server/conform.ts requires both fields, even when there is no program to pick.

/** one line of the program list: the id a gift is recorded against, and the name a fundraiser gave it. */
type ProgramOption = {
	readonly value: string;
	readonly label: string;
};

type FormProgramFieldsProps = {
	/** the two boxes this group is, as conform's metadata describes them. */
	readonly boxes: {
		readonly program_mode: Box;
		readonly program_id: Box;
	};
	/** every active program, in the order the screen read them. empty is an ordinary state. */
	readonly programs: readonly ProgramOption[];
	/**
	 * the archived program this form is still pinned to, where it is pinned to one.
	 *
	 * it is not in `programs` and may not be added to it: a retired cause is not offered to a form
	 * that is not already on it. with active programs present, the second select appends it until
	 * another is chosen; when it is the only program, `programChoices` shows it in the mode select.
	 */
	readonly retired?: ProgramOption | null;
};

/** the chosen mode, from a box that carries whatever a body last put in it. */
function asMode(value: string | undefined): ProgramMode {
	return PROGRAM_MODES.find((mode) => mode === value) ?? 'none';
}

const MODE_OPTIONS: readonly ProgramOption[] = PROGRAM_MODES.map((mode) => ({
	value: mode,
	label: PROGRAM_MODE_LABELS[mode]
}));

/** the first line of the program list, which is the choice a pinned form has not made yet. */
const CHOOSE = 'Choose a program';

/** said when a mode change puts the program box on the screen, and nothing otherwise. */
const REVEALED = 'Choose which program below.';

export function FormProgramFields({ boxes, programs, retired }: FormProgramFieldsProps) {
	const [mode, setMode] = useState<ProgramMode>(() => asMode(boxes.program_mode.defaultValue));
	// a second state rather than the mode read again: a form loaded already pinned opens with the
	// program box on the screen, so nothing appeared and a reader is told nothing on arrival.
	const [revealed, setRevealed] = useState('');

	const programError = boxes.program_id.errors?.[0];
	const noPrograms = !programs.length && !retired;
	if (
		noPrograms &&
		(boxes.program_mode.defaultValue ?? 'none') === 'none' &&
		boxes.program_mode.errors?.[0] === undefined &&
		programError === undefined
	) {
		return (
			<>
				<input type="hidden" name={boxes.program_mode.name} value="none" />
				<input type="hidden" name={boxes.program_id.name} value="" />
			</>
		);
	}
	const { modes, sole } = programChoices(
		MODE_OPTIONS,
		programs,
		retired,
		boxes.program_mode.defaultValue
	);
	const modeError =
		boxes.program_mode.errors?.[0] ??
		(sole !== undefined || mode !== 'pinned' ? programError : undefined);

	return (
		<div className="adm-stack">
			{/* a hint only on the choice whose name does not say what a donor meets.

			    the refusal goes over as a node rather than as the string, so a sentence marking a
			    value with backticks is drawn as code rather than shown with the marks in it
			    (`@better-giving/operator/code-spans`). */}
			<SelectWithNote
				id={boxes.program_mode.id}
				name={boxes.program_mode.name}
				label={FORM_FIELD_LABELS.program_mode}
				defaultValue={boxes.program_mode.defaultValue}
				options={modes}
				hint={mode === 'choice' ? PROGRAM_CHOICE_NOTE : undefined}
				onValueChange={(value) => {
					const chosen = asMode(value);
					setMode(chosen);
					setRevealed(chosen === 'pinned' && !sole ? REVEALED : '');
				}}
				error={modeError === undefined ? undefined : <MarkedText text={modeError} />}
			/>

			{sole ? (
				<input
					type="hidden"
					name={boxes.program_id.name}
					value={mode === 'pinned' ? sole.value : ''}
				/>
			) : (
				<div hidden={mode !== 'pinned'}>
					{/* the blank line is the first one and carries a word rather than nothing: an empty
				    option reads as a program with no name. it is not a mode of its own — a form
				    that names no cause is `No program` above, and this is the pinned form that has
				    not picked one yet. */}
					<SelectWithNote
						id={boxes.program_id.id}
						name={boxes.program_id.name}
						label="Which program"
						defaultValue={boxes.program_id.defaultValue}
						options={[{ value: '', label: CHOOSE }, ...programs]}
						retired={retired ?? undefined}
						error={programError === undefined ? undefined : <MarkedText text={programError} />}
					/>
				</div>
			)}

			{/* the box above arrives by a change to another box, which a reader who cannot see it
			    is told about by nothing else: it is described by `aria-describedby` on the box
			    already focused, and that is read on the box a reader moves to next rather than
			    when the mode changed.

			    it stays mounted through every mode, because a region that arrives carrying its own
			    text is one insertion rather than a change and is announced by nobody. */}
			<span className="adm-vh" aria-live="polite">
				{revealed}
			</span>
		</div>
	);
}
