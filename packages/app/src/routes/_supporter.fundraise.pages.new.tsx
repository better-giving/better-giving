import { href, redirect } from 'react-router';
import { defineForm } from '$lib/forms/definition';
import { ChallengeBox } from '$lib/supporter/area/challenge-box';
import { CREATE_CAMPAIGN } from '$lib/supporter/area/copy';
import { INTENTS, NEXT_START_FORM } from '$lib/supporter/area/forms';
import { usePosting } from '$lib/supporter/area/use-posting';
import { NextCampaign } from '$lib/supporter/dashboard/next-campaign';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { parseForm, unread } from '$lib/server/conform';
import { startHeld } from '$lib/server/supporters/review-views';
import { DASHBOARD_PATH, readSupporterOrg, signedInSupporter } from '$lib/server/supporters/area';
import { answerStart, challengeConfig } from '$lib/server/supporters/start-post';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.pages.new';

// Create campaign for a supporter already signed in. it is the public start's post
// ($lib/server/supporters/start-post.ts) with the name and the email off the session, never the
// body. while `startHeld` ($lib/server/supporters/review-views.ts) gives a reason, it leads to My
// campaigns, which says it.

/** the screen's form as the action parses it: the one `NextCampaign` mounts. */
const START = defineForm({ id: NEXT_START_FORM.id, schema: NEXT_START_FORM.schema });

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const user = await signedInSupporter(db, request);
	if (await startHeld(db, new Date(), user.supporterId)) throw redirect(DASHBOARD_PATH, 303);
	const { name: orgName } = await readSupporterOrg(db);
	return { orgName, challenge: challengeConfig(context.get(platform).env) };
}

/** where it leads turns on who is signed in: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export async function action({ context, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { env, deferred } = context.get(platform);
	const { name, email } = await signedInSupporter(db, request);
	return answerStart(
		request,
		{ db, env, defer: (work) => deferred.waitUntil(work) },
		{
			at: href('/fundraise/pages/new'),
			read: (body) => {
				const submission = parseForm(body, START);
				return submission.ok
					? { ...submission, value: { ...submission.value, name, email } }
					: submission;
			},
			unread: (sentence) => unread(START, sentence)
		}
	);
}

export function meta(): Route.MetaDescriptors {
	return [{ title: CREATE_CAMPAIGN }];
}

export default function NextCampaignRoute({ loaderData, actionData }: Route.ComponentProps) {
	return (
		<NextCampaign
			orgName={loaderData.orgName}
			listHref={href('/fundraise/pages')}
			here={href('/fundraise/pages/new')}
			lastResult={actionData?.form.result}
			refused={actionData?.refused}
			sending={usePosting(INTENTS.start)}
			challenge={<ChallengeBox config={loaderData.challenge} answer={actionData} />}
		/>
	);
}
