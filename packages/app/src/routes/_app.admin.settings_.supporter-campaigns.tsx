import { useNavigation, useSubmit } from 'react-router';
import { screenTitle } from '$lib/admin/screen-title';
import { WRITE_FAILED } from '$lib/admin/settings/settings-card';
import { SettingsScreen } from '$lib/admin/settings/settings-screen';
import { SupporterCampaignsForm } from '$lib/admin/settings/supporter-campaigns-form';
import { formPress } from '$lib/admin/unreached';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import {
	setSupporterFundraisersEnabled,
	supporterFundraisersEnabled
} from '$lib/server/org/queries';
import { SUPPORTER_SETTING_FORM_ID, SUPPORTER_SETTING_INPUT } from '$lib/supporters/input';
import { database, staff } from '../context';
import type { Route } from './+types/_app.admin.settings_.supporter-campaigns';

// the first tab of Settings, which /admin/settings opens on. only the deployer's session reaches it:
// loader and action check it as ./_app.admin.settings_.mail.tsx does. the campaigns themselves are
// on the Campaigns screen, which any member opens.

const SCREEN_TITLE = 'Settings';

const SCREEN = '/admin/settings/supporter-campaigns';

/** what a member who opens this page reads: the error page draws it ($lib/error-state.tsx). */
const NOT_HERE = 'Only whoever set up this site can open Settings.';

const NO_PROFILE = 'Save the Organization page first, then turn supporter campaigns off.';

const SETTING_FORM = defineForm({ id: SUPPORTER_SETTING_FORM_ID, schema: SUPPORTER_SETTING_INPUT });

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	try {
		return { enabled: await supporterFundraisersEnabled(context.get(database)) };
	} catch (error) {
		console.error('reading the supporter campaigns setting failed:', error);
		loadFailed('Settings');
	}
}

/** saves whether supporters may start campaigns. a member is answered before the body is read. */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const body = await request.formData();
	submittedForm(body, [SUPPORTER_SETTING_FORM_ID]);
	const submission = parseForm(body, SETTING_FORM);
	if (!submission.ok) return invalid(400, submission.reject());

	let saved: Awaited<ReturnType<typeof setSupporterFundraisersEnabled>>;
	try {
		saved = await setSupporterFundraisersEnabled(context.get(database), submission.value.enabled);
	} catch (error) {
		console.error('saving the supporter campaigns setting failed:', error);
		return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
	}
	if (saved === 'no-profile') {
		return invalid(409, submission.reject({ formErrors: [NO_PROFILE] }));
	}
	return null;
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function SupporterCampaigns({ loaderData, actionData }: Route.ComponentProps) {
	const submit = useSubmit();
	const { formData } = useNavigation();
	const pendingEnabled =
		formData?.get(WHICH_FORM) === SUPPORTER_SETTING_FORM_ID
			? formData.get('enabled') === 'on'
			: undefined;

	function change(enabled: boolean) {
		const body = new FormData();
		body.set(WHICH_FORM, SUPPORTER_SETTING_FORM_ID);
		if (enabled) body.set('enabled', 'on');
		submit(body, { method: 'post', preventScrollReset: true, replace: true });
	}

	return (
		<SettingsScreen at={SCREEN}>
			<SupporterCampaignsForm
				enabled={loaderData.enabled}
				pendingEnabled={pendingEnabled}
				onChange={change}
				actionData={actionData}
			/>
		</SettingsScreen>
	);
}
