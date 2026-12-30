import { data, href, redirect, redirectDocument } from 'react-router';
import { INTENT, INTENTS } from '$lib/supporter/area/forms';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { OpenLink, PublishClosed } from '$lib/supporter/area/open-link';
import { usePosting } from '$lib/supporter/area/use-posting';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { d1BytesPort } from '$lib/server/images/bytes';
import { sendArrival } from '$lib/server/supporters/review-mail';
import { sendHeld } from '$lib/server/supporters/review-views';
import { landingPath, readSupporterOrg, toExpiredLink } from '$lib/server/supporters/area';
import { readOpeningLink, signInWithLink } from '$lib/server/supporters/links';
import { pendingPageDeletedAt } from '$lib/server/supporters/sweep';
import { database, platform } from '../context';
import type { Route } from './+types/fundraise.open';

// a GET may come from a mail scanner. only the explicit confirmation spends the link.
export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const token = new URL(request.url).searchParams.get('token') ?? '';
	const link = token === '' ? null : await readOpeningLink(db, token, new Date());
	if (link === null) throw unstored(await toExpiredLink(request));
	const org = await readSupporterOrg(db);
	const { page } = link;
	const held = page ? await sendHeld(db, new Date(), page.supporterId, 0) : null;
	// keep the private photo on this no-store response. the login token never travels in an image URL.
	const photo = page?.photoId && !held ? await d1BytesPort(db).get(page.photoId) : null;
	const opening =
		page !== null && held
			? ({
					org,
					closed: true,
					held,
					deletedAt: pendingPageDeletedAt(page.startedAt).toISOString()
				} as const)
			: ({
					org,
					closed: false,
					purpose: page === null ? 'sign_in' : link.purpose,
					page: page && {
						title: page.title,
						photo: photo
							? 'data:' +
								photo.contentType +
								';base64,' +
								Buffer.from(photo.bytes).toString('base64')
							: null
					},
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
	const body = await request.formData();
	if (body.get(INTENT) !== INTENTS.open) return unstored(new Response(null, { status: 400 }));
	const posted = body.get('token');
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
	if (opened.review?.notification) {
		const { env, deferred } = context.get(platform);
		deferred.waitUntil(sendArrival(db, env, opened.review));
	}
	const answer = redirectDocument(
		opened.purpose === 'confirm' && opened.page
			? href('/fundraise/pages/:id', { id: opened.page.id })
			: await landingPath(db, opened.supporterId),
		303
	);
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
			title: loaderData.closed
				? 'You can’t send your campaign right now'
				: loaderData.purpose === 'confirm'
					? 'Confirm your email'
					: 'Sign in'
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
				held={loaderData.held}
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
