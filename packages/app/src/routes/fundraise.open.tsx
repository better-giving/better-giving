import { data, href, redirect, redirectDocument } from 'react-router';
import { INTENTS } from '$lib/supporter/area/forms';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { OpenLink, PublishClosed } from '$lib/supporter/area/open-link';
import { usePosting } from '$lib/supporter/area/use-posting';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { redirectWithFlash, SUPPORTER_PUBLISHED_FLASH } from '$lib/server/flash';
import { supporterFundraisersEnabled } from '$lib/server/org/queries';
import { landingPath, readSupporterOrg, toExpiredLink } from '$lib/server/supporters/area';
import { readOpeningLink, signInWithLink } from '$lib/server/supporters/links';
import { pendingPageDeletedAt } from '$lib/server/supporters/sweep';
import { database } from '../context';
import type { Route } from './+types/fundraise.open';

// a mailed link opened: `/fundraise/open?token=`. a GET only draws a press naming what the link
// does, and for a confirm link the page it publishes, read without spending it (`readOpeningLink`
// in $lib/server/supporters/links.ts): mail scanners fetch the links in a message, and a fetch
// must neither publish a page nor sign anybody in. the press posts the token here, and the action
// spends it (`signInWithLink`): it signs the supporter in, and a confirm link takes its page live.
// a confirm link goes on to that page's edit screen, saying once that it is live where this
// opening published it, and a sign-in link to their landing screen (My campaigns if they have one,
// otherwise My gifts). a confirm link whose page is
// no longer pending publishes nothing, so its press is named as a sign-in's. a link used, expired
// or unknown goes to the sign-in screen's expired state, from the GET and from the post alike.
//
// while the organisation has switched supporter campaigns off, a confirm link whose page is still
// pending draws, in place of the press, a card saying how long the page is kept, and its post
// spends nothing and comes back to it: the page stays pending, for the same link or its edit
// screen to publish once they are on again. a sign-in link, and a confirm link whose page has left
// pending, opens as ever.
//
// `no-store` on every answer: the screen carries the token, and the post's redirect sets the
// session, which a kept copy would replay.

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const token = new URL(request.url).searchParams.get('token') ?? '';
	const link = token === '' ? null : await readOpeningLink(db, token, new Date());
	if (link === null) throw unstored(await toExpiredLink(request));
	const org = await readSupporterOrg(db);
	const { page } = link;
	const opening =
		page !== null && !(await supporterFundraisersEnabled(db))
			? ({
					org,
					closed: true,
					deletedAt: pendingPageDeletedAt(page.startedAt).toISOString()
				} as const)
			: ({
					org,
					closed: false,
					purpose: page === null ? 'sign_in' : link.purpose,
					page: page && { title: page.title, photoId: page.photoId },
					token
				} as const);
	return data(opening, { headers: { 'cache-control': 'no-store' } });
}

/** `no-store`, carried onto the document. */
export function headers({ loaderHeaders }: Route.HeadersArgs) {
	return loaderHeaders;
}

export async function action({ context, request }: Route.ActionArgs): Promise<Response> {
	refuseWriteFromAnotherOrigin(request);
	const posted = (await request.formData()).get('token');
	const token = typeof posted === 'string' ? posted : '';
	const db = context.get(database);
	const opened =
		token === ''
			? ({ ok: false, reason: 'expired' } as const)
			: await signInWithLink(db, request, token, new Date());
	if (!opened.ok) {
		return unstored(
			opened.reason === 'closed'
				? redirect(`${href('/fundraise/open')}?${new URLSearchParams({ token })}`, 303)
				: await toExpiredLink(request)
		);
	}
	const answer =
		opened.purpose !== 'confirm' || opened.page === null
			? redirectDocument(await landingPath(db, opened.supporterId), 303)
			: opened.published
				? await redirectWithFlash(
						request,
						SUPPORTER_PUBLISHED_FLASH,
						href('/fundraise/pages/:id', { id: opened.page.id }),
						'published',
						redirectDocument
					)
				: redirectDocument(href('/fundraise/pages/:id', { id: opened.page.id }), 303);
	answer.headers.append('Set-Cookie', opened.setCookie);
	return unstored(answer);
}

function unstored(answer: Response): Response {
	answer.headers.set('cache-control', 'no-store');
	return answer;
}

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
	return [
		{
			title:
				loaderData.closed || loaderData.purpose === 'confirm' ? 'Publish your campaign' : 'Sign in'
		}
	];
}

export function links(): Route.LinkDescriptors {
	return supporterAreaLinks();
}

export default function OpenRoute({ loaderData }: Route.ComponentProps) {
	const opening = usePosting(INTENTS.open);
	if (loaderData.closed) {
		return (
			<PublishClosed
				org={loaderData.org}
				deletedAt={loaderData.deletedAt}
				signInHref={href('/fundraise/sign-in')}
				donateHref={href('/')}
			/>
		);
	}
	return (
		<OpenLink
			org={loaderData.org}
			purpose={loaderData.purpose}
			page={loaderData.page}
			token={loaderData.token}
			opening={opening}
		/>
	);
}
