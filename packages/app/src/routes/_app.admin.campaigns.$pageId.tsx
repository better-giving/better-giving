import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { href } from 'react-router';
import { type CrumbHandle, ScreenHeading } from '$lib/admin/crumbs';
import {
	GeneralCard,
	GivingCard,
	BenefitCard,
	EndDateCard,
	GoalCard,
	MediaCard,
	SettingsCard
} from '$lib/admin/page-edit/campaign-cards';
import { EditTabs } from '$lib/admin/page-edit/edit-tabs';
import { PublishedSwitch } from '$lib/admin/page-edit/published-switch';
import { DeleteCard, EndCard, UnreadablePage } from '$lib/admin/page-edit/page-presses';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import { CAMPAIGN_EDIT_FORM_IDS } from '$lib/page/edit-forms';
import { DELETE_FORM_ID, END_FORM_ID, PUBLISHED_FORM_ID } from '$lib/page/publish-form';
import { STAFF_USER_ID } from '$lib/server/auth';
import { submittedForm } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import type { Page } from '$lib/server/db/schema';
import { redirectWithFlash, SAVED_FLASH } from '$lib/server/flash';
import { isUnreadable } from '$lib/server/pages/editor';
import { answerFinishPress } from '$lib/server/pages/end';
import { answerPublishedPress } from '$lib/server/pages/published';
import { readPage } from '$lib/server/pages/queries';
import { saveCampaignSection } from '$lib/server/pages/section-saves';
import { pageStatus, readCampaignEditSeeds } from '$lib/server/pages/section-seeds';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.campaigns.$pageId';

// a campaign's edit page, reached from its card on the Campaigns list: three tabs —
// General, Goal and amounts, Settings ($lib/admin/page-edit/edit-tabs.tsx) — under the
// Published switch ($lib/admin/page-edit/published-switch.tsx), which stays above the tabs on every
// tab, and End campaign, or Delete campaign for one never published, at the foot of Settings. no
// preview is drawn; Preview opens one in a tab of its own.
//
// **every Save writes the page**, a card at a time ($lib/server/pages/section-saves.ts), and donors
// see it at once where the campaign is published. a link that would stop a published campaign's
// address working, or take an ended campaign's, is asked about at its save.
//
// **Published** opens and closes the page to donors ($lib/server/pages/published.ts): off, its
// address answers nothing and it takes no gifts. **End campaign** and **Delete campaign**
// ($lib/server/pages/end.ts) each stand behind their own confirm: End leaves the editor open on the
// ended campaign, and Delete goes back to the Campaigns list, which says it was deleted.
//
// **a page the read rule refuses** ($lib/server/pages/document.ts) opens on a notice in the cards'
// place, with the switch still over it. End writes the page and so is not offered there.
//
// every press is written against the version the page was drawn at. the action below is the one
// writer; `clientAction` only answers, as its form's refusal, a press whose request never reached
// it ($lib/admin/unreached.ts).

const SECTION = 'Campaigns';

const SCREEN_FORMS = [
	...CAMPAIGN_EDIT_FORM_IDS,
	PUBLISHED_FORM_ID,
	END_FORM_ID,
	DELETE_FORM_ID
] as const;

/** what a press on a page that is not a campaign, or no page at all, is told. */
const GONE = 'No campaign has this address. Open it again from the Campaigns list.';

export const handle = {
	crumbs: ({ loaderData, pathname }) => [
		{ href: href('/admin/campaigns'), label: SECTION },
		{ href: pathname, label: loaderData?.name ?? SECTION }
	]
} satisfies CrumbHandle<Route.ComponentProps['loaderData']>;

export function meta({ loaderData, matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(loaderData?.name ?? 'Campaign', matches) }];
}

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	let row: Page | null;
	try {
		row = await readPage(db, params.pageId);
	} catch (e) {
		console.error(`loading campaign ${params.pageId}'s edit page failed:`, e);
		loadFailed('This campaign');
	}
	if (row === null || row.type !== 'campaign' || row.name === null) notFound(GONE);
	const now = Date.now();
	const url = new URL(request.url);
	const named = {
		name: row.name,
		host: `${url.host}/`,
		origin: url.origin,
		version: row.updatedAt.getTime(),
		status: pageStatus(row, now),
		// only the deployer opens Payments (./_app.admin.payments._index.tsx).
		deployer: context.get(staff).id === STAFF_USER_ID
	};
	if (isUnreadable(row)) return { ...named, unreadable: true as const };
	let seeds: Awaited<ReturnType<typeof readCampaignEditSeeds>>;
	try {
		seeds = await readCampaignEditSeeds(db, context.get(platform).env, row, url.origin);
	} catch (e) {
		console.error(`loading campaign ${params.pageId}'s edit page failed:`, e);
		loadFailed('This campaign');
	}
	return { ...named, unreadable: false as const, seeds };
}

export async function action({ context, params, request }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	const target = { id: params.pageId, type: 'campaign' } as const;
	const pressed = submittedForm(body, SCREEN_FORMS);
	switch (pressed) {
		case PUBLISHED_FORM_ID:
			return answerPublishedPress(db, params.pageId, body, GONE);
		case END_FORM_ID:
		case DELETE_FORM_ID: {
			const answer = await answerFinishPress(db, params.pageId, body, GONE);
			return 'finished' in answer && answer.finished === DELETE_FORM_ID
				? redirectWithFlash(request, SAVED_FLASH, href('/admin/campaigns'), 'deleted')
				: answer;
		}
		default:
			return saveCampaignSection(db, target, pressed, body, GONE);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function CampaignEditPage({ loaderData }: Route.ComponentProps) {
	const { name, host, origin, version, status } = loaderData;
	const finish = status.endable ? (
		<EndCard name={name} address={status.address} isPublic={status.published} version={version} />
	) : status.deletable ? (
		<DeleteCard name={name} version={version} />
	) : null;
	return (
		<Column>
			<div className="adm-edit-header">
				<ScreenHeading
					title={name}
					status={status.ended ? <StatusWord tone="note">Ended</StatusWord> : undefined}
				/>
				<PublishedSwitch status={status} version={version} origin={origin} />
			</div>
			{loaderData.unreadable ? (
				<>
					<UnreadablePage noun="campaign" />
					{status.deletable ? finish : null}
				</>
			) : (
				<EditTabs
					label="Campaign sections"
					tabs={[
						{
							id: 'general',
							label: 'General',
							panel: (
								<div className="adm-stack">
									<GeneralCard
										seed={loaderData.seeds.general}
										version={version}
										host={host}
										wasPublished={!status.deletable}
									/>
									<MediaCard seed={loaderData.seeds.media} version={version} />
								</div>
							)
						},
						{
							id: 'goal',
							label: 'Goal and amounts',
							panel: (
								<div className="adm-stack">
									<GoalCard seed={loaderData.seeds.goal} version={version} />
									<GivingCard seed={loaderData.seeds.giving} version={version} />
								</div>
							)
						},
						{
							id: 'settings',
							label: 'Settings',
							panel: (
								<div className="adm-stack">
									<SettingsCard seed={loaderData.seeds.settings} version={version} />
									<BenefitCard
										seed={loaderData.seeds.benefit}
										version={version}
										giving={loaderData.seeds.settings.giving}
										deployer={loaderData.deployer}
									/>
									<EndDateCard seed={loaderData.seeds.end} version={version} ended={status.ended}>
										{status.endable ? finish : null}
									</EndDateCard>
									{status.deletable ? finish : null}
								</div>
							)
						}
					]}
				/>
			)}
		</Column>
	);
}
