import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { Tab, TabList, TabPanel, Tabs } from '@better-giving/operator/components/controls/Tabs';
import { Field } from '@better-giving/operator/components/forms/Field';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { useToast } from '@better-giving/operator/components/status/Toasts';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { getFormProps } from '@conform-to/react';
import { type ComponentProps, type MouseEvent, useEffect } from 'react';
import {
	data,
	Form,
	href,
	Link,
	redirect,
	useFetcher,
	useNavigate,
	useNavigation
} from 'react-router';
import type { z } from 'zod';
import { CampaignRow, CampaignRows, ViewCampaign } from '$lib/admin/campaign-row';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { SupporterTab } from '$lib/admin/supporter-pages/supporter-tab';
import { formPress } from '$lib/admin/unreached';
import {
	type AdminActionData,
	boxProps,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { NEW_CAMPAIGN_SCHEMA } from '$lib/page/new-campaign';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, type ParsedForm, parseForm, submittedForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { setSupporterFundraisersEnabled } from '$lib/server/org/queries';
import { createCampaign } from '$lib/server/pages/campaign';
import { readCampaignsTab } from '$lib/server/pages/campaigns-tab';
import { readSupporterTab, writeSupporterForm } from '$lib/server/supporters/screen';
import { SUPPORTER_SETTING_FORM_ID, SUPPORTER_SETTING_INPUT } from '$lib/supporters/input';
import { SUPPORTER_PAGES_FORMS } from '$lib/supporters/pages-forms';
import { database, staff } from '../context';
import type { Route } from './+types/_app.admin.campaigns._index';

// Campaigns holds two tabs under one heading, the chosen one kept in the address as `?tab=`
// (absent is your campaigns): the organization's own, below, and Supporter campaigns at
// `?tab=supporters`, every one supporters have started, with View and Hide or Show again
// ($lib/admin/supporter-pages/supporter-tab.tsx). each tab's read is made only where the address asks
// for it. any member may hide or show a campaign through $lib/server/supporters/screen.ts.
// only the deployer may change whether supporters can start new campaigns.
//
// your campaigns: every campaign newest first, the ended ones among them, each with its banner,
// name, state, what it has raised against its goal and when it ends, and View where its public page
// answers ($lib/server/pages/campaigns-tab.ts). everything done to a campaign is done in its
// editor. New campaign is a dialog on `?new` whose action makes the campaign from a name on the
// default campaign page ($lib/server/pages/campaign.ts) and opens its editor. the Donation page is
// no campaign and is not on this list.

const SCREEN_TITLE = 'Campaigns';

const SCREEN = href('/admin/campaigns');

/** the screen's two tabs, the chosen one kept in the address as `?tab=`. */
const TAB_PARAM = 'tab';
const CAMPAIGNS_TAB = 'campaigns';
const SUPPORTERS_TAB = 'supporters';

/** the tab an address asks for: the supporters' where it says so, the campaigns otherwise. */
const chosenTab = (url: URL) =>
	url.searchParams.get(TAB_PARAM) === SUPPORTERS_TAB ? SUPPORTERS_TAB : CAMPAIGNS_TAB;

/** where a tab lives: the campaigns tab is the bare address. */
const tabAddress = (tab: string) =>
	tab === SUPPORTERS_TAB ? `${SCREEN}?${TAB_PARAM}=${SUPPORTERS_TAB}` : SCREEN;

/** where New campaign is asked, on this same address. */
const ASKING = `${SCREEN}?new`;

/**
 * where New campaign posts: this index route's action, still asking, so a refusal is drawn in the
 * dialog. stated, because the router's default is built from the address, which the server holds
 * as `?new=` and the browser as `?new`, and the two would draw different `action`s.
 */
const CREATE_ACTION = `${ASKING}&index`;

/** a campaign's editor, which the create opens. */
const editorOf = (pageId: string) => `${SCREEN}/${encodeURIComponent(pageId)}`;

const SETTING_FAILED = 'Couldn’t save the supporter campaign setting. Try again.';
const WRITE_FAILED = 'Making this campaign failed and nothing was saved. Try again.';

const CREATE_FORM_ID = 'campaign-create';

const CAMPAIGN_CREATE = defineForm({ id: CREATE_FORM_ID, schema: NEW_CAMPAIGN_SCHEMA });
const SETTING = defineForm({ id: SUPPORTER_SETTING_FORM_ID, schema: SUPPORTER_SETTING_INPUT });

/** what the editor's Delete says it did, in the flash it redirects here with. */
const DELETED = 'deleted';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	const db = context.get(database);
	// each tab is read only where the address asks for it.
	const tab = chosenTab(url);
	const campaigns = tab === CAMPAIGNS_TAB ? await readCampaignsTab(db) : null;
	const supporters =
		tab === SUPPORTERS_TAB
			? await readSupporterTab(db, context.get(staff).id, url.searchParams)
			: null;
	// taken after the reads, so a screen that could not load burns no marker.
	const flash = await takeFlash(request, SAVED_FLASH);
	return data(
		{
			tab,
			supporters,
			campaigns,
			asking: url.searchParams.has('new'),
			landed: flash?.marker === DELETED ? { deleted: true as const } : null
		},
		flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } }
	);
}

export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	const supporterForms = Object.values(SUPPORTER_PAGES_FORMS);
	const submitted = submittedForm(body, [
		CREATE_FORM_ID,
		SUPPORTER_SETTING_FORM_ID,
		...supporterForms
	]);
	switch (submitted) {
		case SUPPORTER_SETTING_FORM_ID: {
			if (context.get(staff).id !== STAFF_USER_ID) {
				notFound('Only whoever set up this site can change this setting.');
			}
			const submission = parseForm(body, SETTING);
			if (!submission.ok) return invalid(400, submission.reject());
			try {
				await setSupporterFundraisersEnabled(db, submission.value.enabled);
			} catch (error) {
				console.error('saving the supporter campaigns setting failed:', error);
				return invalid(500, submission.reject({ formErrors: [SETTING_FAILED] }));
			}
			return null;
		}
		case SUPPORTER_PAGES_FORMS.hide:
		case SUPPORTER_PAGES_FORMS.show:
			return writeSupporterForm(db, body, submitted);
		case CREATE_FORM_ID:
			return create(parseForm(body, CAMPAIGN_CREATE));
	}

	async function create(submission: ParsedForm<z.output<typeof NEW_CAMPAIGN_SCHEMA>>) {
		if (!submission.ok) return invalid(400, submission.reject());
		const { name } = submission.value;

		let made: Awaited<ReturnType<typeof createCampaign>>;
		try {
			made = await createCampaign(db, { name });
		} catch (e) {
			console.error('making a campaign failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}
		return redirect(editorOf(made.pageId));
	}
}

export async function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	const body = await request.clone().formData();
	return body.get(WHICH_FORM) === SETTING.id ? formPress(request, serverAction) : serverAction();
}

type Row = NonNullable<Route.ComponentProps['loaderData']['campaigns']>[number];

const STATES = {
	live: { tone: 'done', children: 'Published' },
	never_published: { children: 'Not published' },
	ended: { tone: 'note', children: 'Ended' },
	unpublished: { children: 'Not published' }
} as const satisfies Record<Row['state'], ComponentProps<typeof CampaignRow>['status']>;

export default function Campaigns({ loaderData, actionData }: Route.ComponentProps) {
	const { tab, supporters, campaigns, asking, landed } = loaderData;
	const navigate = useNavigate();
	const setting = useFetcher<AdminActionData>();
	const show = useToast();
	const refusal = resultFor(SETTING, setting.data);
	useEffect(() => {
		const message = refusal?.error?.['']?.at(-1);
		if (message) show(message, 'error');
	}, [refusal, show]);

	function change(enabled: boolean) {
		const body = new FormData();
		body.set(WHICH_FORM, SETTING.id);
		if (enabled) body.set('enabled', 'on');
		setting.submit(body, { method: 'post', preventScrollReset: true });
	}

	// the editor's Delete lands here, its own screen gone with the press that held focus. keyed to
	// the flash's own object, which is new on the load it redirected to and null on every load after:
	// a revalidation or a pasted address moves nobody.
	useEffect(() => {
		if (landed !== null) document.querySelector<HTMLElement>('h1')?.focus();
	}, [landed]);
	useLandedToast(landed, landed === null ? null : 'Campaign deleted');

	return (
		<Column wide>
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					campaigns !== null && campaigns.length > 0 ? (
						<div className="adm-headpress">
							<Button as={Link} to={ASKING} preventScrollReset variant="primary">
								New campaign
							</Button>
						</div>
					) : undefined
				}
			/>
			<Tabs
				value={tab}
				onValueChange={(next) => navigate(tabAddress(next), { preventScrollReset: true })}
			>
				<TabList label={SCREEN_TITLE}>
					<Tab value={CAMPAIGNS_TAB}>Your campaigns</Tab>
					<Tab value={SUPPORTERS_TAB}>Supporter campaigns</Tab>
				</TabList>
				<TabPanel value={CAMPAIGNS_TAB}>
					{campaigns === null ? null : campaigns.length === 0 ? (
						<section className="ds-state-card" aria-labelledby="campaigns-empty">
							<h2 className="ds-state-card-title" id="campaigns-empty">
								No campaigns yet
							</h2>
							<div className="ds-state-card-action">
								<Button as={Link} to={ASKING} preventScrollReset variant="primary">
									Create campaign
								</Button>
							</div>
						</section>
					) : (
						<CampaignRows aria-label="Your campaigns">
							{campaigns.map((row) => (
								<CampaignRow
									key={row.id}
									name={row.name}
									image={row.banner}
									status={STATES[row.state]}
									raisedMinor={row.raisedMinor}
									goalMinor={row.goalMinor}
									currency={FORM_CURRENCY}
									ends={row.ends}
									actions={
										<>
											{row.viewHref === null ? null : (
												<ViewCampaign name={row.name} href={row.viewHref} />
											)}
											<Button as={Link} to={editorOf(row.id)} aria-label={`Edit ${row.name}`}>
												Edit
											</Button>
										</>
									}
								/>
							))}
						</CampaignRows>
					)}
				</TabPanel>
				<TabPanel value={SUPPORTERS_TAB}>
					{supporters === null ? null : (
						<SupporterTab
							tab={supporters}
							setting={
								supporters.mayManage
									? {
											pendingEnabled: setting.formData?.has('enabled'),
											onChange: change
										}
									: null
							}
						/>
					)}
				</TabPanel>
			</Tabs>

			{asking ? <NewCampaignCard actionData={actionData} /> : null}
		</Column>
	);
}

/**
 * New campaign, in the top layer while the address asks for it. the `<form>` stands around the
 * whole card, as `Dialog` requires.
 */
function NewCampaignCard({
	actionData
}: {
	readonly actionData: Route.ComponentProps['actionData'];
}) {
	const navigate = useNavigate();
	const navigation = useNavigation();
	const [form, fields] = useAdminForm(CAMPAIGN_CREATE, actionData, {
		defaultValue: { name: '' }
	});
	// held from the press through the redirect's load, so a second press cannot make a second
	// campaign while the first is still being written.
	const creating =
		navigation.state !== 'idle' &&
		navigation.formAction?.split('?')[0] === SCREEN &&
		navigation.formData?.get(WHICH_FORM) === CAMPAIGN_CREATE.id;
	const refusal = form.errors?.[0];

	return (
		<Form method="post" action={CREATE_ACTION} preventScrollReset {...getFormProps(form)}>
			<input {...whichForm(CAMPAIGN_CREATE.id)} />
			<Modal
				title="New campaign"
				commit="Create"
				commitProps={{
					type: 'submit',
					'aria-disabled': creating,
					'aria-busy': creating,
					onClick: (event: MouseEvent<HTMLButtonElement>) => {
						if (creating) event.preventDefault();
					}
				}}
				cancel="Cancel"
				cancelProps={{ as: Link, to: SCREEN, preventScrollReset: true }}
				onDismiss={() => navigate(SCREEN, { preventScrollReset: true })}
			>
				<div className="adm-stack">
					<Field
						label="Name"
						required
						hint="Donors see this as the page’s title. You can change it later."
						{...boxProps(fields.name)}
						error={
							fields.name.errors?.[0] === undefined ? undefined : (
								<MarkedText text={fields.name.errors[0]} />
							)
						}
					/>
					{refusal ? (
						<Banner tone="blocker" word="Not created">
							<MarkedText text={refusal} />
						</Banner>
					) : null}
				</div>
			</Modal>
		</Form>
	);
}
