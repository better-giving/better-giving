import { data, href, redirect } from 'react-router';
import { defineForm } from '$lib/forms/definition';
import { EditFundraiser } from '$lib/supporter/area/edit-form';
import { EDIT_FORM, INTENT, INTENTS } from '$lib/supporter/area/forms';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { usePosting } from '$lib/supporter/area/use-posting';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { invalid, parseForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SUPPORTER_PUBLISHED_FLASH, takeFlash } from '$lib/server/flash';
import { supporterFundraisersEnabled } from '$lib/server/org/queries';
import {
	editablePage,
	NOT_YOUR_PAGE,
	readSupporterOrg,
	supporterAccount,
	supporterShareUrl,
	visitorsCanOpen
} from '$lib/server/supporters/area';
import {
	editOwnFundraiser,
	endOwnFundraiser,
	publishOwnFundraiser
} from '$lib/server/supporters/pages';
import { pendingPageDeletedAt } from '$lib/server/supporters/sweep';
import { database, platform } from '../context';
import type { SupporterPolicyHandle } from '../document-policy';
import type { Route } from './+types/fundraise.pages.$id._index';

// one of the signed-in supporter's pages, opened on the form that edits it, with Publish and End.
// the page is read for its own supporter alone, so another supporter's id is the same 404 as an
// unknown one ($lib/server/supporters/pages.ts). an ended page has nothing left to edit, so its
// address, and every post to it, goes to My campaigns (`editablePage`). the visit after it was
// published says once that it is live, where visitors can open it, off the flash
// ./fundraise.open.tsx or the action below set.
//
// `intent=save` writes the supporter's name and the page's title, goal, story and photo, and the
// screen stays and says Saved by the press. `intent=publish` writes the same boxes, then takes the
// page live, for a supporter whose confirm link ran out before they opened it: a sign-in link alone
// publishes nothing (./fundraise.open.tsx). a publish that lands comes back to this screen, and so
// does one refused, which the re-read draws with the press held; one that throws is said over the
// press.
//
// `intent=end` ends the page and goes to My campaigns, which shows it as ended; one that throws is
// said in the confirm.

/** the screen's form as the action parses it: the one `EditFundraiser` mounts. */
const EDIT = defineForm({ id: EDIT_FORM.id, schema: EDIT_FORM.schema });

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const { signedIn, page } = await editablePage(db, request, params.id);
	const [org, publishOpen, landed, opens] = await Promise.all([
		readSupporterOrg(db),
		supporterFundraisersEnabled(db),
		takeFlash(request, SUPPORTER_PUBLISHED_FLASH),
		visitorsCanOpen(db, env, request, page)
	]);
	const address = href('/f/:slug', { slug: page.slug });
	return data(
		{
			org,
			account: supporterAccount(signedIn),
			page: {
				name: page.name,
				title: page.title,
				goalMinor: page.goalMinor,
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
		landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } }
	);
}

/** one supporter's own page, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export const handle: SupporterPolicyHandle = { documentPolicy: 'photo' };

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { supporterId } = (await editablePage(db, request, params.id)).signedIn;
	const posted = await request.formData();
	const intent = posted.get(INTENT);
	const now = new Date();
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
	if (intent !== INTENTS.save && intent !== INTENTS.publish) {
		throw new Response(
			`\`${INTENT}\` is \`${INTENTS.save}\`, \`${INTENTS.publish}\` or \`${INTENTS.end}\` on this screen and nothing else.`,
			{ status: 400 }
		);
	}
	const submission = parseForm(posted, EDIT);
	if (!submission.ok) return invalid(400, submission.reject());
	let outcome: Awaited<
		ReturnType<typeof editOwnFundraiser> | ReturnType<typeof publishOwnFundraiser>
	>;
	try {
		outcome = await editOwnFundraiser(db, supporterId, params.id, submission.value, now);
		if (outcome === 'saved' && intent === INTENTS.publish) {
			outcome = await publishOwnFundraiser(db, supporterId, params.id, now);
		}
	} catch (e) {
		if (intent === INTENTS.save) throw e;
		console.error(`publishing supporter campaign ${params.id} failed:`, e);
		return data({ refused: INTENTS.publish }, 500);
	}
	if (outcome === 'not_found') notFound(NOT_YOUR_PAGE);
	if (outcome === 'photo_missing') {
		return invalid(400, submission.reject(), { photoMissing: true });
	}
	if (outcome === 'saved') return { savedAt: now.getTime() };
	const here = href('/fundraise/pages/:id', { id: params.id });
	return outcome === 'published'
		? redirectWithFlash(request, SUPPORTER_PUBLISHED_FLASH, here, 'published')
		: redirect(here, 303);
}

export function meta(): Route.MetaDescriptors {
	return [{ title: 'Edit your page' }];
}

export function links(): Route.LinkDescriptors {
	return supporterAreaLinks();
}

export default function EditRoute({ loaderData, actionData }: Route.ComponentProps) {
	const saving = usePosting(INTENTS.save);
	const publishing = usePosting(INTENTS.publish);
	const ending = usePosting(INTENTS.end);
	const refused = actionData !== undefined && 'refused' in actionData ? actionData.refused : null;
	return (
		<EditFundraiser
			{...loaderData}
			uploadUrl={href('/fundraise/photo')}
			lastResult={actionData !== undefined && 'form' in actionData ? actionData.form.result : null}
			photoMissing={actionData !== undefined && 'photoMissing' in actionData}
			savedAt={actionData !== undefined && 'savedAt' in actionData ? actionData.savedAt : null}
			saving={saving}
			publishRefused={refused === INTENTS.publish}
			publishing={publishing}
			endRefused={refused === INTENTS.end}
			ending={ending}
		/>
	);
}
