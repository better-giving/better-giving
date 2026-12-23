import { sameOrigin } from '@better-giving/operator/origins';

/** what the deployment's own address is called on screen, in place of the address. */
export const OWN_SITE_LABEL = 'Home page';

/**
 * every site a form is on: the deployment's own address first, then the sites its row lists.
 *
 * the deployment's own address is every form's default site. it is what `publishedOrigin`
 * (../server/auth/env.ts) answers and is stored on no form, so no save or api call can take it off,
 * and the return type always holds at least one site. a row that names it anyway adds no second one.
 *
 * whatever tells a person or a program where a form is reads this. a form's `allowed_origins` read
 * alone says a form is nowhere when it is on the default site.
 */
export function formSites(
	ownSite: string,
	allowedOrigins: readonly string[]
): [string, ...string[]] {
	return [ownSite, ...allowedOrigins.filter((site) => !sameOrigin(site, ownSite))];
}
