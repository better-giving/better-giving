import { CheckboxGroup } from '@better-giving/operator/components/forms/CheckboxGroup';
import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import type { Box } from '../use-admin-form';
import { SHARE_MESSAGE_MAX } from '$lib/page/catalog';
import { useId, useState } from 'react';
import { PROGRAM_MODE_LABELS, PROGRAM_MODES } from '$lib/forms/program-modes';
import type { DonationPageSettingsSeed } from '$lib/page/edit-forms';
import type { MonthlyOff } from '$lib/page/settings-form';
type ProgramOption = { readonly value: string; readonly label: string };

const MODE_OPTIONS: readonly ProgramOption[] = PROGRAM_MODES.map((mode) => ({
	value: mode,
	label: mode === 'choice' ? 'Donor chooses a program' : PROGRAM_MODE_LABELS[mode]
}));

const NO_PROGRAM = MODE_OPTIONS.filter(({ value }) => value === 'none');

/**
 * where a gift goes and, while that is one program, which: two selects side by side. the program
 * id is sent even when the select is absent because every box a form states must arrive
 * ($lib/server/conform.ts), as $lib/admin/forms/program-fields.tsx keeps it.
 */
function ProgramPair({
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
	const noPrograms = programs.length === 0 && !retired;
	return (
		<div className="adm-pair adm-pair--side">
			<SelectWithNote
				id={modeBox.id}
				name={modeBox.name}
				label="Where a gift goes"
				defaultValue={modeBox.defaultValue}
				options={noPrograms ? NO_PROGRAM : MODE_OPTIONS}
				onValueChange={setMode}
				error={marked(modeBox.errors?.[0])}
			/>
			{mode !== 'pinned' ? (
				<input type="hidden" name={program.name} value="" />
			) : (
				<SelectWithNote
					id={program.id}
					name={program.name}
					label="Program"
					defaultValue={program.defaultValue}
					options={[{ value: '', label: 'Choose a program' }, ...programs]}
					retired={retired ?? undefined}
					hint={programs.length === 0 ? 'Add a program under Programs first.' : undefined}
					error={marked(program.errors?.[0])}
				/>
			)}
		</div>
	);
}

/** "n/max" under a box, read with it. */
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
		<div className="adm-stack adm-stack--tight">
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
const MONTHLY_OFF: Readonly<Record<MonthlyOff, string>> = {
	no_account:
		'Monthly giving is off until a connected payment account can collect recurring gifts.',
	not_chosen: 'Monthly giving is turned off under Payments.'
};

type Check = Pick<Box, 'id' | 'name'> & { readonly defaultChecked?: boolean | undefined };
type BoxFields = {
	readonly program_id: Box;
	readonly program_mode: Box;
	readonly open_on_monthly: Check;
	readonly dedication_on: Check;
};
export function DonationBox({
	fields,
	seed,
	hideMonthly = false
}: {
	fields: BoxFields;
	seed: DonationPageSettingsSeed;
	/** the box takes no monthly gift, so the checkbox is left out and its saved setting kept. */
	hideMonthly?: boolean;
}) {
	const id = useId();
	return (
		<>
			<ProgramPair
				mode={fields.program_mode}
				program={fields.program_id}
				programs={seed.programs}
				retired={seed.retired}
			/>
			{hideMonthly && seed.boxes.open_on_monthly ? (
				<input type="hidden" name={fields.open_on_monthly.name} value="on" />
			) : null}
			<CheckboxGroup
				id={`${id}-opens`}
				items={[
					...(hideMonthly
						? []
						: [
								{
									id: fields.open_on_monthly.id,
									name: fields.open_on_monthly.name,
									label: 'Start on monthly gifts',
									defaultChecked: fields.open_on_monthly.defaultChecked,
									note: seed.monthlyOff === null ? undefined : MONTHLY_OFF[seed.monthlyOff]
								}
							]),
					{
						id: fields.dedication_on.id,
						name: fields.dedication_on.name,
						label: 'Start with the dedication open',
						defaultChecked: fields.dedication_on.defaultChecked
					}
				]}
			/>
		</>
	);
}
