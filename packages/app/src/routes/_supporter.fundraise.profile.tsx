import { data, href } from 'react-router';
import { defineForm } from '$lib/forms/definition';
import { PHOTO_NOT_STORED, PROFILE_TITLE } from '$lib/supporter/area/copy';
import { INTENTS, PROFILE_FORM } from '$lib/supporter/area/forms';
import { usePosting } from '$lib/supporter/area/use-posting';
import { EditProfile } from '$lib/supporter/dashboard/profile';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { invalid, parseForm } from '$lib/server/conform';
import { signedInSupporter } from '$lib/server/supporters/area';
import { countOwnFundraisers } from '$lib/server/supporters/pages';
import { editOwnProfile } from '$lib/server/supporters/profile';
import { database } from '../context';
import type { Route } from './+types/_supporter.fundraise.profile';

// Edit profile: the signed-in supporter's own name and photo, theirs by their session and never by
// an id in the address. a photo is stored by ./fundraise.photo.ts as it is chosen, and the save
// names it.

/** the screen's form as the action parses it: the one `EditProfile` mounts. */
const PROFILE = defineForm({ id: PROFILE_FORM.id, schema: PROFILE_FORM.schema });

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { supporterId, name, email, photoId } = await signedInSupporter(db, request);
	return {
		profile: { name, email, photoId },
		campaigns: await countOwnFundraisers(db, supporterId)
	};
}

/** one supporter's own profile, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export async function action({ context, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { supporterId } = await signedInSupporter(db, request);
	const submission = parseForm(await request.formData(), PROFILE);
	if (!submission.ok) return invalid(400, submission.reject(), { photoRefused: undefined });
	let outcome: Awaited<ReturnType<typeof editOwnProfile>>;
	try {
		outcome = await editOwnProfile(db, supporterId, submission.value);
	} catch (e) {
		console.error(`saving supporter ${supporterId}'s profile failed:`, e);
		return data({ failed: true as const }, 500);
	}
	return outcome === 'saved'
		? { savedAt: Date.now() }
		: invalid(400, submission.reject(), { photoRefused: PHOTO_NOT_STORED });
}

export function meta(): Route.MetaDescriptors {
	return [{ title: PROFILE_TITLE }];
}

export default function ProfileRoute({ loaderData, actionData }: Route.ComponentProps) {
	const refused = actionData !== undefined && 'form' in actionData ? actionData : null;
	return (
		<EditProfile
			{...loaderData}
			uploadUrl={`${href('/fundraise/photo')}?for=profile`}
			lastResult={refused?.form.result}
			photoRefused={refused?.photoRefused}
			savedAt={actionData !== undefined && 'savedAt' in actionData ? actionData.savedAt : null}
			saving={usePosting(INTENTS.save)}
			saveRefused={actionData !== undefined && 'failed' in actionData}
		/>
	);
}
