import { getFormProps } from '@conform-to/react';
import type { ReactNode } from 'react';
import { Form } from 'react-router';
import { useAdminForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { CampaignBoxes } from './campaign-boxes';
import { Mark } from '@better-giving/operator/components/status/Mark';
import {
	CREATE_CAMPAIGN,
	PHOTO_NOT_STORED,
	START_SENDING,
	type StartRefusal,
	startNote,
	startRefusal
} from './copy';
import { TextField } from './field';
import { INTENT, INTENTS, PHOTO_FILE_FIELD, START_FORM } from './forms';
import { GoalField, useGoalMode } from './goal-field';
import { SupporterShell, type SupporterOrg } from './shell';
import { answered, boxOf, type FormResult } from './supporter-form';
import { useFormPost } from './use-form-post';
import { usePhotoRefusals } from './use-photo-refusals';

// /fundraise: the form that starts a page, the boxes that edit one (./campaign-boxes.tsx) with the
// starter's name and email, or, while `held` says why none can start, the one card saying so with the
// way to give directly. a start posts `intent=start` to the route standing
// here, which answers a refused box through `lastResult` and a refusal of the whole post through
// `refused`. a starter has no session to upload with, so the cropped photo is a `PHOTO_FILE_FIELD`
// file part of the start itself.

/** Create campaign, as the route's action parses it. */
const START = defineForm({ id: START_FORM.id, schema: START_FORM.schema });

export type StartFundraiserProps = {
	readonly org: SupporterOrg;
	/** whether a new campaign can start now (`startHeld` in $lib/server/supporters/review-views.ts). */
	readonly open: boolean;
	readonly held?: string | null;
	/** the organisation has supporter campaigns switched off, so nothing here comes back by waiting. */
	readonly off?: boolean;
	/** where the off card's one way on goes: the organisation's donation page. */
	readonly donateHref: string;
	/** "Get a sign-in link". */
	readonly signInHref: string;
	/** the form's own result from a refused post. */
	readonly lastResult?: FormResult;
	/** why the last post was refused as a whole (`StartResult` in $lib/server/supporters/start.ts). */
	readonly refused?: StartRefusal | null | undefined;
	/** while the post is in flight. */
	readonly sending: boolean;
	/** the spam check the route mounts (Turnstile or ALTCHA), drawn just above the press. */
	readonly challenge?: ReactNode;
};

export function StartFundraiser(props: StartFundraiserProps) {
	const { org, open, off = false, donateHref } = props;
	return (
		<SupporterShell org={org}>
			{open ? (
				<StartLayout {...props} />
			) : (
				<div className="sa-narrow sa-confirm">
					{!off && <Mark name="clock" size="lg" />}
					<h1 className="sa-h1-sm">
						{off
							? `${org.name} isn’t accepting new supporter campaigns`
							: 'New supporter campaigns are paused for now'}
					</h1>
					<p>
						{off
							? 'You can still give directly to support their work.'
							: `${props.held} Check back later, or give directly to support their work.`}
					</p>
					<div>
						<a className="ds-btn ds-btn-primary" href={donateHref}>
							Donate to {org.name}
						</a>
					</div>
				</div>
			)}
		</SupporterShell>
	);
}

function StartLayout({
	org,
	signInHref,
	lastResult,
	refused,
	sending,
	challenge
}: StartFundraiserProps) {
	const [form, fields] = useAdminForm(START, answered(START, lastResult), {
		defaultValue: { goal_mode: 'none', goal: '' }
	});
	const [goalMode, setGoalMode] = useGoalMode(form.id, fields.goal_mode, 'none');
	// a second post would re-spend the single-use spam answer, and its refusal would be drawn over
	// the first post's way on to Check your email.
	const post = useFormPost(sending, lastResult ?? refused);
	const photoRefusals = usePhotoRefusals(refused === 'photo_missing', lastResult);
	const busy = sending || post.waiting !== null;
	const refusal = startRefusal(refused, form.errors);
	const refusalId = `${form.id}-refused`;
	const formProps = getFormProps(form);
	return (
		<>
			<div className="sa-head sa-wide">
				<h1 className="sa-h1" id={`${form.id}-heading`}>
					{CREATE_CAMPAIGN}
				</h1>
				<p className="sa-quiet">
					Already started one? <a href={signInHref}>Get a sign-in link</a>
				</p>
			</div>
			<Form
				method="post"
				encType="multipart/form-data"
				{...formProps}
				onSubmit={post.guarded(formProps.onSubmit)}
				aria-labelledby={`${form.id}-heading`}
				className="sa-plane sa-form sa-wide"
			>
				<input type="hidden" name={INTENT} value={INTENTS.start} />
				<TextField box={boxOf(fields.name)} label="Your name" autoComplete="name" />
				<TextField
					box={boxOf(fields.email)}
					label="Email"
					type="email"
					autoComplete="email"
					placeholder="maya@example.org"
				/>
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
						<GoalField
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
				<div className="sa-foot">
					<p className="sa-quiet">{startNote(org.name)}</p>
					{refusal === undefined ? null : (
						<p className="sa-refused" id={refusalId} role="alert">
							{refusal}
						</p>
					)}
					<div className="sa-press">
						<button
							type="submit"
							className="ds-btn ds-btn-primary"
							aria-busy={busy || undefined}
							aria-describedby={refusal === undefined ? undefined : refusalId}
						>
							{CREATE_CAMPAIGN}
						</button>
						<p className="sa-quiet" role="status">
							{sending ? START_SENDING : null}
						</p>
					</div>
				</div>
			</Form>
		</>
	);
}
