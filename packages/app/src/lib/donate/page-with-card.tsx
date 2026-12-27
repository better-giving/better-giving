import type { FormConfig } from '@better-giving/form/v1';
import type { GiftFormReserve } from '../server/pages/reserve';
import type { PageOpening } from '../server/pages/view';
import { DonateForm } from './donate-form';
import { PageView, type PageViewProps } from './page-view';

// a donor page with the gift form in its box, the pair a route mounts. where donors choose a
// program, the form asks for it in its own Program select.

/**
 * what the loader reads for the pair (`PageViewData` in $lib/server/pages/view.ts). `donorMessages`
 * is not among it: it is the route's own wiring, a callback no loader sends, and `PageWithCard`
 * takes it beside these.
 */
export type PageWithCardProps = Omit<PageViewProps, 'donationBox' | 'donorMessages'> & {
	/** the served configuration the form takes the gift against; in the preview, the loader's. */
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
	return (
		<PageView
			{...page}
			donationBox={
				<DonateForm
					config={config}
					reserve={reserve}
					openMonthly={opening?.monthly === true}
					openTribute={opening?.dedication === true}
					preview={page.preview === true}
				/>
			}
		/>
	);
}
