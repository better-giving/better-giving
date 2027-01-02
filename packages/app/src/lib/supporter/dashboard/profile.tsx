import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { getFormProps } from '@conform-to/react';
import { useId } from 'react';
import { Form } from 'react-router';
import { useAdminForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { NOT_SAVED, PROFILE_TITLE, type Refusal } from '../area/copy';
import { TextField } from '../area/field';
import { PROFILE_FORM } from '../area/forms';
import { PROFILE_PHOTO } from '../area/photo-crop';
import { PhotoField } from '../area/photo-field';
import { answered, boxOf, type FormResult } from '../area/supporter-form';
import { useFormPost } from '../area/use-form-post';
import { SaveRow } from './save-row';

// Edit profile: a supporter's name and photo, which show by every campaign of theirs, and the email
// they sign in with, which is not theirs to change here. a photo chosen is stored at once and shows
// nowhere until Save changes puts it on the profile.

/** the form the save posts, as the route's action parses it. */
const PROFILE = defineForm({ id: PROFILE_FORM.id, schema: PROFILE_FORM.schema });

/** where the photo and the name show, by how many campaigns the supporter has. */
const shownWhere = (campaigns: number): string =>
	campaigns === 0
		? 'If you start a campaign, your photo and name show on its page.'
		: campaigns === 1
			? 'Your photo and name show on your campaign’s public page.'
			: 'Your photo and name show on your campaigns’ public pages.';

export type EditProfileProps = {
	readonly profile: {
		readonly name: string;
		readonly email: string;
		readonly photoId: string | null;
	};
	readonly campaigns: number;
	readonly uploadUrl: string;
	readonly lastResult?: FormResult;
	/** the photo posted is refused: one no stored image carries, or another's. */
	readonly photoRefused?: Refusal | undefined;
	/** when the last save landed (ms since the epoch, the route's clock), or null. */
	readonly savedAt: number | null;
	readonly saving: boolean;
	/** the last save failed. */
	readonly saveRefused: boolean;
};

export function EditProfile({
	profile,
	campaigns,
	uploadUrl,
	lastResult,
	photoRefused,
	savedAt,
	saving,
	saveRefused
}: EditProfileProps) {
	const [form, fields] = useAdminForm(PROFILE, answered(PROFILE, lastResult), {
		defaultValue: { name: profile.name, photo_id: profile.photoId ?? '' }
	});
	const dirty = form.dirty;
	const post = useFormPost(saving, lastResult ?? savedAt ?? saveRefused);
	const formProps = getFormProps(form);
	const refusedId = useId();
	return (
		<div className="adm-ownprofile">
			<PageHeading title={PROFILE_TITLE} />
			<p className="adm-ownprofile__lead">{shownWhere(campaigns)}</p>
			<Form
				method="post"
				{...formProps}
				onSubmit={post.guarded(formProps.onSubmit)}
				aria-label={PROFILE_TITLE}
				className="ds-form-section"
			>
				<div className="ds-form-section-body">
					<PhotoField
						id={fields.photo_id.id}
						name={fields.photo_id.name}
						rule={PROFILE_PHOTO}
						photoId={profile.photoId}
						uploadUrl={uploadUrl}
						error={photoRefused}
						onProgress={post.onProgress}
					/>
					<TextField box={boxOf(fields.name)} label="Name" autoComplete="name" />
					<dl className="ds-field adm-ownfact">
						<dt className="ds-label">Email</dt>
						<dd>{profile.email}</dd>
					</dl>
				</div>
				<SaveRow
					dirty={dirty}
					savedAt={savedAt}
					saving={saving || post.waiting !== null}
					refused={saveRefused && !saving ? NOT_SAVED : undefined}
					refusedId={refusedId}
				/>
			</Form>
		</div>
	);
}
