// the `form.program_mode` vocabulary, in the one place both a component and the schema may import
// from.
//
// not under `$lib/server/**`, for the reason ./statuses.ts is not: the array is the source of the
// `form_program_mode_check` constraint in `$lib/server/db/schema.ts` *and* the source of the words
// a screen renders, and a component cannot import from `$lib/server/**` at all. declared in a
// route instead, the labels are declared again by the next screen that renders a mode.
//
// the dependency runs server -> shared and never back: `$lib/server/db/schema.ts` imports this,
// this imports nothing.

/**
 * what a form does about causes: names one, offers the donor the active list, or asks nothing.
 *
 * `none` is what every form holds until somebody changes it, so a deployment that never makes a
 * cause never meets the other two.
 */
export const PROGRAM_MODES = ['none', 'pinned', 'choice'] as const;
export type ProgramMode = (typeof PROGRAM_MODES)[number];

/**
 * what a mode is called on a screen.
 *
 * keyed by `ProgramMode` rather than `string`, so a fourth mode is a type error here rather than a
 * raw `pinned` rendered somewhere by a `?? value` fallback — the same discipline
 * `FORM_STATUS_LABELS` in ./statuses.ts is under.
 *
 * none of the three is the value it writes. `pinned` is a word about a row, and what an operator
 * is choosing between is how many causes the form asks about: none, one, or theirs to pick.
 */
export const PROGRAM_MODE_LABELS: Record<ProgramMode, string> = {
	none: 'No program',
	pinned: 'One program',
	choice: 'Donor chooses'
};

/** said beside the box while `choice` is chosen, the one mode whose name leaves out what a donor meets. */
export const PROGRAM_CHOICE_NOTE =
	'Donors pick from your active programs, or leave it for wherever it’s needed most.';

type ProgramOption = { readonly value: string; readonly label: string };

/** with one possible destination, show its name in the mode list and submit its id directly. */
export function programChoices(
	options: readonly ProgramOption[],
	programs: readonly ProgramOption[],
	retired: ProgramOption | null | undefined,
	saved: string | undefined
) {
	const sole =
		programs.length === 0 ? retired : programs.length === 1 && !retired ? programs[0] : undefined;
	const modes = programs.length
		? options
		: options.filter(({ value }) => value === 'none' || value === saved);
	if (!sole) return { modes, sole };
	const label = retired ? `Archived program: ${sole.label}` : sole.label;
	return {
		modes: modes.map((option) => (option.value === 'pinned' ? { ...option, label } : option)),
		sole
	};
}
