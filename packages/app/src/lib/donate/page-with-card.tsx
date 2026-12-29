import type { FormConfig } from '@better-giving/form/v1';
import type { GiftFormReserve } from '../server/pages/reserve';
import { DonateForm } from './donate-form';
import { PageView, type PageViewProps } from './page-view';
import type { FormPrefill } from './prefill';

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
	/** validated query-param prefill handed to the gift form. */
	readonly prefill?: FormPrefill | undefined;
};

export function PageWithCard({
	config,
	reserve,
	prefill,
	...page
}: PageWithCardProps & Pick<PageViewProps, 'donorMessages'>) {
	return (
		<PageView
			{...page}
			donationBox={
				<DonateForm
					config={config}
					reserve={reserve}
					prefill={prefill}
					preview={page.preview === true}
					share={
						page.preview === true
							? undefined
							: { sharing: page.sharing, subject: page.type === 'campaign' ? 'campaign' : 'page' }
					}
				/>
			}
		/>
	);
}
