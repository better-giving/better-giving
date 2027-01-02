import reviewStyles from '$lib/admin/supporter-pages/review.css?url';
import { useEffect, useRef, useState } from 'react';
import {
	data,
	href,
	redirect,
	redirectDocument,
	type ShouldRevalidateFunctionArgs
} from 'react-router';
import { SCREEN_HEADING } from '$lib/admin/page-edit/confirms';
import { defineForm } from '$lib/forms/definition';
import { EDIT_CAMPAIGN_TITLE, PHOTO_NOT_STORED } from '$lib/supporter/area/copy';
import { EDIT_FORM, INTENT, INTENTS } from '$lib/supporter/area/forms';
import { usePosting } from '$lib/supporter/area/use-posting';
import { EditCampaign } from '$lib/supporter/dashboard/edit-campaign';
import { fieldsOf, latestReviews, sendHeld } from '$lib/server/supporters/review-views';
import { submitReview, withdrawReview } from '$lib/server/supporters/review';
import { sendArrival } from '$lib/server/supporters/review-mail';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { invalid, parseForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { supporterFundraisersEnabled } from '$lib/server/org/queries';
import {
	editablePage,
	NOT_YOUR_PAGE,
	ownPage,
	readSupporterOrg,
	supporterShareUrl,
	visitorsCanOpen
} from '$lib/server/supporters/area';
import {
	editOwnFundraiser,
	endOwnFundraiser,
	readOwnFundraiser
} from '$lib/server/supporters/pages';
import { pendingPageDeletedAt } from '$lib/server/supporters/sweep';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.pages.$id._index';

const EDIT = defineForm({ id: EDIT_FORM.id, schema: EDIT_FORM.schema });

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const now = new Date();
	const { signedIn, page } = await ownPage(db, request, params.id, now);
	const address = href('/f/:slug', { slug: page.slug });
	// an ended page off public view has no public address to go to.
	if (page.status === 'ended')
		throw page.hidden ? redirect(href('/fundraise/pages'), 303) : redirectDocument(address, 303);
	const live = page.status === 'live';
	const [org, accepting, reviews, opens] = await Promise.all([
		readSupporterOrg(db),
		supporterFundraisersEnabled(db),
		live ? Promise.resolve(null) : latestReviews(db, signedIn.supporterId),
		visitorsCanOpen(db, env, request, page, now.getTime())
	]);
	const latest = reviews?.get(page.id);
	const held = live
		? page.hidden
			? 'You can’t save changes while this page is off public view.'
			: null
		: latest?.status === 'waiting'
			? null
			: page.hidden
				? 'You can’t send this campaign while it’s off public view.'
				: await sendHeld(db, signedIn.supporterId, latest?.version ?? 0);
	return data({
		orgName: org.name,
		accepting,
		held,
		deletedAt: !live && !latest ? pendingPageDeletedAt(page.startedAt).toISOString() : null,
		listHref: href('/fundraise/pages'),
		review:
			!live && latest
				? {
						id: latest.id,
						status: latest.status,
						version: latest.version,
						submittedAt: latest.submittedAt.toISOString(),
						message: latest.message,
						expired: latest.status === 'waiting' && Boolean(latest.endsAt && latest.endsAt <= now)
					}
				: null,
		page: {
			...fieldsOf(live ? page : (latest ?? page)),
			status: page.status,
			raisedMinor: page.raisedMinor,
			gifts: page.gifts,
			currency: page.currency,
			opens,
			hidden: page.hidden,
			address,
			url: supporterShareUrl(env, request, address)
		}
	});
}

export function headers() {
	return { 'cache-control': 'no-store' };
}

/** a send or a withdrawal refused because the campaign moved on reads where it stands now. */
export function shouldRevalidate({
	actionStatus,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	return actionStatus === 409 || defaultShouldRevalidate;
}

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const now = new Date();
	const {
		signedIn: { supporterId },
		page
	} = await editablePage(db, request, params.id, now);
	const posted = await request.formData();
	const intent = posted.get(INTENT);
	const here = href('/fundraise/pages/:id', { id: params.id });
	if (intent === INTENTS.end) {
		let ended: Awaited<ReturnType<typeof endOwnFundraiser>>;
		try {
			ended = await endOwnFundraiser(db, supporterId, params.id, now);
		} catch (e) {
			console.error(`ending supporter campaign ${params.id} failed:`, e);
			return data({ refused: INTENTS.end }, 500);
		}
		if (ended === 'not_found') notFound(NOT_YOUR_PAGE);
		return redirect(href('/fundraise/pages'), 303);
	}
	if (intent === INTENTS.save) {
		if (page.status !== 'live') return data({ refused: INTENTS.save }, 409);
		const submission = parseForm(posted, EDIT);
		if (!submission.ok) return invalid(400, submission.reject(), { photoRefused: undefined });
		let outcome: Awaited<ReturnType<typeof editOwnFundraiser>>;
		try {
			outcome = await editOwnFundraiser(db, supporterId, params.id, submission.value, now);
		} catch (e) {
			console.error(`saving supporter campaign ${params.id} failed:`, e);
			return data({ refused: INTENTS.save }, 500);
		}
		if (typeof outcome === 'object' && outcome.kind === 'end_date_invalid') {
			return invalid(400, submission.reject({ fieldErrors: { end_date: [outcome.error] } }), {
				photoRefused: undefined
			});
		}
		if (outcome === 'not_found') {
			const current = await readOwnFundraiser(db, supporterId, params.id, now);
			if (current?.status === 'ended') return redirect(here, 303);
			if (current?.hidden) return data({ refused: INTENTS.save }, 409);
			notFound(NOT_YOUR_PAGE);
		}
		if (outcome === 'photo_missing') {
			return invalid(400, submission.reject(), { photoRefused: PHOTO_NOT_STORED });
		}
		return { savedAt: now.getTime() };
	}
	if (intent === INTENTS.withdraw) {
		const id = posted.get('review_id');
		if (typeof id !== 'string' || !(await withdrawReview(db, supporterId, params.id, id, now)))
			return data({ refused: INTENTS.withdraw }, 409);
		return redirect(here, 303);
	}
	const version = posted.get('version');
	if (intent !== INTENTS.submitReview || typeof version !== 'string' || !/^\d+$/.test(version))
		return data({ refused: INTENTS.submitReview }, 400);
	const submission = parseForm(posted, EDIT);
	if (!submission.ok) return invalid(400, submission.reject(), { photoRefused: undefined });
	try {
		const outcome = await submitReview(
			db,
			supporterId,
			params.id,
			Number(version),
			submission.value,
			now
		);
		if (!outcome.ok) {
			if (outcome.reason === 'not_found') notFound(NOT_YOUR_PAGE);
			if (outcome.reason === 'photo_missing')
				return invalid(400, submission.reject(), { photoRefused: PHOTO_NOT_STORED });
			if (outcome.reason === 'end_date_invalid')
				return invalid(400, submission.reject({ fieldErrors: { end_date: [outcome.error] } }), {
					photoRefused: undefined
				});
			return data({ refused: INTENTS.submitReview }, 409);
		}
		if (outcome.review.notification) {
			const { deferred, env } = context.get(platform);
			deferred.waitUntil(sendArrival(db, env, outcome.review));
		}
		return redirect(here, 303);
	} catch (error) {
		if (error instanceof Response) throw error;
		console.error('Sending campaign for review failed:', error);
		return data({ refused: INTENTS.submitReview }, 500);
	}
}
export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
	return [
		{
			title: loaderData?.review?.status === 'waiting' ? loaderData.page.title : EDIT_CAMPAIGN_TITLE
		}
	];
}

export default function EditRoute({ loaderData, actionData, params }: Route.ComponentProps) {
	const saving = usePosting(INTENTS.save);
	const withdrawing = usePosting(INTENTS.withdraw);
	const submitting = usePosting(INTENTS.submitReview);
	const ending = usePosting(INTENTS.end);
	const status = loaderData.review?.status;
	const standing = [params.id, loaderData.page.status, loaderData.review?.version, status].join(
		':'
	);
	const refused = actionData && 'refused' in actionData ? actionData.refused : null;
	const was = useRef(standing);
	const [said, setSaid] = useState('');
	// a send or a withdrawal takes its own press off the page, so the heading takes the focus.
	useEffect(() => {
		const moved = was.current !== standing && was.current.startsWith(`${params.id}:`);
		was.current = standing;
		if (moved) SCREEN_HEADING.current?.focus({ focusVisible: false });
		// a refused press reads the page again too, and that is somebody else's move.
		const done = moved && refused === null;
		setSaid(
			done && status === 'waiting'
				? 'Sent for approval.'
				: done && status === 'withdrawn'
					? 'Request withdrawn.'
					: ''
		);
	}, [standing, status, params.id, refused]);
	return (
		<>
			<p className="ds-sr-only" role="status">
				{said}
			</p>
			<EditCampaign
				// a move to another campaign, or a new status or review version, draws the boxes afresh.
				key={standing}
				{...loaderData}
				here={href('/fundraise/pages/:id', { id: params.id })}
				uploadUrl={href('/fundraise/photo')}
				lastResult={actionData && 'form' in actionData ? actionData.form.result : null}
				photoRefused={
					actionData && 'photoRefused' in actionData ? actionData.photoRefused : undefined
				}
				savedAt={actionData && 'savedAt' in actionData ? actionData.savedAt : null}
				refused={refused}
				sending={
					saving
						? INTENTS.save
						: withdrawing
							? INTENTS.withdraw
							: submitting
								? INTENTS.submitReview
								: ending
									? INTENTS.end
									: null
				}
			/>
		</>
	);
}

export function links() {
	return [{ rel: 'stylesheet', href: reviewStyles }];
}
