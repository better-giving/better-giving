import { href, redirectDocument } from 'react-router';
import { defineForm } from '$lib/forms/definition';
import { ChallengeBox } from '$lib/supporter/area/challenge-box';
import { CREATE_CAMPAIGN } from '$lib/supporter/area/copy';
import { INTENTS, START_FORM } from '$lib/supporter/area/forms';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { StartFundraiser } from '$lib/supporter/area/start-form';
import { usePosting } from '$lib/supporter/area/use-posting';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { parseForm, unread } from '$lib/server/conform';
import { supporterFundraisersEnabled } from '$lib/server/org/queries';
import { startHeld } from '$lib/server/supporters/review-views';
import { readSupporterOrg } from '$lib/server/supporters/area';
import { readSupporterSession } from '$lib/server/supporters/session';
import { answerStart, challengeConfig } from '$lib/server/supporters/start-post';
import { database, platform } from '../context';
import type { SupporterPolicyHandle } from '../document-policy';
import type { Route } from './+types/fundraise._index';

// Create campaign: the form a member of the public makes a page with, or, while supporter
// campaigns are off or 25 requests are waiting, the card saying so. a start posts `intent=start` here
// ($lib/server/supporters/start-post.ts). someone already signed in as a supporter starts theirs in
// the dashboard (./_supporter.fundraise.pages.new.tsx).

/** the screen's form as the action parses it: the one `StartFundraiser` mounts. */
const START = defineForm({ id: START_FORM.id, schema: START_FORM.schema });

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	if ((await readSupporterSession(db, request, new Date())) !== null) {
		throw redirectDocument(href('/fundraise/pages/new'), 303);
	}
	const [org, held, enabled] = await Promise.all([
		readSupporterOrg(db),
		startHeld(db, new Date()),
		supporterFundraisersEnabled(db)
	]);
	const open = held === null;
	return {
		org,
		open,
		held,
		off: !enabled,
		challenge: open ? challengeConfig(context.get(platform).env) : null
	};
}

/** where it leads turns on who is signed in: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export async function action({ context, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const { env, deferred } = context.get(platform);
	return answerStart(
		request,
		{ db: context.get(database), env, defer: (work) => deferred.waitUntil(work) },
		{
			at: href('/fundraise'),
			read: (body) => parseForm(body, START),
			unread: (sentence) => unread(START, sentence)
		}
	);
}

export const handle: SupporterPolicyHandle = { documentPolicy: 'photo-and-challenge' };

export function meta(): Route.MetaDescriptors {
	return [{ title: CREATE_CAMPAIGN }];
}

export function links(): Route.LinkDescriptors {
	return supporterAreaLinks();
}

export default function StartRoute({ loaderData, actionData }: Route.ComponentProps) {
	const { org, open, challenge } = loaderData;
	return (
		<StartFundraiser
			org={org}
			open={open}
			held={loaderData.held}
			off={loaderData.off}
			donateHref={href('/')}
			signInHref={href('/fundraise/sign-in')}
			lastResult={actionData?.form.result}
			refused={actionData?.refused}
			sending={usePosting(INTENTS.start)}
			challenge={
				challenge === null ? undefined : <ChallengeBox config={challenge} answer={actionData} />
			}
		/>
	);
}
