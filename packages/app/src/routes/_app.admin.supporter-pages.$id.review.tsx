import { href, type ShouldRevalidateFunctionArgs } from 'react-router';
import type { CrumbHandle } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { StaffCampaign } from '$lib/admin/supporter-pages/staff-campaign';
import reviewStyles from '$lib/admin/supporter-pages/review.css?url';
import { formPress } from '$lib/admin/unreached';
import { useReviewAction } from '$lib/admin/use-review-action';
import { WHICH_FORM } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { notFound } from '$lib/server/db/load-failure';
import { readStaffCampaign } from '$lib/server/supporters/review-views';
import { writeSupporterForm } from '$lib/server/supporters/screen';
import { SUPPORTER_PAGES_FORMS } from '$lib/supporters/pages-forms';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.supporter-pages.$id.review';

export async function loader({ params, context, request }: Route.LoaderArgs) {
	const campaign = await readStaffCampaign(
		context.get(database),
		context.get(platform).env,
		request,
		params.id,
		new Date()
	);
	if (!campaign) notFound('This campaign is no longer available to review.');
	return {
		...campaign,
		// only the deployer opens Payments and Organization (AGENTS.md → Boundaries).
		deployer: context.get(staff).id === STAFF_USER_ID
	};
}
/** an end refused because somebody else ended the campaign redraws it as ended, under the dialog. */
export function shouldRevalidate({
	actionStatus,
	formData,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	return (
		(actionStatus === 409 && formData?.get(WHICH_FORM) === SUPPORTER_PAGES_FORMS.end) ||
		defaultShouldRevalidate
	);
}
export function headers() {
	return { 'cache-control': 'private, no-store' };
}
export function links() {
	return [{ rel: 'stylesheet', href: reviewStyles }];
}
/** the name the screen's heading carries: the approved one, until a new one is approved. */
const titleOf = ({ live, content }: Route.ComponentProps['loaderData']) =>
	live?.title ?? content.title;
export function meta({ loaderData, matches }: Route.MetaArgs) {
	return [{ title: screenTitle(loaderData ? titleOf(loaderData) : 'Review campaign', matches) }];
}
export const handle: CrumbHandle<Route.ComponentProps['loaderData']> = {
	crumbs: ({ loaderData, pathname }) => [
		{ href: `${href('/admin/campaigns')}?tab=supporters`, label: 'Supporter campaigns' },
		{ href: pathname, label: loaderData ? titleOf(loaderData) : 'Review campaign' }
	]
};
export async function action({ params, context, request }: Route.ActionArgs) {
	const { env, deferred } = context.get(platform);
	return writeSupporterForm(
		context.get(database),
		await request.formData(),
		context.get(staff).id,
		{ env, defer: (work) => deferred.waitUntil(work) },
		params.id
	);
}
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}
export default function ReviewRoute({ loaderData }: Route.ComponentProps) {
	const { deployer, ...campaign } = loaderData;
	return (
		<StaffCampaign
			key={campaign.id}
			campaign={campaign}
			deployer={deployer}
			reviewAction={useReviewAction()}
		/>
	);
}
