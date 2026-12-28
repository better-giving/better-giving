import { data, href, redirect } from 'react-router';
import { INTENT, INTENTS } from '$lib/supporter/area/forms';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { ManageFundraiser } from '$lib/supporter/area/manage';
import type { GiftBatch } from '$lib/supporter/area/gifts';
import { usePosting } from '$lib/supporter/area/use-posting';
import { readNextBatch } from '$lib/next-batch';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SUPPORTER_PUBLISHED_FLASH, takeFlash } from '$lib/server/flash';
import { supporterFundraisersEnabled } from '$lib/server/org/queries';
import {
	NOT_YOUR_PAGE,
	readSupporterOrg,
	signedInSupporter,
	supporterAccount,
	supporterShareUrl,
	visitorsCanOpen
} from '$lib/server/supporters/area';
import {
	endOwnFundraiser,
	publishOwnFundraiser,
	readOwnFundraiser,
	servedGift
} from '$lib/server/supporters/pages';
import { pendingPageDeletedAt } from '$lib/server/supporters/sweep';
import { database, platform } from '../context';
import type { Route } from './+types/fundraise.pages.$id._index';

// one of the signed-in supporter's pages: what it has raised, its link, its gifts, Publish and End.
// the page is read for its own supporter alone, so another supporter's id is the same 404 as an
// unknown one ($lib/server/supporters/pages.ts). the visit after it was published says once that it
// is live, where visitors can open it, off the flash ./fundraise.open.tsx or the action below set.
//
// Publish posts `intent=publish` here, for a supporter whose confirm link ran out before they
// opened it: a sign-in link alone publishes nothing (./fundraise.open.tsx). a publish that lands
// comes back to this screen, and so does one refused, which the re-read draws with the press held
// or gone; one that throws is said over the press.
//
// End posts `intent=end`; an end that lands is drawn by the re-read, and one that throws is said in
// the confirm. what a gift shows its supporter is pages.ts's: never a donor's email, address
// or payment method.

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const signedIn = await signedInSupporter(db, request);
	const [org, page, publishOpen, landed] = await Promise.all([
		readSupporterOrg(db),
		readOwnFundraiser(db, signedIn.supporterId, params.id),
		supporterFundraisersEnabled(db),
		takeFlash(request, SUPPORTER_PUBLISHED_FLASH)
	]);
	if (page === null) notFound(NOT_YOUR_PAGE);
	const address = href('/f/:slug', { slug: page.slug });
	return data(
		{
			org,
			account: supporterAccount(signedIn),
			page: {
				id: page.id,
				title: page.title,
				status: page.status,
				hidden: page.hidden,
				hiddenNote: page.hiddenNote,
				goalMinor: page.goalMinor,
				raisedMinor: page.raisedMinor,
				gifts: page.gifts,
				currency: page.currency,
				endedAt: page.endedAt?.toISOString() ?? null,
				deletedAt:
					page.status === 'pending' ? pendingPageDeletedAt(page.startedAt).toISOString() : null,
				publishedAt: page.publishedAt?.toISOString() ?? null,
				address,
				url: supporterShareUrl(env, request, address),
				opens: await visitorsCanOpen(db, env, request, page),
				giftList: page.giftList.map(servedGift),
				giftTotal: page.giftTotal,
				// Show more gifts asks ./fundraise.pages.$id.gifts.ts for the batch after this.
				giftNext: page.giftNext
			},
			// `org_profile` holds no email address.
			orgContactEmail: null,
			justPublished: landed?.marker === 'published',
			publishOpen,
			backHref: href('/fundraise/pages'),
			editHref: href('/fundraise/pages/:id/edit', { id: page.id })
		},
		landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } }
	);
}

/** one supporter's own page, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { supporterId } = await signedInSupporter(db, request);
	const intent = (await request.formData()).get(INTENT);
	if (intent === INTENTS.publish) {
		let outcome: Awaited<ReturnType<typeof publishOwnFundraiser>>;
		try {
			outcome = await publishOwnFundraiser(db, supporterId, params.id, new Date());
		} catch (e) {
			console.error(`publishing supporter campaign ${params.id} failed:`, e);
			return data({ refused: INTENTS.publish }, 500);
		}
		if (outcome === 'not_found') notFound(NOT_YOUR_PAGE);
		const here = href('/fundraise/pages/:id', { id: params.id });
		return outcome === 'published'
			? redirectWithFlash(request, SUPPORTER_PUBLISHED_FLASH, here, 'published')
			: redirect(here, 303);
	}
	if (intent !== INTENTS.end) {
		throw new Response(
			`\`${INTENT}\` is \`${INTENTS.publish}\` or \`${INTENTS.end}\` on this screen and nothing else.`,
			{ status: 400 }
		);
	}
	let ended: Awaited<ReturnType<typeof endOwnFundraiser>>;
	try {
		ended = await endOwnFundraiser(db, supporterId, params.id, new Date());
	} catch (e) {
		console.error(`ending supporter campaign ${params.id} failed:`, e);
		return data({ refused: INTENTS.end }, 500);
	}
	if (ended === 'not_found') notFound(NOT_YOUR_PAGE);
	return { refused: null };
}

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: loaderData.page.title }];
}

export function links(): Route.LinkDescriptors {
	return supporterAreaLinks();
}

export default function ManageRoute({ loaderData, actionData }: Route.ComponentProps) {
	const publishing = usePosting(INTENTS.publish);
	const ending = usePosting(INTENTS.end);
	return (
		<ManageFundraiser
			{...loaderData}
			publishRefused={actionData?.refused === INTENTS.publish}
			publishing={publishing}
			endRefused={actionData?.refused === INTENTS.end}
			ending={ending}
			onShowMoreGifts={(after) =>
				readNextBatch<GiftBatch & { readonly kind: 'gifts' }>(
					href('/fundraise/pages/:id/gifts', { id: loaderData.page.id }),
					after,
					'gifts'
				)
			}
		/>
	);
}
