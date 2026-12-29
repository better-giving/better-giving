import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { getFormProps } from '@conform-to/react';
import type { ReactNode } from 'react';
import { Form } from 'react-router';
import { RouterLink } from '$lib/admin/router-link';
import { useAdminForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { CampaignBoxes } from '../area/campaign-boxes';
import {
	CAMPAIGNS_TITLE,
	CREATE_CAMPAIGN,
	PHOTO_NOT_STORED,
	START_SENDING,
	type StartRefusal,
	startNote,
	startRefusal
} from '../area/copy';
import { INTENT, INTENTS, NEXT_START_FORM, PHOTO_FILE_FIELD } from '../area/forms';
import { useGoalMode } from '../area/goal-field';
import { answered, boxOf, type FormResult } from '../area/supporter-form';
import { useFormPost } from '../area/use-form-post';
import { usePhotoRefusals } from '../area/use-photo-refusals';
import { DashboardGoalField } from './goal-field';

// Create campaign for a supporter already signed in: the public start's boxes
// (../area/start-form.tsx) without a name and an email, which are the session's. it is answered as
// that start is, and its page is published from the link mailed to them or from Edit campaign.

/** the form the press posts, as the route's action parses it. */
const START = defineForm({ id: NEXT_START_FORM.id, schema: NEXT_START_FORM.schema });

export function NextCampaign({
	orgName,
	listHref,
	here,
	lastResult,
	refused,
	sending,
	challenge
}: {
	readonly orgName: string;
	readonly listHref: string;
	/** this screen's own address, the trail's last. */
	readonly here: string;
	readonly lastResult?: FormResult;
	/** why the last post was refused as a whole (`StartResult` in $lib/server/supporters/start.ts). */
	readonly refused?: StartRefusal | null | undefined;
	readonly sending: boolean;
	/** the spam check the route mounts, drawn just above the press. */
	readonly challenge: ReactNode;
}) {
	const [form, fields] = useAdminForm(START, answered(START, lastResult), {
		defaultValue: { goal_mode: 'none', goal: '' }
	});
	const [goalMode, setGoalMode] = useGoalMode(form.id, fields.goal_mode, 'none', lastResult);
	const post = useFormPost(sending, lastResult ?? refused);
	const photoRefusals = usePhotoRefusals(refused === 'photo_missing', lastResult);
	const refusal = startRefusal(refused, form.errors);
	const refusalId = `${form.id}-refused`;
	const formProps = getFormProps(form);
	return (
		<div className="adm-ownedit">
			<PageHeading
				title={CREATE_CAMPAIGN}
				crumbs={[
					{ href: listHref, label: CAMPAIGNS_TITLE },
					{ href: here, label: CREATE_CAMPAIGN }
				]}
				link={RouterLink}
			/>
			<Form
				method="post"
				encType="multipart/form-data"
				{...formProps}
				onSubmit={post.guarded(formProps.onSubmit)}
				aria-label={CREATE_CAMPAIGN}
				className="ds-form-section"
			>
				<div className="ds-form-section-body">
					<input type="hidden" name={INTENT} value={INTENTS.start} />
					<CampaignBoxes
						title={boxOf(fields.title)}
						story={boxOf(fields.story)}
						photo={{
							id: `${form.id}-photo`,
							name: PHOTO_FILE_FIELD,
							photoId: null,
							error: refused === 'photo_missing' ? PHOTO_NOT_STORED : undefined,
							onProgress: post.onProgress
						}}
						photoKey={photoRefusals}
						goalField={
							<DashboardGoalField
								id={fields.goal_mode.id}
								name={fields.goal_mode.name}
								mode={goalMode}
								onModeChange={setGoalMode}
								goal={boxOf(fields.goal)}
								error={boxOf(fields.goal_mode).error}
							/>
						}
						endDate={boxOf(fields.end_date)}
						timeZoneName={fields.time_zone.name}
					/>
					{challenge}
				</div>
				<div className="adm-ownsave">
					<p className="adm-ownsave__note">{startNote(orgName)}</p>
					{refusal === undefined ? null : (
						<p className="ds-block-note ds-block-note-error" id={refusalId} role="alert">
							{refusal}
						</p>
					)}
					<div className="ds-form-section-actions">
						<button
							type="submit"
							className="ds-btn ds-btn-primary adm-btn"
							aria-busy={sending || post.waiting !== null || undefined}
							aria-describedby={refusal === undefined ? undefined : refusalId}
						>
							{sending ? START_SENDING.press : CREATE_CAMPAIGN}
						</button>
					</div>
					<p className="adm-ownsave__note" role="status">
						{sending ? START_SENDING.note : null}
					</p>
				</div>
			</Form>
		</div>
	);
}
