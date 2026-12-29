import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { ScreenHeading } from '$lib/admin/crumbs';
import {
	DonationPageAboutCard,
	DonationPageGeneralCard,
	DonationPageGivingCard,
	DonationPageSettingsCard
} from '$lib/admin/page-edit/donation-page-cards';
import { VideosCard } from '$lib/admin/page-edit/videos-card';
import { ResetCard, UnreadablePage } from '$lib/admin/page-edit/page-presses';
import { PageLinks } from '$lib/admin/page-edit/home-page-links';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import { DONATION_PAGE_EDIT_FORM_IDS } from '$lib/page/edit-forms';
import { VIDEO_FORM_IDS, VIDEO_FORMS } from '$lib/page/videos';
import { RESET_FORM_ID } from '$lib/page/publish-form';
import { publishedOrigin, readAuthEnv, readPin } from '$lib/server/auth';
import { submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import type { Page } from '$lib/server/db/schema';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { isUnreadable } from '$lib/server/pages/editor';
import { answerResetPress, hasEditsToReset } from '$lib/server/pages/reset';
import { saveDonationPageSection } from '$lib/server/pages/section-saves';
import { readDonationPageEditSeeds } from '$lib/server/pages/section-seeds';
import { answerVideoPress } from '$lib/server/pages/videos';
import { pageTakesGifts } from '$lib/server/pages/view';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.donation-page';

// the home page's edit page, reached from the rail's Home page row
// ($lib/admin/destinations.ts): a plain form of section cards — Title, About us, Videos, Gift
// amounts — and Where a gift goes, with no card round it, under the presses that open and copy the
// live page, and Reset to default at the foot while there is something to reset. the page is always
// at the deployment's own address (`/`) and always published, so it has no name, no link and no
// switch. its View page link opens the live page in a new tab, the one press on this surface that
// does: the shell carries no way to it (@better-giving/operator's Shell.jsx).
//
// **the loader makes the page on first need** (`ensureDonationPage` in
// $lib/server/pages/donation-page.ts), so on a fresh deployment the Home page row opens this page
// rather than a 404, as `/` answers before anyone has opened it.
//
// **every Save writes the page**, a card at a time ($lib/server/pages/section-saves.ts, and the
// Videos card's presses in $lib/server/pages/videos.ts), and donors see it at once. until Where a
// gift goes is saved, the program follows the active programs ($lib/server/pages/donation-page.ts).
//
// **a page the read rule refuses** ($lib/server/pages/document.ts) opens on a notice in the cards'
// place, with Reset to default, which repairs it ($lib/server/pages/reset.ts).
//
// the action below is the one writer; `clientAction` only answers, as its form's refusal, a press
// whose request never reached it ($lib/admin/unreached.ts).

const SCREEN_TITLE = 'Home page';

const SCREEN_FORMS = [...DONATION_PAGE_EDIT_FORM_IDS, ...VIDEO_FORM_IDS, RESET_FORM_ID] as const;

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
	const published = new URL('/', publishedOrigin(url, readPin(readAuthEnv(env))));
	const frame = {
		copyUrl: published.href,
		version: row.updatedAt.getTime(),
		takingGifts
	};
	// a page the rule refuses is itself an edit Reset puts back (`hasEditsToReset`).
	if (isUnreadable(row)) return { ...frame, unreadable: true as const, hasEdits: true };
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
		case RESET_FORM_ID:
			return answerResetPress(db, body, NO_DONATION_PAGE);
		case VIDEO_FORMS.add:
		case VIDEO_FORMS.move:
		case VIDEO_FORMS.remove:
			return answerVideoPress(
				db,
				context.get(platform).env,
				target,
				pressed,
				body,
				NO_DONATION_PAGE
			);
		default:
			return saveDonationPageSection(db, target, pressed, body, NO_DONATION_PAGE);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function DonationPageEditPage({ loaderData }: Route.ComponentProps) {
	const { copyUrl, version, takingGifts } = loaderData;
	return (
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			<PageLinks href="/" url={copyUrl} />
			{takingGifts ? null : (
				<Banner tone="attention" word="Not taking gifts">
					Donors who open the page are told it can’t take a gift right now.
				</Banner>
			)}
			{loaderData.unreadable ? (
				<UnreadablePage noun="Home page" repair="Reset it to the default below." />
			) : (
				<>
					<DonationPageGeneralCard seed={loaderData.seeds.general} version={version} />
					<DonationPageAboutCard seed={loaderData.seeds.about} version={version} />
					<VideosCard seed={loaderData.seeds.videos} />
					<DonationPageGivingCard seed={loaderData.seeds.giving} version={version} />
					<DonationPageSettingsCard seed={loaderData.seeds.settings} version={version} />
				</>
			)}
			{loaderData.hasEdits ? <ResetCard version={version} /> : null}
		</Column>
	);
}
