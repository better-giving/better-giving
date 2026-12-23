import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import type { ComponentProps } from 'react';
import { type UIMatch, useLocation, useMatches } from 'react-router';
import { RouterLink } from './router-link';
import { useHydrated } from './use-admin-form';

// the trail of pages above a dashboard screen, which each screen states through its route module's
// `handle` (https://reactrouter.com/how-to/using-handle) and ./crumbs.dom.spec.tsx holds per screen.
// the screen draws it in its own heading, `ScreenHeading` below.
//
// a screen's handle states its whole trail, section first, rather than only its own crumb: no list
// screen is a route ancestor of its detail screen — there is no `_app.admin.forms.tsx` layout — so
// the matched routes alone never reach the section above.

export type Crumb = { href: string; label: string };

/**
 * what a route module exports as `handle`, typed with that route's loader data. `state` is what the
 * link that opened the page carried, for a page two lists open: null on a page opened by its address.
 */
export type CrumbHandle<Data = unknown> = {
	crumbs: (match: UIMatch<Data>, state: unknown) => readonly Crumb[];
};

function carriesCrumbs(handle: unknown): handle is CrumbHandle {
	return typeof handle === 'object' && handle !== null && 'crumbs' in handle;
}

/** the trail the deepest matched route states, or none where no route states one. */
export function useCrumbs(): readonly Crumb[] {
	const { state } = useLocation();
	// a reload keeps the link's state in the browser and never sends it to the server, so the
	// hydrating render reads none, as the server's did.
	const hydrated = useHydrated();
	const match = useMatches().findLast((each) => carriesCrumbs(each.handle));
	return match && carriesCrumbs(match.handle)
		? match.handle.crumbs(match, hydrated ? state : null)
		: [];
}

/**
 * a dashboard screen's heading: `PageHeading` with the trail the screen's route states and the
 * dashboard's router link, so a press on a crumb or an internal action stays in the running app.
 */
export function ScreenHeading(props: Omit<ComponentProps<typeof PageHeading>, 'crumbs' | 'link'>) {
	return <PageHeading {...props} crumbs={useCrumbs()} link={RouterLink} />;
}
