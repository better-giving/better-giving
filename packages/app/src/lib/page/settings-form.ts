import type { FormGiving } from '../forms/giving-choice-input';
import type { ProgramMode } from '../forms/program-modes';

// a page's donation settings as it holds them now, read by $lib/server/pages/editor.ts for the
// edit screens' seeds ($lib/server/pages/section-seeds.ts), and the names its two switches are
// drawn under ($lib/admin/page-edit/).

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
	/** the page's two switches, under the boxes' names. */
	readonly switches: { readonly open_on_monthly: boolean; readonly dedication_on: boolean };
	/** Open on monthly is saved either way and opens the box on monthly only where this is null. */
	readonly monthlyOff: MonthlyOff | null;
};

/**
 * why the whole site takes no monthly gift now: no connected account collects one, or the site's ways
 * to give leave it out, with Monthly unticked, or no method ticked that repeats and can be taken now.
 */
export type MonthlyOff = 'no_account' | 'not_chosen';

/** each switch's name, as its checkbox row says it. */
export const SWITCH_LABELS = {
	open_on_monthly: 'Open on monthly',
	dedication_on: 'Dedication on by default'
} as const satisfies Record<keyof SettingsSeed['switches'], string>;
