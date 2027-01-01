import { ProgramPair, ShareMessage } from './page-fields';
import { Field } from '@better-giving/operator/components/forms/Field';
import { getFormProps } from '@conform-to/react';
import { useId, useState } from 'react';
import { useFetcher } from 'react-router';
import { FormGivingFields } from '../forms/giving-fields';
import { BannerPicker } from '../settings/banner-picker';
import type { Cropped } from '../settings/crop-image';
import { insertWhenValid, useAdminForm } from '../use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { BANNER_WIDTH_MIN } from '$lib/org/banner';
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
import { amountsChanged, programChanged, textsChanged } from './changed';
import { postPhoto, type UploadAnswer } from './photo-upload';
import {
	editableCard,
	SectionCard,
	usePhotoRefusal,
	useScreenAnswer,
	useSeeded
} from './section-card';

// the Donation page's section cards on its edit screen (../../../routes/_app.admin.donation-page.tsx),
// all but Videos (./videos-card.tsx): title, About us, Gift amounts, and Where a gift goes, which
// has no card round it. each posts its own form ($lib/page/edit-forms.ts) and its Save writes the
// page, which donors see at once ($lib/server/pages/section-saves.ts). the boxes are plain, so
// conform's own reading of them is compared with the seed as the save stores each (./changed.ts).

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

/** the page title, banner and share message. */
export const DonationPageGeneralCard = editableCard(DonationPageGeneralCardFields);

function DonationPageGeneralCardFields({ seed, version }: CardProps<DonationPageGeneralSeed>) {
	const answer = useScreenAnswer();
	const id = useId();
	const banner = useBanner(seed.banner);
	const bannerId = banner.photo?.imageId ?? '';
	const [form, fields] = useAdminForm(GENERAL, answer, { defaultValue: { ...seed.boxes } });
	return (
		<SectionCard
			form={getFormProps(form)}
			title="Title"
			titleHidden
			held={banner.busy}
			version={version}
			changed={
				textsChanged(seed.boxes, form.value ?? {}, [EDIT_BOXES.heading, EDIT_BOXES.shareMessage]) ||
				bannerId !== seed.boxes.banner_image_id
			}
		>
			<Field
				id={fields.heading.id}
				name={fields.heading.name}
				label="Title"
				hint="Shown over the donation box."
				defaultValue={seed.boxes.heading}
				error={firstError(form.allErrors, fields.heading.name)}
			/>
			<input type="hidden" name={fields.banner_image_id.name} value={bannerId} />
			<fieldset className="adm-fieldset adm-home-banner" aria-describedby={`${id}-banner-hint`}>
				<legend className="adm-fieldset__legend">Banner</legend>
				<p className="adm-hint" id={`${id}-banner-hint`}>
					At least {BANNER_WIDTH_MIN.toLocaleString('en-US')} pixels wide. Phones can trim the
					sides, so keep faces and words near the middle.
				</p>
				<BannerPicker
					noun="photo"
					src={banner.photo?.src}
					state={banner.state}
					onCropping={banner.onCropping}
					onCropped={banner.onCropped}
					onRemove={banner.onRemove}
				/>
			</fieldset>
			<ShareMessage
				field={fields.share_message}
				value={form.value?.share_message}
				campaign={false}
			/>
		</SectionCard>
	);
}

/**
 * the banner as the card holds it: a cropped photo stored as it is saved from the crop, and placed
 * or taken off the page only by the card's own Save. `busy` holds that Save from the crop to the end
 * of the upload, while the photo here is still the one being replaced.
 */
function useBanner(seeded: PlacedPhoto | null) {
	const upload = useFetcher<UploadAnswer>();
	const [photo, setPhoto] = useSeeded<PlacedPhoto | null>(seeded, () => seeded);
	const [refused, setRefused] = usePhotoRefusal(GENERAL, EDIT_BOXES.bannerImageId);
	const [cropping, setCropping] = useState(false);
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
		busy: cropping || uploading,
		state: uploading ? ('uploading' as const) : refused === null ? undefined : { refused },
		onCropping: setCropping,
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

/** About us: mission and vision. */
export const DonationPageAboutCard = editableCard(DonationPageAboutCardFields);

function DonationPageAboutCardFields({ seed, version }: CardProps<DonationPageAboutSeed>) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(ABOUT, answer, { defaultValue: { ...seed.boxes } });

	return (
		<SectionCard
			form={getFormProps(form)}
			title="About us"
			version={version}
			changed={textsChanged(seed.boxes, form.value ?? {}, [EDIT_BOXES.mission, EDIT_BOXES.vision])}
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
				placeholder="A world where giving costs the giver nothing extra."
				defaultValue={seed.boxes.vision}
				error={firstError(form.allErrors, fields.vision.name)}
			/>
		</SectionCard>
	);
}

/** Gift amounts: suggestions and the limits on what a donor may give. */
export const DonationPageGivingCard = editableCard(DonationPageGivingCardFields);

function DonationPageGivingCardFields({ seed, version }: CardProps<DonationPageGivingSeed>) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(GIVING, answer, {
		defaultValue: { ...seed.boxes, suggested_amounts: [...seed.boxes.suggested_amounts] }
	});
	const held = form.value ?? {};
	const boxes: Record<string, unknown> = { ...seed.boxes };
	const changed = amountsChanged(
		boxes,
		held,
		[EDIT_BOXES.minMinor, EDIT_BOXES.maxMinor, EDIT_BOXES.suggestedAmounts],
		seed.currency
	);
	return (
		<SectionCard form={getFormProps(form)} title="Gift amounts" version={version} changed={changed}>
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
				homePage
			/>
		</SectionCard>
	);
}

export const DonationPageSettingsCard = editableCard(DonationPageSettingsCardFields);

function DonationPageSettingsCardFields({ seed, version }: CardProps<DonationPageSettingsSeed>) {
	const [form, fields] = useAdminForm(SETTINGS, useScreenAnswer(), {
		defaultValue: { ...seed.boxes }
	});
	if (
		!seed.programs.length &&
		!seed.retired &&
		(seed.boxes.program_mode ?? 'none') === 'none' &&
		!fields.program_mode.errors?.length &&
		!fields.program_id.errors?.length
	) {
		return null;
	}
	const changed = programChanged(seed.boxes, form.value ?? {});
	return (
		<SectionCard
			form={getFormProps(form)}
			title="Donation box"
			bare
			version={version}
			changed={changed}
		>
			<ProgramPair
				mode={fields.program_mode}
				program={fields.program_id}
				programs={seed.programs}
				retired={seed.retired}
			/>
		</SectionCard>
	);
}
