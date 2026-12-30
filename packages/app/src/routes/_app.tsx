import { waitingCount } from '$lib/server/supporters/review';
import { Shell } from '@better-giving/operator/components/shell/Shell';
import { ToastProvider } from '@better-giving/operator/components/status/Toasts';
import { parseRail } from '@better-giving/operator/rail-preference';
import type { ReactNode } from 'react';
import {
	Outlet,
	useLocation,
	useNavigation,
	useRouteError,
	useRouteLoaderData,
	useSubmit
} from 'react-router';
import { currentDestination, destinationGroupsFor } from '$lib/admin/destinations';
import { operatorLinks } from '$lib/admin/operator-links';
import { RouterLink } from '$lib/admin/router-link';
import { titleFor } from '$lib/admin/screen-title';
import { viewerZoneFrom } from '$lib/admin/viewer-time';
import { ViewerZoneProvider } from '$lib/admin/viewer-time.react';
import { APP_NAME } from '$lib/app-name';
import { ErrorState, errorTitle, readAnswer } from '$lib/error-state';
import { imageSrc } from '$lib/page/image-src';
import { STAFF_USER_ID } from '$lib/server/auth';
import { staffGate } from '$lib/server/auth/gate';
import { hasPasswordCredential } from '$lib/server/auth/google';
import { readSetupState } from '$lib/server/config/setup-state';
import { database, platform, staff } from '../context';
import { UnframedError } from '../unframed-error';
import type { Route } from './+types/_app';

// the layout every screen behind the login sits under, and where the session gate is mounted for
// all of them. the routes behind the login outside it are the previews (./preview.$pageId.tsx and
// ./admin.supporter-pages.$id.preview.tsx), a donation form's page (./admin.forms.$id.tsx) and the
// connector's Allow screen (./admin.connector.allow.tsx), which mount the session gate themselves
// because this frame would be drawn around them.
//
// pathless: the `_` prefix keeps the segment out of the URL, so /admin is /admin and this file is
// what decides that reaching it needs a session. **being under this route is what makes a route
// gated** — there is no group id and no naming convention standing in for it — and
// ../routes.spec.ts holds every route in the app to that: under this layout, one of those, or on the
// public allow-list with the reason typed beside it.
//
// the gate is here rather than on ../root.tsx because middleware on the root runs for every route,
// the payment processor's callback included, and its body must be read exactly once by the handler
// that owns it (CLAUDE.md). see $lib/server/auth/gate.ts for what the gate resolves and where the
// signing key read now falls.
//
// it is also the frame: the operator shell (`Shell` in @better-giving/operator) is drawn once here
// rather than by each screen, so a screen under this route draws its own heading and content and
// nothing else. a screen that fails is drawn inside the same frame by `ErrorBoundary` below, so the
// rail stays.

export const middleware: Route.MiddlewareFunction[] = [staffGate];

/** the way out, a route of its own (./_app.admin.sign-out.ts). */
const SIGN_OUT_PATH = '/admin/sign-out';

// the sheet every screen beneath this layout wears, linked once here rather than by each of them.
export const links = operatorLinks;

// the loader is the gate's before it is the frame's. react router runs server middleware on a
// client-side navigation only when the navigation asks the server for something, so a screen under
// here with no loader of its own would be entered without the gate having run for it. one loader
// on this route makes every navigation into the protected surface a request the gate sees.
export async function loader({ request, context }: Route.LoaderArgs) {
	const db = context.get(database);
	const user = context.get(staff);
	const deployer = user.id === STAFF_USER_ID;
	const [state, ownPassword, waiting] = await Promise.all([
		readSetupState(db, context.get(platform).env),
		!deployer && hasPasswordCredential(db, user.id),
		waitingCount(db, new Date())
	]);

	// the shell's head draws the organization's logo and name: `null` where there is no row or the
	// read did not land, and the shell then says what the software is instead.
	const profile = state?.profile ?? null;
	const logo = profile?.logoImageId ?? null;

	// an explicit projection, because everything returned here is serialized into the page: a
	// column a later better-auth or a wider org profile adds is not published by accident. the
	// session's user crosses as the two words the account block draws and nothing else of it.
	//
	// `deployer` is the predicate the pages behind the rail's deployer rows read, read again here
	// so a member is drawn no row leading to their not-found ($lib/admin/destinations.ts).
	//
	// `viewerZone` is the zone the `admin_zone` cookie names, so an instant on any screen beneath
	// renders on the server in the viewer's own day ($lib/admin/viewer-time.react.tsx). the cookie is
	// `Path=/`, so it rides on document and data requests alike, `/admin.data` included. before the
	// browser has written one, and for a value that is no zone, this is null, and `useViewerZone` falls
	// back to the browser's own zone, or to UTC where this runtime cannot write in that one
	// (`LocalTime`).
	//
	// `railCollapsed` is the rail as the shell's own cookie left it (@better-giving/operator's
	// rail-preference.ts), so the server draws it that way and the first client render matches.
	return {
		waiting,
		orgName: profile?.legalName ?? null,
		// the logo at the address the app serves every image from (./image.$id.ts).
		orgLogo: logo === null ? null : imageSrc(logo),
		staff: { name: user.name, email: user.email },
		ownPassword,
		deployer,
		viewerZone: viewerZoneFrom(request.headers),
		railCollapsed: parseRail(request.headers.get('cookie'))
	};
}

type LayoutData = Route.ComponentProps['loaderData'];

/** the rail's groups, with the campaigns waiting for a staff decision counted on the Campaigns row. */
function railGroups({ deployer, waiting }: LayoutData) {
	const badge = { count: waiting, label: `${waiting} waiting for approval` };
	return destinationGroupsFor(deployer).map((group) => ({
		...group,
		destinations: group.destinations.map((row) =>
			row.href === '/admin/campaigns' ? { ...row, badge } : row
		)
	}));
}

/** the shell around `children`, drawn from the layout's own reading. */
function Frame({ data, children }: { readonly data: LayoutData; readonly children: ReactNode }) {
	// the destination is decided from the address rather than from a route id, because what marks
	// a row is which section the reader is in and a section is several routes deep
	// ($lib/admin/destinations.ts).
	const { pathname } = useLocation();
	const navigation = useNavigation();
	const submit = useSubmit();

	return (
		<Shell
			initialCollapsed={data.railCollapsed}
			// before anyone has saved the organization's profile there is no name to show, so it says
			// what the software is rather than printing an empty head.
			orgName={data.orgName ?? APP_NAME}
			orgLogo={data.orgLogo ?? undefined}
			groups={railGroups(data)}
			current={currentDestination(pathname)}
			staff={data.staff}
			passwordHref={data.ownPassword ? '/admin/members/password' : undefined}
			// a form post and not a call: writes are actions in this app (AGENTS.md → Boundaries). the
			// action is a route of its own (./_app.admin.sign-out.ts) because the way out is on every
			// screen and only one of them would have it.
			onSignOut={() => submit(null, { method: 'post', action: SIGN_OUT_PATH })}
			// the line runs over a move to another page. the pathname and never the whole address: a
			// search parameter changes what is over the page it is on, and a press on the page reports
			// at its own control.
			navigating={navigation.location !== undefined && navigation.location.pathname !== pathname}
			link={RouterLink}
		>
			{/* above the screens, so a toast outlives the move that follows the press it reports. */}
			<ToastProvider>
				<ViewerZoneProvider serverZone={data.viewerZone}>{children}</ViewerZoneProvider>
			</ToastProvider>
		</Shell>
	);
}

export default function ProtectedLayout({ loaderData }: Route.ComponentProps) {
	return (
		<Frame data={loaderData}>
			<Outlet />
		</Frame>
	);
}

/**
 * a screen beneath that failed, drawn inside the frame so the rail stays: a 404 for a record that
 * is not there or a page a member may not open, and the 500 for a read that did not land.
 *
 * where the layout has no reading — its own loader failed, or the gate threw before it ran, which
 * react router hands to this boundary (react-router/docs/how-to/middleware.md, "next() and Error
 * Handling") — there is no frame to draw, and it is the root's unframed page instead. never a
 * rethrow: react's server render has no boundary to catch one, so the document request fails its
 * render and leaves the page to react router's retry.
 */
export function ErrorBoundary() {
	const { status, message } = readAnswer(useRouteError());
	const data = useRouteLoaderData<LayoutData>('routes/_app');
	const arrival = useLocation().key;
	if (data === undefined) return <UnframedError />;

	return (
		<Frame data={data}>
			<title>{titleFor(errorTitle(status, false), data.orgName)}</title>
			<ErrorState status={status} message={message} arrival={arrival} />
		</Frame>
	);
}
