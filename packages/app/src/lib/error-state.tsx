import { Button } from '@better-giving/operator/components/controls/Button';
import { PageState } from '@better-giving/operator/components/shell/PageState';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { type ReactNode, useEffect, useRef } from 'react';
import { isRouteErrorResponse, Link, useRevalidator } from 'react-router';
import { LOGS_SAY_WHY } from '$lib/deployment-logs';

// what a failed answer draws in place of its page, inside the operator shell
// (../routes/_app.tsx) or on its own (../root.tsx): page-state-css's 404 and 500, and for any other
// refusal the same error layout under the status the answer carried, since `PageState` states
// no code but 404 and 500.
//
// a boundary draws this only where a navigation landed on the failure, so drawn is landed: the
// title takes focus as it is drawn, and again on each arrival the boundary stays mounted for, or
// focus would stay on the link that was pressed and a screen reader would say nothing changed.

interface ErrorWords {
	readonly title: string;
	/** the body where the answer carried no sentence of its own. */
	readonly body: string;
}

const REFUSED: ErrorWords = {
	title: 'This request was refused',
	body: 'Nothing more is known about why. Go back and try again.'
};

const isRefusal = (status: number) => status >= 400 && status < 500;

function wordsFor(status: number, donor: boolean): ErrorWords {
	if (donor) {
		if (status === 404)
			return {
				title: 'No such page',
				body: 'It may have been deleted, or the address may be wrong.'
			};
		if (isRefusal(status)) return REFUSED;
		return {
			title: 'This page couldn’t load',
			body: 'Please try again in a moment.'
		};
	}
	if (status === 404)
		return { title: 'Page not found', body: 'We couldn’t find what you’re looking for.' };
	if (status === 403)
		return {
			title: 'Access denied',
			body: 'You don’t have permission to access this resource.'
		};
	if (isRefusal(status)) return REFUSED;
	return {
		title: 'Something went wrong',
		body: `Please try again. ${LOGS_SAY_WHY}`
	};
}

/** what a boundary's `error` answered: its status, and its own sentence, empty where it had none. */
export function readAnswer(error: unknown): { status: number; message: string } {
	if (!isRouteErrorResponse(error)) return { status: 500, message: '' };
	// react router's own refusals, an unknown address among them, carry an `Error` as text, which
	// names a route or a method and is written for whoever wrote the app.
	const own = typeof error.data === 'string' && !error.data.startsWith('Error: ');
	return { status: error.status, message: own ? error.data : '' };
}

/** the tab's words for `status`, which are the state's title. */
export function errorTitle(status: number, donor: boolean): string {
	return wordsFor(status, donor).title;
}

/**
 * the state for `status`. `message` is the answer's own sentence where it carried one, read as
 * marked text and drawn as the body; `donor` swaps the operator's words for a donor's, who is told
 * a refusal's sentence and never why a page is missing or failed; `ownList` is the way on from a
 * missing page for a signed-in supporter, who is told the answer's sentence over it; `arrival` is
 * the landed location's `key`, and the title takes focus whenever it changes.
 *
 * the way on is the dashboard after a refusal or a missing page, and a retry after a failure. a
 * donor gets neither, since `/admin` is a sign-in screen they cannot pass.
 */
export function ErrorState({
	status,
	message,
	arrival,
	donor = false,
	ownList
}: {
	readonly status: number;
	readonly message: string;
	readonly arrival: string;
	readonly donor?: boolean;
	readonly ownList?: ReactNode;
}) {
	const { title, body } = wordsFor(status, donor);
	// `Link` and never a bare anchor, which would reload the whole client to reach a page the
	// router already has ($lib/admin/button-navigates.dom.spec.tsx).
	const back = donor ? undefined : (
		<Button as={Link} to="/admin" variant="primary">
			Go back
		</Button>
	);
	const said = <MarkedText text={message || body} />;

	if (status === 404)
		return (
			<PageState
				variant="not-found"
				title={title}
				body={donor && ownList === undefined ? body : said}
				action={ownList ?? back}
				focusTitle={arrival}
			/>
		);
	if (isRefusal(status))
		return <Refused status={status} title={title} body={said} action={back} arrival={arrival} />;
	if (donor) return <PageState variant="error" title={title} body={body} focusTitle={arrival} />;
	return <Failed title={title} body={said} arrival={arrival} />;
}

/** the 500 with its retry, which reads the page again where it stands. */
function Failed({
	title,
	body,
	arrival
}: {
	readonly title: string;
	readonly body: ReactNode;
	readonly arrival: string;
}) {
	const revalidator = useRevalidator();
	const busy = revalidator.state !== 'idle';
	return (
		<PageState
			variant="error"
			title={title}
			body={body}
			busy={busy}
			focusTitle={arrival}
			action={
				<Button
					type="button"
					variant="primary"
					aria-busy={busy}
					onClick={() => {
						if (!busy) void revalidator.revalidate();
					}}
				>
					{busy ? 'Trying again…' : 'Try again'}
				</Button>
			}
		/>
	);
}

/**
 * page-state-css's error layout under the answer's own status: `PageState`'s error variant is the
 * 500 alone. its title takes focus as `PageState`'s does, on each arrival.
 */
function Refused({
	status,
	title,
	body,
	action,
	arrival
}: {
	readonly status: number;
	readonly title: string;
	readonly body: ReactNode;
	readonly action: ReactNode;
	readonly arrival: string;
}) {
	const heading = useRef<HTMLHeadingElement>(null);
	// keyed on the arrival, so a second refusal in the same boundary moves focus again.
	useEffect(() => {
		heading.current?.focus();
	}, [arrival]);
	return (
		<div className="ds-page-state ds-page-state-error adm-pagestate">
			<p className="ds-page-state-code">{status}</p>
			<div className="ds-page-state-message" role="alert">
				<h1 ref={heading} className="ds-page-state-title adm-pagestate__title" tabIndex={-1}>
					{title}
				</h1>
				<p className="ds-page-state-body">{body}</p>
			</div>
			{action === undefined ? null : <div className="ds-page-state-actions">{action}</div>}
		</div>
	);
}
