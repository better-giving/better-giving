import { giftFaq } from '@better-giving/form/terms';
import type { FormConfig } from '@better-giving/form/v1';
import { useState } from 'react';
import type { GiftFormReserve } from '../server/pages/reserve';
import type { PageOpening } from '../server/pages/view';
import { DonateForm, type ProgramHeld } from './donate-form';
import { PageView, type PageViewProps } from './page-view';

// a donor page with the gift form in its box, the pair a route mounts.
//
// the program chooser and the form are read off one configuration here, the served config the form
// takes gifts against: the chooser lists that config's own programs under its own mode, so it can
// offer nothing the form would refuse. where the page draws the chooser, its pick goes to the form
// as its `program` attribute and the form draws no select of its own; where it does not, the form
// is handed nothing and asks for itself.
//
// the chooser draws the flow's answer rather than the pick it sent: the form reports the program the
// gift holds and whether it still takes one (`bg-donate:program`), and from the press on Donate the
// chooser is locked, so the page never shows a cause the gift was not asked for with.
//
// the page's "How your gift works" questions are read off the same config: drawn where it names a
// fiscal sponsor, in the words the form's own notice at the press is worded beside (`giftFaq` in
// packages/form/src/terms.ts), and not drawn where it names none.

/**
 * what the loader reads for the pair (`PageViewData` in $lib/server/pages/view.ts). `donorMessages`
 * is not among it: it is the route's own wiring, a callback no loader sends, and `PageWithCard`
 * takes it beside these.
 */
export type PageWithCardProps = Omit<
	PageViewProps,
	| 'donationBox'
	| 'programs'
	| 'programMode'
	| 'onProgramPick'
	| 'chosenProgramId'
	| 'chooserLocked'
	| 'donorMessages'
	| 'giftFaq'
> & {
	/** the served configuration the form takes the gift against; in the preview, the draft's. */
	readonly config: FormConfig;
	/** the height the page holds for the form until it mounts, reckoned by the loader. */
	readonly reserve: GiftFormReserve;
	/** where the form opens: only the flags the page's switches turn on. */
	readonly opening?: PageOpening | undefined;
};

export function PageWithCard({
	config,
	reserve,
	opening,
	...page
}: PageWithCardProps & Pick<PageViewProps, 'donorMessages'>) {
	const [picked, setPicked] = useState<string | null>(null);
	const [held, setHeld] = useState<ProgramHeld>({ programId: null, locked: false });
	const program = config.program;

	return (
		<PageView
			{...page}
			programs={program?.mode === 'choice' ? program.options : []}
			programMode={program?.mode ?? 'none'}
			chosenProgramId={held.programId}
			chooserLocked={held.locked}
			onProgramPick={setPicked}
			giftFaq={giftFaq(config)}
			donationBox={({ hideProgramSelect }) => (
				<DonateForm
					config={config}
					reserve={reserve}
					program={hideProgramSelect ? (picked ?? '') : undefined}
					openMonthly={opening?.monthly === true}
					openTribute={opening?.dedication === true}
					onProgram={setHeld}
					preview={page.preview === true}
				/>
			)}
		/>
	);
}
