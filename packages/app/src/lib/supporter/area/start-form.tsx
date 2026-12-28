import { getFormProps } from '@conform-to/react';
import { type ReactNode, useCallback, useState } from 'react';
import { Form } from 'react-router';
import { useAdminForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { SUPPORTER_STORY_MAX } from '$lib/supporters/input';
import { StateCard } from './cards';
import { PHOTO_NOT_STORED, START_REFUSED, type StartRefusal } from './copy';
import { StoryField, TextField } from './field';
import { INTENT, INTENTS, PHOTO_FILE_FIELD, START_FORM } from './forms';
import { PhotoField } from './photo-field';
import { SupporterShell, type SupporterOrg } from './shell';
import { answered, boxOf, type FormResult } from './supporter-form';
import { usePressOnce } from './use-press-once';

// /fundraise: the form that starts a page, the boxes of its edit screen (./edit-form.tsx) with the
// starter's email, or, where the organisation has switched supporter campaigns off, the one card
// saying so with the way to give directly. a start posts `intent=start` to the route standing here,
// which answers a refused box through `lastResult` and a refusal of the whole post through
// `refused`. a starter has no session to upload with, so the cropped photo is a `PHOTO_FILE_FIELD`
// file part of the start itself.

/** Create campaign, as the route's action parses it. */
const START = defineForm({ id: START_FORM.id, schema: START_FORM.schema });

export type StartFundraiserProps = {
	readonly org: SupporterOrg;
	/** whether the organisation takes new supporter campaigns (`supporterFundraisersEnabled`). */
	readonly open: boolean;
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
	const { org, open, donateHref } = props;
	return (
		<SupporterShell org={org}>
			{open ? (
				<StartLayout {...props} />
			) : (
				<div className="sa-narrow">
					<StateCard
						heading="h1"
						title="You can’t start a campaign right now"
						action={
							<a className="ds-btn ds-btn-primary" href={donateHref}>
								Donate to {org.name}
							</a>
						}
					/>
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
	const [form, fields] = useAdminForm(START, answered(START, lastResult));
	const [photoWorking, setPhotoWorking] = useState(false);
	const onPhotoWorking = useCallback((working: boolean) => setPhotoWorking(working), []);
	// a second post would re-spend the single-use spam answer, and its refusal would be drawn over
	// the first post's way on to Check your email.
	const press = usePressOnce(sending, lastResult ?? refused);
	/* each answer refusing the photo puts the photo box back to empty, under its refusal: the crop
	   it holds is the one refused, and posted again it would be refused again. an answer about
	   anything else leaves the crop where it is. */
	const [photoRefusals, setPhotoRefusals] = useState({ answer: lastResult, count: 0 });
	if (refused === 'photo_missing' && photoRefusals.answer !== lastResult) {
		setPhotoRefusals({ answer: lastResult, count: photoRefusals.count + 1 });
	}
	const refusal =
		refused === undefined || refused === null || refused === 'photo_missing'
			? form.errors?.[0]
			: START_REFUSED[refused];
	const refusalId = `${form.id}-refused`;
	const formProps = getFormProps(form);
	return (
		<>
			<div className="sa-head sa-wide">
				<h1 className="sa-h1" id={`${form.id}-heading`}>
					Start a campaign
				</h1>
				<p className="sa-quiet">
					Already started one? <a href={signInHref}>Get a sign-in link</a>
				</p>
			</div>
			<Form
				method="post"
				encType="multipart/form-data"
				{...formProps}
				onSubmit={(event) => {
					// a second press while the first is out, or a submit before the crop is in, sends nothing.
					if (photoWorking || !press.claim()) {
						event.preventDefault();
						return;
					}
					formProps.onSubmit(event);
					if (event.defaultPrevented) press.release();
				}}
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
				<TextField box={boxOf(fields.title)} label="Campaign name" />
				<StoryField
					box={boxOf(fields.story)}
					label="Story"
					placeholder="The story of this campaign"
					max={SUPPORTER_STORY_MAX}
				/>
				<PhotoField
					key={photoRefusals.count}
					id={`${form.id}-photo`}
					name={PHOTO_FILE_FIELD}
					photoId={null}
					error={refused === 'photo_missing' ? PHOTO_NOT_STORED : undefined}
					onWorking={onPhotoWorking}
				/>
				<TextField
					box={boxOf(fields.goal)}
					label="Amount to raise"
					prefix="$"
					inputMode="decimal"
				/>
				{challenge}
				<div className="sa-foot">
					<p className="sa-quiet">
						Your page stays hidden until you publish it from the link we email you. {org.name} can
						see your email. Donors can’t.
					</p>
					{refusal === undefined ? null : (
						<p className="sa-refused" id={refusalId} role="alert">
							{refusal}
						</p>
					)}
					<div className="sa-press">
						<button
							type="submit"
							className="ds-btn ds-btn-primary"
							aria-busy={sending || undefined}
							aria-describedby={refusal === undefined ? undefined : refusalId}
						>
							{sending ? 'Creating your campaign…' : 'Create campaign'}
						</button>
						<p className="sa-quiet" role="status">
							{sending ? 'Keep this tab open. It takes a few seconds.' : null}
						</p>
					</div>
				</div>
			</Form>
		</>
	);
}
