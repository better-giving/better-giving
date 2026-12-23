import { useId } from 'react';
import {
	BANNER_HEIGHT_MIN,
	BANNER_RATIO,
	BANNER_WIDTH_MAX,
	BANNER_WIDTH_MIN
} from '$lib/org/banner';
import { imageSrc } from '$lib/page/image-src';
import { BannerPicker, type BannerPickerProps } from '../settings/banner-picker';

// a program's photo in the editor's own group: the banner's picker, so what is uploaded is the 4:1
// band the program's page draws.
//
// a new one is uploaded as soon as it is cropped, and Save changes writes it. so the id stands in a
// hidden box named `name` inside the program's form, empty while the program has no photo, and
// Remove clears it for Save changes to write.
//
// the hint states no file size, because a pick has no limit on one: it is cropped and resized in
// the browser before it is sent (../settings/crop-image.ts).

export type ProgramPhotoControlProps = {
	/** the photo's image id as the form holds it now; null for none. */
	readonly imageId: string | null;
	/** the hidden box the id is posted in with Save changes. */
	readonly name: string;
} & Pick<BannerPickerProps, 'state' | 'onCropping' | 'onCropped' | 'onRemove'>;

export function ProgramPhotoControl({
	imageId,
	name,
	state,
	onCropping,
	onCropped,
	onRemove
}: ProgramPhotoControlProps) {
	const hintId = `${useId()}-hint`;
	return (
		<fieldset className="adm-fieldset" aria-describedby={hintId}>
			<legend className="adm-fieldset__legend">
				Banner image of program<span className="adm-field__optional"> (optional)</span>
			</legend>
			<p className="adm-hint" id={hintId}>
				Valid types are: JPEG, PNG and WebP. Image should be at least {BANNER_WIDTH_MIN} x{' '}
				{BANNER_HEIGHT_MIN} pixels.
				<br />
				{BANNER_RATIO}:1, {BANNER_WIDTH_MAX} x {BANNER_WIDTH_MAX / BANNER_RATIO} pixels
				(recommended)
			</p>
			<BannerPicker
				src={imageId === null ? undefined : imageSrc(imageId)}
				state={state}
				onCropping={onCropping}
				onCropped={onCropped}
				onRemove={onRemove}
			/>
			<input type="hidden" name={name} value={imageId ?? ''} />
		</fieldset>
	);
}
