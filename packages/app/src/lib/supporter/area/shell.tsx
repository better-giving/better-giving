import type { ReactNode } from 'react';
import { PageRoot } from '$lib/donate/page-root';
import type { PageLogo } from '$lib/donate/page-view';
import { SiteFooter, type SiteFooterInfo } from '$lib/donate/site-footer';
import { MAIN_ID, SiteNav } from '$lib/donate/site-nav';

// the frame of a supporter's screens before they are signed in: the donor page's root in the
// organisation's brand colour, the site nav, its Donate leading to `/` ($lib/donate/site-nav.tsx),
// the screen under it at the page's width, and the compact site footer ($lib/donate/site-footer.tsx)
// closing it, as on every donor page. signed in, theirs is the dashboard's (../dashboard/frame.tsx).

/** the organisation as every supporter screen names it. */
export type SupporterOrg = {
	readonly name: string;
	readonly logo: PageLogo | null;
	/** lowercase `#rrggbb`, or null for the registry's default accent. */
	readonly brandColour: string | null;
	/** what the site footer states: the legal details and the ways to reach the organisation. */
	readonly footer: SiteFooterInfo;
};

export type SupporterShellProps = {
	readonly org: SupporterOrg;
	readonly children: ReactNode;
};

export function SupporterShell({ org, children }: SupporterShellProps) {
	return (
		<PageRoot
			brandColour={org.brandColour}
			layout="plain"
			header={<SiteNav name={org.name} logo={org.logo} current={false} account={null} />}
			footer={<SiteFooter info={org.footer} />}
		>
			<main className="page-in sa-main" id={MAIN_ID} tabIndex={-1}>
				{children}
			</main>
		</PageRoot>
	);
}
