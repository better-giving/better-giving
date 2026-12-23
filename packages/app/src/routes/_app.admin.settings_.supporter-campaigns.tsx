import { data } from 'react-router';
import { useLandedToast } from '$lib/admin/landed-toast';
import { savedSection } from '$lib/admin/saved-section';
import { screenTitle } from '$lib/admin/screen-title';
import { WRITE_FAILED } from '$lib/admin/settings/settings-card';
import { SettingsScreen } from '$lib/admin/settings/settings-screen';
import { SupporterCampaignsForm } from '$lib/admin/settings/supporter-campaigns-form';
import { formPress } from '$lib/admin/unreached';
import { defineForm } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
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

const NOT_HERE =
	`No page at ${SCREEN} for a member’s session. Whether supporters may start campaigns is the ` +
	'deployer’s: sign in with `ADMIN_PASSWORD` at /login.';

const SECTION = 'supporter-campaigns';

const NO_PROFILE = 'Save the Organization section first, then turn supporter campaigns off.';

const SETTING_FORM = defineForm({ id: SUPPORTER_SETTING_FORM_ID, schema: SUPPORTER_SETTING_INPUT });

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	let enabled: boolean;
	try {
		enabled = await supporterFundraisersEnabled(context.get(database));
	} catch (error) {
		console.error('reading the supporter campaigns setting failed:', error);
		loadFailed('Settings');
	}

	const landed = await takeFlash(request, SAVED_FLASH);
	return data(
		{ enabled, saved: savedSection(landed?.marker ?? null, [SECTION] as const) },
		landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } }
	);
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
	return redirectWithFlash(request, SAVED_FLASH, SCREEN, SECTION);
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function SupporterCampaigns({ loaderData, actionData }: Route.ComponentProps) {
	const { enabled, saved } = loaderData;
	useLandedToast(loaderData, saved === null ? null : 'Settings updated');
	return (
		<SettingsScreen at={SCREEN}>
			<SupporterCampaignsForm enabled={enabled} actionData={actionData} />
		</SettingsScreen>
	);
}
