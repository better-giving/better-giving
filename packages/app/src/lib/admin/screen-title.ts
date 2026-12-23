/** the layout's route id; its loader is where `orgName` lives (../../routes/_app.tsx). */
const LAYOUT_ID = 'routes/_app';

/** a staff screen's tab: the screen's name, then the organization's where one is saved. */
export function titleFor(screen: string, orgName: string | null): string {
	return orgName ? `${screen} - ${orgName}` : screen;
}

/**
 * what a browser tab says a staff screen is, `matches` being what the route's `meta` is handed. a
 * screen drawn while the layout's own reading failed has no organization to name, and is its name
 * alone.
 */
export function screenTitle(
	screen: string,
	matches: readonly ({ readonly id: string; readonly loaderData?: unknown } | undefined)[]
): string {
	const layout = matches.find((match) => match?.id === LAYOUT_ID)?.loaderData;
	const orgName =
		typeof layout === 'object' && layout !== null && 'orgName' in layout ? layout.orgName : null;
	return titleFor(screen, typeof orgName === 'string' ? orgName : null);
}
