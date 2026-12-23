import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import {
	DonationPageAboutCard,
	DonationPageGeneralCard,
	DonationPageGivingCard,
	DonationPageSettingsCard
} from '$lib/admin/page-edit/donation-page-cards';
import { DonationPageVideosCard } from '$lib/admin/page-edit/videos-card';
import { ResetCard, UnreadableDraft } from '$lib/admin/page-edit/page-presses';
import { PublishBanner } from '$lib/admin/page-edit/publish-banner';
import { useScreenWrite } from '$lib/admin/page-edit/section-card';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import type { AdminActionData } from '$lib/admin/use-admin-form';
import { DONATION_PAGE_EDIT_FORM_IDS } from '$lib/page/edit-forms';
import { VIDEO_FORM_IDS, VIDEO_FORMS } from '$lib/page/videos';
import {
	DISCARD_FORM_ID,
	PUBLISH_FORM_ID,
	RESET_FORM_ID,
	UNDO_FORM_ID
} from '$lib/page/publish-form';
import { publishedOrigin, readAuthEnv, readPin } from '$lib/server/auth';
import { submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import type { Page } from '$lib/server/db/schema';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { unreadableEditor } from '$lib/server/pages/editor';
import { answerPublishPress } from '$lib/server/pages/publish';
import { answerResetPress, hasEditsToReset } from '$lib/server/pages/reset';
import { saveDonationPageSection } from '$lib/server/pages/section-saves';
import { editBanner, readDonationPageEditSeeds } from '$lib/server/pages/section-seeds';
import { answerVideoPress } from '$lib/server/pages/videos';
import { pageTakesGifts } from '$lib/server/pages/view';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.donation-page';

// the home page's edit page, reached from the rail's Home page row
// ($lib/admin/destinations.ts): a plain form of section cards — General, About us, Videos,
// Donation settings, Settings — under the presses that open and copy the live page, with a banner
// over them while saved changes wait to be published, and Reset to default at the foot while there
// is something to reset. the page is always at the deployment's own address (`/`) and always public, so it has no
// name, no link and no Unpublish. its Open Home page opens the live page in a new tab, the one
// press on this surface that does: the shell carries no way to it (@better-giving/operator's
// Shell.jsx).
//
// **the loader makes the page on first need** (`ensureDonationPage` in
// $lib/server/pages/donation-page.ts), so on a fresh deployment the Home page row opens this page
// rather than a 404, as `/` answers before anyone has opened it.
//
// **every Save writes the draft**, a card at a time ($lib/server/pages/section-saves.ts, and the
// Videos card's presses in $lib/server/pages/videos.ts), and donors see it only at Publish changes
// ($lib/server/pages/publish.ts). until a Publish carries
// donation settings, the program follows the active programs ($lib/server/pages/donation-page.ts).
//
// **a draft the read rule refuses** ($lib/server/pages/document.ts) opens on a notice in the cards'
// place, with Discard changes where the live page reads and Reset to default always, which
// repairs a live page the rule refuses too ($lib/server/pages/reset.ts).
//
// the action below is the one writer; `clientAction` only answers, as its form's refusal, a press
// whose request never reached it ($lib/admin/unreached.ts).

const SCREEN_TITLE = 'Home page';

const SCREEN_FORMS = [
	...DONATION_PAGE_EDIT_FORM_IDS,
	...VIDEO_FORM_IDS,
	PUBLISH_FORM_ID,
	UNDO_FORM_ID,
	DISCARD_FORM_ID,
	RESET_FORM_ID
] as const;

const NO_DONATION_PAGE = 'Nothing was saved: there is no Home page yet. Reload the page.';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const url = new URL(request.url);
	const now = Date.now();
	let row: Page;
	let takingGifts: boolean;
	try {
		row = await ensureDonationPage(db);
		// the donor page's own refusal, the gate `loadPageView` applies ($lib/server/pages/view.ts):
		// a fresh page is stored live even where that gate refuses it.
		takingGifts = await pageTakesGifts(db, env, row.formId, request, { now });
	} catch (e) {
		console.error('loading the Donation page edit page failed:', e);
		loadFailed('The Home page');
	}
	const published = publishedOrigin(url, readPin(readAuthEnv(env)));
	const frame = {
		copyUrl: new URL('/', published).href,
		donateUrl: new URL('/donate', published).href,
		version: row.updatedAt.getTime(),
		banner: editBanner(row, now),
		takingGifts
	};
	const unreadable = unreadableEditor(row);
	// a draft the rule refuses is itself an edit Reset puts back (`hasEditsToReset`).
	if (unreadable !== null) {
		return {
			...frame,
			unreadable: true as const,
			discardable: unreadable.discardable,
			hasEdits: true
		};
	}
	let seeds: Awaited<ReturnType<typeof readDonationPageEditSeeds>>;
	try {
		seeds = await readDonationPageEditSeeds(db, env, row, url.origin);
	} catch (e) {
		console.error('loading the Donation page edit page failed:', e);
		loadFailed('The Home page');
	}
	return { ...frame, unreadable: false as const, seeds, hasEdits: hasEditsToReset(row) };
}

export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	const target = { type: 'donation_page' } as const;
	const pressed = submittedForm(body, SCREEN_FORMS);
	switch (pressed) {
		case PUBLISH_FORM_ID:
		case UNDO_FORM_ID:
		case DISCARD_FORM_ID:
			return answerPublishPress(db, target, body, NO_DONATION_PAGE);
		case RESET_FORM_ID:
			return answerResetPress(db, body, NO_DONATION_PAGE);
		case VIDEO_FORMS.add:
		case VIDEO_FORMS.move:
		case VIDEO_FORMS.remove:
			return answerVideoPress(db, context.get(platform).env, pressed, body, NO_DONATION_PAGE);
		default:
			return saveDonationPageSection(db, target, pressed, body, NO_DONATION_PAGE);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/** what a press that landed says, or null for one the page shows itself, as a video's own card does. */
function landedWords(answer: AdminActionData): string | null {
	if (answer?.published === true) return 'Home page is live';
	if (answer?.reset === true) return 'Home page reset';
	const section = DONATION_PAGE_EDIT_FORM_IDS.some((form) => form === answer?.saved);
	return section ? 'Home page saved' : null;
}

export default function DonationPageEditPage({ loaderData, actionData }: Route.ComponentProps) {
	const { copyUrl, donateUrl, version, banner, takingGifts } = loaderData;
	// once the page is read again, which takes Reset's question down: a toast is unreadable under it.
	const { writing } = useScreenWrite();
	useLandedToast(actionData, writing ? null : landedWords(actionData));
	return (
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			<PublishBanner
				state={banner.state}
				version={version}
				noun="Home page"
				livePath="/"
				preview={banner.preview}
				unpublishable={false}
				undoable={banner.undoable}
				liveLink="Open Home page"
				copyUrl={copyUrl}
				donateUrl={donateUrl}
			/>
			{takingGifts ? null : (
				<Banner tone="attention" word="Not taking gifts">
					Donors who open the page are told it can’t take a gift right now.
				</Banner>
			)}
			{loaderData.unreadable ? (
				<UnreadableDraft version={version} discardable={loaderData.discardable} noun="Home page" />
			) : (
				<>
					<DonationPageGeneralCard seed={loaderData.seeds.general} version={version} />
					<DonationPageAboutCard seed={loaderData.seeds.about} version={version} />
					<DonationPageVideosCard seed={loaderData.seeds.videos} />
					<DonationPageGivingCard seed={loaderData.seeds.giving} version={version} />
					<DonationPageSettingsCard seed={loaderData.seeds.settings} version={version} />
				</>
			)}
			{loaderData.hasEdits ? <ResetCard version={version} /> : null}
		</Column>
	);
}
