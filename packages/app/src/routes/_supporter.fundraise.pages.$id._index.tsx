import { data, href, redirect } from 'react-router';
import { defineForm } from '$lib/forms/definition';
import { EDIT_CAMPAIGN_TITLE, PHOTO_NOT_STORED } from '$lib/supporter/area/copy';
import { EDIT_FORM, INTENT, INTENTS } from '$lib/supporter/area/forms';
import { usePosting } from '$lib/supporter/area/use-posting';
import { EditCampaign } from '$lib/supporter/dashboard/edit-campaign';
import { endedDayOf, plannedEndDayOf } from '$lib/supporters/end-date';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { invalid, parseForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SUPPORTER_PUBLISHED_FLASH, takeFlash } from '$lib/server/flash';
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
	publishOwnFundraiser,
	readOwnFundraiser
} from '$lib/server/supporters/pages';
import { pendingPageDeletedAt } from '$lib/server/supporters/sweep';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.pages.$id._index';

// one of the signed-in supporter's pages, opened on the form that edits it, with Publish and End.
// the page is read for its own supporter alone, so another supporter's id is the same 404 as an
// unknown one ($lib/server/supporters/pages.ts). an ended page has nothing left to edit, so its
// address, and every post to it, goes to My campaigns (`editablePage`). the visit after it was
// published says once that it is live, where visitors can open it, off the flash
// ./fundraise.open.tsx or the action below set.
//
// `intent=save` writes the page's title, goal, story and photo, and the screen stays and says Saved
// in the press; one that throws is said over it. `intent=publish` writes the same boxes, then takes the
// page live, for a supporter whose confirm link ran out before they opened it: a sign-in link alone
// publishes nothing (./fundraise.open.tsx). a publish that lands comes back to this screen, and so
// does one refused, which the re-read draws with the press held; one that throws is said over the
// press.
//
// `intent=end` ends the page and goes to My campaigns, which shows it as ended; one that throws is
// said in the confirm.

/** the screen's form as the action parses it: the one `EditCampaign` mounts. */
const EDIT = defineForm({ id: EDIT_FORM.id, schema: EDIT_FORM.schema });

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const now = new Date();
	const { page } = await ownPage(db, request, params.id, now);
	const [org, publishOpen, landed, opens] = await Promise.all([
		readSupporterOrg(db),
		supporterFundraisersEnabled(db),
		takeFlash(request, SUPPORTER_PUBLISHED_FLASH),
		visitorsCanOpen(db, env, request, page, now.getTime())
	]);
	const address = href('/f/:slug', { slug: page.slug });
	const headers = landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } };
	if (page.status === 'ended') {
		return data(
			{
				orgName: org.name,
				page: {
					title: page.title,
					goalMinor: page.targetMinor,
					goalSmart: page.goalSmart,
					story: page.story,
					photoId: page.photoId,
					status: 'ended' as const,
					hidden: page.hidden,
					hiddenNote: page.hiddenNote,
					raisedMinor: page.raisedMinor,
					gifts: page.gifts,
					currency: page.currency,
					deletedAt: null,
					endDate: '',
					endedOn: endedDayOf(page, now.getTime()),
					opens,
					address,
					url: supporterShareUrl(env, request, address)
				},
				orgContactEmail: null,
				justPublished: false,
				publishOpen: false,
				listHref: href('/fundraise/pages')
			},
			headers
		);
	}
	return data(
		{
			orgName: org.name,
			page: {
				title: page.title,
				goalMinor: page.goalMinor,
				goalSmart: page.goalSmart,
				story: page.story,
				photoId: page.photoId,
				status: page.status,
				hidden: page.hidden,
				hiddenNote: page.hiddenNote,
				raisedMinor: page.raisedMinor,
				gifts: page.gifts,
				currency: page.currency,
				deletedAt:
					page.status === 'pending' ? pendingPageDeletedAt(page.startedAt).toISOString() : null,
				endDate: plannedEndDayOf(page) ?? '',
				endedOn: null,
				opens,
				address,
				url: supporterShareUrl(env, request, address)
			},
			// `org_profile` holds no email address.
			orgContactEmail: null,
			justPublished: landed?.marker === 'published',
			publishOpen,
			listHref: href('/fundraise/pages')
		},
		headers
	);
}

/** one supporter's own page, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const now = new Date();
	const { supporterId } = (await editablePage(db, request, params.id, now)).signedIn;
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
	const submission = parseForm(posted, EDIT);
	if (!submission.ok) return invalid(400, submission.reject(), { photoRefused: undefined });
	let outcome: Awaited<
		ReturnType<typeof editOwnFundraiser> | ReturnType<typeof publishOwnFundraiser>
	>;
	try {
		outcome = await editOwnFundraiser(db, supporterId, params.id, submission.value, now);
		if (outcome === 'saved' && intent === INTENTS.publish) {
			outcome = await publishOwnFundraiser(db, supporterId, params.id, now);
		}
	} catch (e) {
		const press = intent === INTENTS.publish ? INTENTS.publish : INTENTS.save;
		console.error(`the ${press} of supporter campaign ${params.id} failed:`, e);
		return data({ refused: press }, 500);
	}
	if (typeof outcome === 'object' && outcome.kind === 'end_date_invalid') {
		return invalid(400, submission.reject({ fieldErrors: { end_date: [outcome.error] } }), {
			photoRefused: undefined
		});
	}
	if (outcome === 'not_found') {
		const current = await readOwnFundraiser(db, supporterId, params.id, now);
		if (current?.status === 'ended') return redirect(here, 303);
		notFound(NOT_YOUR_PAGE);
	}
	if (outcome === 'photo_missing') {
		return invalid(400, submission.reject(), { photoRefused: PHOTO_NOT_STORED });
	}
	if (outcome === 'saved') return { savedAt: now.getTime() };
	return outcome === 'published'
		? redirectWithFlash(request, SUPPORTER_PUBLISHED_FLASH, here, 'published')
		: redirect(here, 303);
}

export function meta(): Route.MetaDescriptors {
	return [{ title: EDIT_CAMPAIGN_TITLE }];
}

export default function EditRoute({ loaderData, actionData, params }: Route.ComponentProps) {
	const saving = usePosting(INTENTS.save);
	const publishing = usePosting(INTENTS.publish);
	const ending = usePosting(INTENTS.end);
	return (
		<EditCampaign
			// each campaign's boxes are its own, and a move from one to another keeps this route mounted.
			key={params.id}
			{...loaderData}
			here={href('/fundraise/pages/:id', { id: params.id })}
			uploadUrl={href('/fundraise/photo')}
			lastResult={actionData && 'form' in actionData ? actionData.form.result : null}
			photoRefused={
				actionData && 'photoRefused' in actionData ? actionData.photoRefused : undefined
			}
			savedAt={actionData && 'savedAt' in actionData ? actionData.savedAt : null}
			refused={actionData && 'refused' in actionData ? actionData.refused : null}
			sending={saving ? INTENTS.save : publishing ? INTENTS.publish : ending ? INTENTS.end : null}
		/>
	);
}
