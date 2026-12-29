import type { FormGiving } from '../forms/giving-choice-input';
import type { ProgramMode } from '../forms/program-modes';

// a page's donation settings as it holds them now, read by $lib/server/pages/editor.ts for the
// edit screens' seeds ($lib/server/pages/section-seeds.ts).

type ProgramOption = { readonly value: string; readonly label: string };

/** a page's donation settings as the boxes hold them. */
export type SettingsSeed = {
	/** the boxes as a form's program and giving groups hold them. */
	readonly boxes: {
		readonly program_mode: ProgramMode;
		readonly program_id: string;
		readonly min_minor: string;
		readonly max_minor: string;
		readonly benefit_description: string;
		readonly benefit_value_minor: string;
		readonly suggested_amounts: readonly string[];
	};
	readonly currency: string;
	/** every active program, as the program select lists them. */
	readonly programs: readonly ProgramOption[];
	/** the archived program the page is still pinned to, which the select carries until changed. */
	readonly retired: ProgramOption | null;
	/** the box's own ways to give and what they are chosen from, drawn on a campaign's screen alone. */
	readonly giving: FormGiving;
};
