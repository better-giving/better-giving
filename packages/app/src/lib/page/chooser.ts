// whether a donor page draws its own program chooser beside the gift form, in which case the form
// draws no Program select of its own. the Donation page's layouts draw it (../donate/page-view.tsx)
// and a campaign's never do, and the loader reckons the form's reserved height off the same answer
// ($lib/server/pages/reserve.ts), so the two cannot part.
//
// pure and not under `$lib/server/**`: the renderer and the loader read it alike.
import type { ProgramMode } from '../forms/program-modes';
import type { PageType } from './keys';

/** donors choose among two programs or more, which is where a chooser earns its place. */
export function offersProgramChoice(mode: ProgramMode, programs: number): boolean {
	return mode === 'choice' && programs >= 2;
}

/** the page draws the chooser: the Donation page, on a form offering a choice. */
export function pageDrawsChooser(type: PageType, mode: ProgramMode, programs: number): boolean {
	return type === 'donation_page' && offersProgramChoice(mode, programs);
}
