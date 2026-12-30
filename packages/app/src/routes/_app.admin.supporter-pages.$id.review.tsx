import { href } from 'react-router';
import type { CrumbHandle } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { StaffCampaign } from '$lib/admin/supporter-pages/staff-campaign';
import reviewStyles from '$lib/admin/supporter-pages/review.css?url';
import { formPress } from '$lib/admin/unreached';
import { useReviewAction } from '$lib/admin/use-review-action';
import { notFound } from '$lib/server/db/load-failure';
import { readStaffCampaign } from '$lib/server/supporters/review-views';
import { writeSupporterForm } from '$lib/server/supporters/screen';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.supporter-pages.$id.review';

export async function loader({ params, context }: Route.LoaderArgs) {
	const campaign = await readStaffCampaign(context.get(database), params.id, new Date());
	if (!campaign) notFound('This campaign is no longer available to review.');
	return campaign;
}
export function headers() {
	return { 'cache-control': 'private, no-store' };
}
export function links() {
	return [{ rel: 'stylesheet', href: reviewStyles }];
}
export function meta({ loaderData, matches }: Route.MetaArgs) {
	return [{ title: screenTitle(loaderData.content.title, matches) }];
}
export const handle: CrumbHandle<Route.ComponentProps['loaderData']> = {
	crumbs: ({ loaderData, pathname }) => [
		{ href: `${href('/admin/campaigns')}?tab=supporters`, label: 'Supporter campaigns' },
		{ href: pathname, label: loaderData?.content.title ?? 'Review campaign' }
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
	return (
		<StaffCampaign key={loaderData.id} campaign={loaderData} reviewAction={useReviewAction()} />
	);
}
