import { uuidv7 } from 'uuidv7';
import { href, redirect, redirectDocument } from 'react-router';
import type { FormRejection } from '../../forms/definition';
import { START_REFUSED } from '../../supporter/area/copy';
import type { ChallengeConfig } from '../../supporter/area/challenge-box';
import { CHALLENGE_FIELD, PHOTO_FILE_FIELD } from '../../supporter/area/forms';
import type { SupporterStart } from '../../supporters/input';
import { challengeKind } from '../api/challenge';
import { isRateLimited, supporterStartRateLimitKey } from '../api/rate-limit';
import { invalid, type ParsedForm } from '../conform';
import type { Db } from '../db/client';
import { redirectWithFlash, SUPPORTER_SENT_FLASH } from '../flash';
import { readPostedBody } from '../images/intake';
import { linkMailer, startChallenge, supporterLinkOrigin } from './area';
import { type StartDeps, startFundraiser, UNMAILABLE_START } from './start';

// the post that starts a campaign, answered the same for a member of the public
// (../../../routes/fundraise._index.tsx) and for a supporter already signed in
// (../../../routes/_supporter.fundraise.pages.new.tsx). the page, its supporter and its confirm link
// are ./start.ts's, and the link goes out after the answer. a start that lands goes on to
// /fundraise/sent, the address it was mailed to carried in a flash (../flash.ts) and never in the
// address bar.
//
// the cropped photo travels with the start as its `PHOTO_FILE_FIELD` part rather than through
// /fundraise/photo, since a member of the public has no session to upload with. a start is charged to
// the network's bucket before the body is read, so a post past the count reads none of its upload and
// one that fails to parse has still spent a start. the body is read once, no further than the photo
// intake's cap (`readPostedBody` in ../images/intake.ts), and the photo is checked and stored by the
// start only once the spam check has passed.

/** an ALTCHA challenge belongs to no form (../api/altcha.ts), so the widget asks at a fixed id. */
const ALTCHA_CHALLENGE_URL = href('/api/v1/forms/:id/challenge', { id: 'fundraise' });

/** what the spam check's widget reads: this deployment's own check, against its own host. */
export function challengeConfig(env: Env): ChallengeConfig {
	return challengeKind(env) === 'turnstile'
		? { turnstileSiteKey: (env.TURNSTILE_SITE_KEY ?? '').trim() }
		: { altchaChallengeUrl: ALTCHA_CHALLENGE_URL };
}

/** the start's form as its route states it: read into a whole start, or refused unread. */
export type StartForm = {
	/** the address the form stands at. */
	readonly at: string;
	readonly read: (body: FormData) => ParsedForm<SupporterStart>;
	readonly unread: (sentence: string) => FormRejection;
};

export async function answerStart(
	request: Request,
	{
		db,
		env,
		defer
	}: {
		readonly db: Db;
		readonly env: Env;
		readonly defer: StartDeps['defer'];
	},
	form: StartForm
) {
	if (await isRateLimited(env.SUPPORTER_START_RATE_LIMITER, supporterStartRateLimitKey(request))) {
		return invalid(429, form.unread(START_REFUSED.too_many), { refused: 'too_many' as const });
	}
	const posted = await readPostedBody(request);
	if (!posted.ok) {
		return invalid(400, form.unread(posted.error), { refused: 'photo_missing' as const });
	}
	const { body } = posted;
	const submission = form.read(body);
	if (!submission.ok) return invalid(400, submission.reject(), { refused: null });

	const started = await startFundraiser(
		{
			db,
			defer,
			sendLink: linkMailer(db, env),
			linkOrigin: supporterLinkOrigin(env),
			checkChallenge: startChallenge(env, request, body.get(CHALLENGE_FIELD)),
			now: new Date()
		},
		submission.value,
		body.get(PHOTO_FILE_FIELD)
	);
	// a public start never reveals whether the address is blocked or already has a draft.
	if (started.ok || started.reason === 'ineligible') {
		return redirectWithFlash(
			request,
			SUPPORTER_SENT_FLASH,
			href('/fundraise/sent'),
			`start ${started.ok ? started.pageId : uuidv7()} ${submission.value.email}`,
			redirectDocument
		);
	}
	switch (started.reason) {
		// switched off since the form was drawn: the screen it is drawn again as says so.
		case 'closed':
			return redirect(form.at, 303);
		case 'unmailable':
			return invalid(500, submission.reject({ formErrors: [UNMAILABLE_START] }), { refused: null });
		case 'challenge_unavailable':
			return invalid(500, submission.reject(), { refused: started.reason });
		case 'end_date_invalid':
			return invalid(400, submission.reject({ fieldErrors: { end_date: [started.error] } }), {
				refused: null
			});
		case 'challenge_failed':
		case 'photo_missing':
			return invalid(400, submission.reject(), { refused: started.reason });
	}
}
