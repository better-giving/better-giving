import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import type { Box } from '../use-admin-form';
import { SHARE_MESSAGE_MAX } from '$lib/page/catalog';
import { useId, useState } from 'react';
import { programChoices, PROGRAM_MODE_LABELS, PROGRAM_MODES } from '$lib/forms/program-modes';
type ProgramOption = { readonly value: string; readonly label: string };

const MODE_OPTIONS: readonly ProgramOption[] = PROGRAM_MODES.map((mode) => ({
	value: mode,
	label: mode === 'choice' ? 'Donor chooses a program' : PROGRAM_MODE_LABELS[mode]
}));

/** $lib/server/conform.ts requires both fields even when the program picker is hidden. */
export function ProgramPair({
	mode: modeBox,
	program,
	programs,
	retired
}: {
	readonly mode: Box;
	readonly program: Box;
	readonly programs: readonly ProgramOption[];
	readonly retired: ProgramOption | null;
}) {
	const [mode, setMode] = useState(modeBox.defaultValue ?? 'none');
	const marked = (said: string | undefined) =>
		said === undefined ? undefined : <MarkedText text={said} />;
	const programError = program.errors?.[0];
	const noPrograms = !programs.length && !retired;
	if (
		noPrograms &&
		(modeBox.defaultValue ?? 'none') === 'none' &&
		modeBox.errors?.[0] === undefined &&
		programError === undefined
	) {
		return (
			<>
				<input type="hidden" name={modeBox.name} value="none" />
				<input type="hidden" name={program.name} value="" />
			</>
		);
	}
	const { modes, sole } = programChoices(MODE_OPTIONS, programs, retired, modeBox.defaultValue);

	return (
		<div className="adm-pair adm-pair--side">
			<SelectWithNote
				id={modeBox.id}
				name={modeBox.name}
				label="Where a gift goes"
				defaultValue={modeBox.defaultValue}
				options={modes}
				onValueChange={setMode}
				error={marked(
					modeBox.errors?.[0] ??
						(sole !== undefined || mode !== 'pinned' ? programError : undefined)
				)}
			/>
			{mode !== 'pinned' || sole ? (
				<input
					type="hidden"
					name={program.name}
					value={mode === 'pinned' && sole ? sole.value : ''}
				/>
			) : (
				<SelectWithNote
					id={program.id}
					name={program.name}
					label="Program"
					defaultValue={program.defaultValue}
					options={[{ value: '', label: 'Choose a program' }, ...programs]}
					retired={retired ?? undefined}
					error={marked(programError)}
				/>
			)}
		</div>
	);
}

/** "n/max" for a box, read with it. */
export function Counter({ id, count, max }: { id: string; count: number; max: number }) {
	return (
		<p className="adm-hint adm-num adm-counter" id={id} data-over={count > max || undefined}>
			{count.toLocaleString('en-US')}/{max.toLocaleString('en-US')}
		</p>
	);
}

export function ShareMessage({
	field,
	value,
	campaign
}: {
	field: Box;
	value: unknown;
	campaign: boolean;
}) {
	const id = useId();
	const shareCount = typeof value === 'string' ? value.trim().length : 0;
	return (
		<div className="adm-counted">
			<Field
				id={field.id}
				name={field.name}
				as="textarea"
				label="Share message"
				hint={
					campaign
						? 'What a donor’s post says when they share the page. Left empty, it says the campaign’s name.'
						: 'What a donor’s post says when they share the page. Left empty, it says the title.'
				}
				defaultValue={field.defaultValue}
				aria-describedby={`${id}-share-count`}
				error={field.errors?.[0]}
			/>
			<Counter id={`${id}-share-count`} count={shareCount} max={SHARE_MESSAGE_MAX} />
		</div>
	);
}
