import { data, href, redirectDocument } from 'react-router';
import { defineForm } from '$lib/forms/definition';
import { SIGN_IN_TITLE } from '$lib/supporter/area/copy';
import { INTENTS, SIGN_IN_FORM } from '$lib/supporter/area/forms';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { SignIn, type SignInState } from '$lib/supporter/area/sign-in';
import { usePosting } from '$lib/supporter/area/use-posting';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { invalid, parseForm } from '$lib/server/conform';
import {
	redirectWithFlash,
	SUPPORTER_SENT_FLASH,
	SUPPORTER_SIGN_IN_FLASH,
	takeFlash
} from '$lib/server/flash';
import { landingPath, linkMailer, readSupporterOrg } from '$lib/server/supporters/area';
import { linkLimiters, requestSignInLink } from '$lib/server/supporters/links';
import { readSupporterSession } from '$lib/server/supporters/session';
import { database, platform } from '../context';
import type { Route } from './+types/fundraise.sign-in';

// Manage your campaigns: a supporter asks for a sign-in link by the address they started with.
// `request-link` answers the same for every address, known or not — on to Check your email — and
// the lookup and the mail run after the answer (`requestSignInLink` in
// $lib/server/supporters/links.ts). over the caller's own limit it is the too-many state, here;
// over the address's it is Check your email too, with nothing mailed, so no answer says how often
// anyone else asked.
//
// a link that no longer opens lands here too (./fundraise.open.tsx), as does a resend over its
// limit (./fundraise.sent.tsx), each with a flash saying which ($lib/server/flash.ts).

/** the screen's form as the action parses it: the one `SignIn` mounts. */
const SIGN_IN = defineForm({ id: SIGN_IN_FORM.id, schema: SIGN_IN_FORM.schema });

/** the state a flash sends this screen in: `expired`, or `too-many <seconds> <address>`. */
function stateOf(marker: string): SignInState {
	if (marker === 'expired') return { kind: 'expired' };
	const [kind, seconds, email] = marker.split(' ');
	const retryAfterSeconds = Number(seconds);
	if (kind === 'too-many' && email && Number.isInteger(retryAfterSeconds)) {
		return { kind: 'too-many', email, retryAfterSeconds };
	}
	return { kind: 'ask' };
}

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const signedIn = await readSupporterSession(db, request, new Date());
	if (signedIn !== null) {
		throw redirectDocument(await landingPath(db, signedIn.supporterId), {
			status: 303,
			headers: { 'cache-control': 'no-store' }
		});
	}
	const [org, landed] = await Promise.all([
		readSupporterOrg(db),
		takeFlash(request, SUPPORTER_SIGN_IN_FLASH)
	]);
	const state: SignInState = landed === null ? { kind: 'ask' } : stateOf(landed.marker);
	const headers: [string, string][] = [['cache-control', 'no-store']];
	if (landed !== null) headers.push(['Set-Cookie', landed.clear]);
	return data({ org, state }, { headers });
}

/** `no-store`, carried onto the document: the too-many state says an address back. */
export function headers({ loaderHeaders }: Route.HeadersArgs) {
	return loaderHeaders;
}

export async function action({ context, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { env, deferred } = context.get(platform);
	const submission = parseForm(await request.formData(), SIGN_IN);
	if (!submission.ok) return invalid(400, submission.reject(), { tooMany: null });
	const { email } = submission.value;
	const asked = await requestSignInLink(
		{
			db,
			limiters: linkLimiters(env),
			defer: (work) => deferred.waitUntil(work),
			sendLink: linkMailer(db, env),
			now: new Date()
		},
		request,
		email
	);
	if (asked !== 'sent') {
		const tooMany = { email, retryAfterSeconds: asked.retryAfterSeconds };
		return invalid(429, submission.reject(), { tooMany });
	}
	return redirectWithFlash(
		request,
		SUPPORTER_SENT_FLASH,
		href('/fundraise/sent'),
		`sign-in ${email}`
	);
}

export function meta(): Route.MetaDescriptors {
	return [{ title: SIGN_IN_TITLE }];
}

export function links(): Route.LinkDescriptors {
	return supporterAreaLinks();
}

export default function SignInRoute({ loaderData, actionData }: Route.ComponentProps) {
	const tooMany = actionData?.tooMany;
	const state: SignInState = tooMany ? { kind: 'too-many', ...tooMany } : loaderData.state;
	return (
		<SignIn
			org={loaderData.org}
			state={state}
			lastResult={actionData?.form.result}
			sending={usePosting(INTENTS.requestLink)}
		/>
	);
}
