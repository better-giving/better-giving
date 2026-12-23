import { CheckboxGroup } from '@better-giving/operator/components/forms/CheckboxGroup';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { getFormProps } from '@conform-to/react';
import { useId, useState } from 'react';
import { useFetcher } from 'react-router';
import { FormGivingFields } from '../forms/giving-fields';
import { FormProgramFields } from '../forms/program-fields';
import { BannerPicker } from '../settings/banner-picker';
import type { Cropped } from '../settings/crop-image';
import { insertWhenValid, useAdminForm } from '../use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { BANNER_WIDTH_MIN } from '$lib/org/banner';
import { SHARE_MESSAGE_MAX } from '$lib/page/catalog';
import {
	DONATION_PAGE_ABOUT_INPUT,
	DONATION_PAGE_GENERAL_INPUT,
	DONATION_PAGE_GIVING_INPUT,
	DONATION_PAGE_SETTINGS_INPUT,
	type DonationPageAboutSeed,
	type DonationPageGeneralSeed,
	type DonationPageGivingSeed,
	type DonationPageSettingsSeed,
	EDIT_BOXES,
	EDIT_FORMS,
	type PlacedPhoto
} from '$lib/page/edit-forms';
import { imageSrc } from '$lib/page/image-src';
import { SWITCH_LABELS } from '$lib/page/settings-form';
import { amountsChanged, programChanged, textsChanged, ticksChanged } from './changed';
import { postPhoto, type UploadAnswer } from './photo-upload';
import { SectionCard, useScreenAnswer, useSeeded } from './section-card';

// the Donation page's section cards on its edit screen (../../../routes/_app.admin.donation-page.tsx),
// all but Videos (./videos-card.tsx): General, About us, Donation settings, Settings. each posts its
// own form ($lib/page/edit-forms.ts) and its Save writes the draft alone, as a campaign's cards do
// (./campaign-cards.tsx). the boxes are plain, so conform's own reading of them is compared with the
// seed as the save stores each (./changed.ts).

const GENERAL = defineForm({
	id: EDIT_FORMS.donationPageGeneral,
	schema: DONATION_PAGE_GENERAL_INPUT
});
const ABOUT = defineForm({
	id: EDIT_FORMS.donationPageAbout,
	schema: DONATION_PAGE_ABOUT_INPUT
});
const GIVING = defineForm({
	id: EDIT_FORMS.donationPageGiving,
	schema: DONATION_PAGE_GIVING_INPUT
});
const SETTINGS = defineForm({
	id: EDIT_FORMS.donationPageSettings,
	schema: DONATION_PAGE_SETTINGS_INPUT
});

type CardProps<Seed> = { readonly seed: Seed; readonly version: number };

const firstError = (errors: Record<string, string[] | undefined> | undefined, name: string) =>
	errors?.[name]?.[0];

/** General: the page's title, which stands over the donation box at `/`; blank for none. */
export function DonationPageGeneralCard({ seed, version }: CardProps<DonationPageGeneralSeed>) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(GENERAL, answer, { defaultValue: { ...seed.boxes } });
	return (
		<SectionCard
			form={getFormProps(form)}
			title="General"
			saveName="general"
			version={version}
			changed={textsChanged(seed.boxes, form.value ?? {}, [EDIT_BOXES.heading])}
		>
			<Field
				id={fields.heading.id}
				name={fields.heading.name}
				label="Title"
				optional
				hint="Shown over the donation box. Left empty, the box has no title."
				defaultValue={seed.boxes.heading}
				error={firstError(form.allErrors, fields.heading.name)}
			/>
		</SectionCard>
	);
}

/**
 * the banner as the card holds it: a cropped photo stored as it is saved from the crop, and placed
 * or taken off the page only by the card's own Save.
 */
function useBanner(seeded: PlacedPhoto | null) {
	const upload = useFetcher<UploadAnswer>();
	const [photo, setPhoto] = useSeeded<PlacedPhoto | null>(seeded, () => seeded);
	const [refused, setRefused] = useState<string | null>(null);
	const [landed, setLanded] = useState(upload.data);
	if (upload.data !== landed) {
		setLanded(upload.data);
		if (upload.data !== undefined && 'error' in upload.data) {
			setRefused(
				upload.data.reason === 'failed'
					? 'That didn’t go through. Choose the banner again.'
					: upload.data.error
			);
		} else if (upload.data !== undefined) {
			setPhoto({ imageId: upload.data.id, src: imageSrc(upload.data.id) });
		}
	}
	const uploading = upload.state !== 'idle';
	return {
		photo,
		uploading,
		state: uploading ? ('uploading' as const) : refused === null ? undefined : { refused },
		onCropped: (result: Cropped) => {
			if (!result.ok) {
				setRefused(result.refused);
				return;
			}
			setRefused(null);
			postPhoto(upload, result.blob);
		},
		onRemove: () => {
			setRefused(null);
			setPhoto(null);
		}
	};
}

/** About us: what `/` says of the organization under that heading, and the banner over the page. */
export function DonationPageAboutCard({ seed, version }: CardProps<DonationPageAboutSeed>) {
	const id = useId();
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(ABOUT, answer, { defaultValue: { ...seed.boxes } });
	const banner = useBanner(seed.banner);
	const bannerId = banner.photo?.imageId ?? '';
	const bannerError = firstError(form.allErrors, fields.banner_image_id.name);
	return (
		<SectionCard
			form={getFormProps(form)}
			title="About us"
			saveName="about us"
			version={version}
			changed={
				textsChanged(seed.boxes, form.value ?? {}, [EDIT_BOXES.mission, EDIT_BOXES.vision]) ||
				bannerId !== seed.boxes.banner_image_id
			}
			held={banner.uploading}
		>
			<Field
				id={fields.mission.id}
				name={fields.mission.name}
				as="textarea"
				label="Mission"
				placeholder="Help every nonprofit take gifts on forms it owns."
				defaultValue={seed.boxes.mission}
				error={firstError(form.allErrors, fields.mission.name)}
			/>
			<Field
				id={fields.vision.id}
				name={fields.vision.name}
				as="textarea"
				label="Vision"
				optional
				placeholder="A world where giving costs the giver nothing extra."
				defaultValue={seed.boxes.vision}
				error={firstError(form.allErrors, fields.vision.name)}
			/>
			<input type="hidden" name={fields.banner_image_id.name} value={bannerId} />
			<fieldset className="adm-fieldset" aria-describedby={`${id}-banner-hint`}>
				<legend className="adm-fieldset__legend">Banner</legend>
				<p className="adm-hint" id={`${id}-banner-hint`}>
					The wide picture across the top of your donation page. At least {BANNER_WIDTH_MIN} pixels
					wide, as a PNG, JPEG or WebP. Keep faces and words in the middle: a phone shows the middle
					3 to 1.
				</p>
				<BannerPicker
					src={banner.photo?.src}
					state={banner.state}
					onCropped={banner.onCropped}
					onRemove={banner.onRemove}
				/>
				{bannerError === undefined ? null : (
					<FieldMessage id={`${id}-banner-err`}>{bannerError}</FieldMessage>
				)}
			</fieldset>
		</SectionCard>
	);
}

/** Donation settings: where a gift goes, and what a donor may give, suggested amounts included. */
export function DonationPageGivingCard({ seed, version }: CardProps<DonationPageGivingSeed>) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(GIVING, answer, {
		defaultValue: { ...seed.boxes, suggested_amounts: [...seed.boxes.suggested_amounts] }
	});
	const held = form.value ?? {};
	const boxes: Record<string, unknown> = { ...seed.boxes };
	const changed =
		programChanged(boxes, held) ||
		amountsChanged(
			boxes,
			held,
			[EDIT_BOXES.minMinor, EDIT_BOXES.maxMinor, EDIT_BOXES.suggestedAmounts],
			seed.currency
		);
	return (
		<SectionCard
			form={getFormProps(form)}
			title="Donation settings"
			saveName="donation settings"
			version={version}
			changed={changed}
		>
			<FormProgramFields
				boxes={{ program_mode: fields.program_mode, program_id: fields.program_id }}
				programs={seed.programs}
				retired={seed.retired}
				heading="h3"
			/>
			<FormGivingFields
				boxes={{ min_minor: fields.min_minor, max_minor: fields.max_minor }}
				amounts={{
					id: fields.suggested_amounts.id,
					errors: fields.suggested_amounts.errors,
					rows: fields.suggested_amounts.getFieldList(),
					add: insertWhenValid(form, GIVING, fields.suggested_amounts.name),
					remove: (index) =>
						form.remove.getButtonProps({ name: fields.suggested_amounts.name, index })
				}}
				currency={seed.currency}
				heading="h3"
			/>
		</SectionCard>
	);
}

const MONTHLY_UNOFFERED =
	'Monthly giving is off until a connected payment account can collect recurring gifts.';

/** Settings: how the donation box opens, and the share message. */
export function DonationPageSettingsCard({ seed, version }: CardProps<DonationPageSettingsSeed>) {
	const id = useId();
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(SETTINGS, answer, { defaultValue: { ...seed.boxes } });
	const held = form.value ?? {};
	const boxes: Record<string, unknown> = { ...seed.boxes };
	const changed =
		ticksChanged(boxes, held, [EDIT_BOXES.openOnMonthly, EDIT_BOXES.dedicationOn]) ||
		textsChanged(boxes, held, [EDIT_BOXES.shareMessage]);
	const shareCount = typeof held.share_message === 'string' ? held.share_message.trim().length : 0;
	return (
		<SectionCard
			form={getFormProps(form)}
			title="Settings"
			saveName="settings"
			version={version}
			changed={changed}
		>
			<h3>How the donation box opens</h3>
			<CheckboxGroup
				id={`${id}-opens`}
				items={[
					{
						id: fields.open_on_monthly.id,
						name: fields.open_on_monthly.name,
						label: SWITCH_LABELS.open_on_monthly,
						defaultChecked: fields.open_on_monthly.defaultChecked,
						note: seed.monthlyOffered ? undefined : MONTHLY_UNOFFERED
					},
					{
						id: fields.dedication_on.id,
						name: fields.dedication_on.name,
						label: SWITCH_LABELS.dedication_on,
						defaultChecked: fields.dedication_on.defaultChecked
					}
				]}
			/>
			<div className="adm-stack adm-stack--tight">
				<Field
					id={fields.share_message.id}
					name={fields.share_message.name}
					as="textarea"
					label="Share message"
					optional
					hint="What a donor’s post says when they share the page. Left empty, it says the page’s title."
					defaultValue={seed.boxes.share_message}
					aria-describedby={`${id}-share-count`}
					error={firstError(form.allErrors, fields.share_message.name)}
				/>
				<p className="adm-hint adm-num" id={`${id}-share-count`}>
					{shareCount}/{SHARE_MESSAGE_MAX}
				</p>
			</div>
		</SectionCard>
	);
}
