import { Button } from '@better-giving/operator/components/controls/Button';
import { parseRail } from '@better-giving/operator/rail-preference';
import { href, Link, Outlet, useLocation, useRouteError, useRouteLoaderData } from 'react-router';
import { operatorLinks } from '$lib/admin/operator-links';
import { ErrorState, errorTitle, readAnswer } from '$lib/error-state';
import { CAMPAIGNS_TITLE, GIFTS_TITLE } from '$lib/supporter/area/copy';
import { DashboardFrame } from '$lib/supporter/dashboard/frame';
import { landingPath, readSupporterOrg, signedInSupporter } from '$lib/server/supporters/area';
import { database } from '../context';
import type { SupporterPolicyHandle } from '../document-policy';
import { UnframedError } from '../unframed-error';
import type { Route } from './+types/_supporter';

// the layout a signed-in supporter's own screens sit under: the dashboard's frame
// ($lib/supporter/dashboard/frame.tsx), drawn once, with what it names read here. pathless, as
// ./_app.tsx is.
//
// every screen under it asks for the session itself (`signedInSupporter`), in its loader and its
// action, because it reads by the supporter's id; this loader asks for the frame's own sake. each
// sends a caller with none to the sign-in, and a staff session is not one
// ($lib/server/supporters/session.ts).
//
// the sheet is /admin's and the policy is the widest a screen under here needs, both said once for
// all of them: a move between two of them loads no document, so a screen keeps what the first one
// was served with.

export const links = operatorLinks;

export const handle: SupporterPolicyHandle = { documentPolicy: 'photo-and-challenge' };

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { supporterId, name, email, photoId } = await signedInSupporter(db, request);
	const [org, homeHref] = await Promise.all([readSupporterOrg(db), landingPath(db, supporterId)]);
	return {
		org: { name: org.name, logo: org.logo, brandColour: org.brandColour },
		person: { name, email, photoId },
		homeHref,
		// as ./_app.tsx reads it, so the server draws the sidebar the way it was left.
		railCollapsed: parseRail(request.headers.get('cookie'))
	};
}

/** one supporter's name and email, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export default function DashboardLayout({ loaderData }: Route.ComponentProps) {
	return (
		<DashboardFrame data={loaderData}>
			<Outlet />
		</DashboardFrame>
	);
}

/**
 * a screen beneath that failed, in the frame so the menu stays, in the words a donor page fails in.
 * with no reading of this layout's own there is no frame, and it is the root's unframed page, for
 * ./_app.tsx's reason.
 */
export function ErrorBoundary() {
	const { status, message } = readAnswer(useRouteError());
	const data = useRouteLoaderData<Route.ComponentProps['loaderData']>('routes/_supporter');
	const arrival = useLocation().key;
	if (data === undefined) return <UnframedError />;
	return (
		<DashboardFrame data={data}>
			<title>{errorTitle(status, true)}</title>
			<ErrorState
				status={status}
				message={message}
				arrival={arrival}
				donor
				ownList={
					<Button as={Link} to={data.homeHref} variant="primary">
						{data.homeHref === href('/fundraise/pages') ? CAMPAIGNS_TITLE : GIFTS_TITLE}
					</Button>
				}
			/>
		</DashboardFrame>
	);
}
