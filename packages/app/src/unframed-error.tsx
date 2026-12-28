import { Button } from '@better-giving/operator/components/controls/Button';
import { href, Link, useLocation, useMatches, useRouteError } from 'react-router';
import { ErrorState, errorTitle, readAnswer } from '$lib/error-state';
// the operator stylesheet is linked from inside this tree, and only here: ./root.tsx's header and
// $lib/admin/operator-links.ts argue why the document itself carries none.
import operatorSheet from './app.css?url';

/**
 * the ids react router gives the donor pages: ./routes/_index.tsx, ./routes/$slug.tsx, a
 * supporter's fundraiser, ./routes/f.$slug.tsx, a program's page, ./routes/programs.$id.tsx, and
 * the page a donor opens from their receipt, ./routes/gift.$token.tsx.
 * the routes' `donor` handle is not the test, since the staff previews carry it too.
 */
const DONOR_PAGE_ROUTE_IDS: ReadonlySet<string> = new Set([
	'routes/_index',
	'routes/$slug',
	'routes/f.$slug',
	'routes/programs.$id',
	'routes/gift.$token'
]);

/**
 * the prefix of every supporter screen's id, ./routes/fundraise.*.tsx, drawn as a donor page is:
 * a supporter holds no staff session either.
 */
const SUPPORTER_ROUTE_ID_PREFIX = 'routes/fundraise.';

/** the prefix of the ids of a supporter's page's screens, ./routes/fundraise.pages.$id.*.tsx. */
const OWN_PAGE_ROUTE_ID_PREFIX = 'routes/fundraise.pages.$id';

function isDonorPage(routeId: string): boolean {
	return DONOR_PAGE_ROUTE_IDS.has(routeId) || routeId.startsWith(SUPPORTER_ROUTE_ID_PREFIX);
}

/**
 * the error page of everything the operator shell does not frame: the donor pages, the screens
 * outside the login, and a failure of the protected layout's own reading — drawn by ./root.tsx's
 * `ErrorBoundary`, and by ./routes/_app.tsx's where the layout has no reading to frame it with. a
 * screen under the layout fails inside the shell, in the same words, both drawn by `ErrorState`
 * ($lib/error-state.tsx).
 *
 * it reads the error and the matches off the router and nothing else, so it renders under any
 * boundary and has nothing left to fail under it.
 *
 * it is also the one thing in this app under no surface, and therefore the one place a stylesheet
 * is linked from inside a tree rather than from a route's `links`: react 19 hoists a
 * `<link rel="stylesheet" precedence>` into the head, which is how a boundary that can replace any
 * screen — a donor page included — still arrives dressed.
 */
export function UnframedError() {
	// the failures able to reach here are written where the failure is known and mark their
	// commands and variable names with backticks — the message for a pin that names no address
	// names `BETTER_AUTH_URL` and how to set it ($lib/server/auth/pin.ts). a 4xx is the app
	// answering, not failing: the form layer refuses a hand-built body with a 400
	// ($lib/server/conform.ts), and its sentence is drawn as page copy on every page this boundary
	// replaces, a donor page included.
	const { status, message } = readAnswer(useRouteError());
	const { key: arrival, pathname } = useLocation();

	// react hoists this into the head. `precedence` is what makes it a hoisted stylesheet rather
	// than a tag rendered where it stands, and its value only orders it against other hoisted
	// sheets — there are none here.
	const sheet = <link rel="stylesheet" precedence="operator" href={operatorSheet} />;

	// the tab names the state drawn, and react hoists the tag into the head as it does the sheet. an
	// operator's reads no organization off the layout's match, because the layout's own read may be
	// what failed and this page depends on no data. `<Meta />` draws no title over it: it reads no
	// route beneath a boundary, and neither ./root.tsx nor ./routes/_app.tsx exports `meta`.
	//
	// which page this is comes off the matched route's id and never its data, for the same reason.
	const matches = useMatches();
	// a public address no route answers is a donor's mistyped link: the staff's all start at /admin.
	const unanswered =
		matches.every((match) => match.id === 'root') && !pathname.startsWith('/admin');
	const onDonorPage = unanswered || matches.some((match) => isDonorPage(match.id));
	const title = errorTitle(status, onDonorPage);
	// a page that is not this supporter's is said in the loader's sentence, with the way to those
	// that are. the press loads the document, so this page's sheet does not follow onto a
	// donor-dressed one.
	const ownList = matches.some((match) => match.id.startsWith(OWN_PAGE_ROUTE_ID_PREFIX)) ? (
		<Button as={Link} to={href('/fundraise/pages')} reloadDocument variant="primary">
			My campaigns
		</Button>
	) : undefined;

	return (
		<main>
			{sheet}
			<title>{title}</title>
			<ErrorState
				status={status}
				message={message}
				arrival={arrival}
				donor={onDonorPage}
				ownList={ownList}
			/>
		</main>
	);
}
