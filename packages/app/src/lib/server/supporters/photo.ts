import { photoTooNarrow, sentence } from '../../supporter/area/copy';
import { PHOTO_WIDTH_MIN, PROFILE_PHOTO_MAX } from '../../supporter/area/photo-crop';
import type { Db } from '../db/client';
import { checkPostedPhoto, type PostedPhoto } from '../images/intake';

/**
 * a supporter's page photo as posted, held to the photo intake's rule (../images/intake.ts) and to a
 * page photo's width (`PHOTO_WIDTH_MIN`), with the statements storing it: the rule
 * src/routes/fundraise.photo.ts and a start (./start.ts) both hold a supporter's photo to.
 */
export async function checkSupporterPhoto(
	db: Db,
	file: FormDataEntryValue | null,
	name: string
): Promise<PostedPhoto> {
	const photo = await checkPostedPhoto(db, file, name);
	if (photo.ok && photo.width < PHOTO_WIDTH_MIN) {
		const error = sentence(photoTooNarrow(photo.width, PHOTO_WIDTH_MIN));
		return { ok: false, refusal: 'refused', error };
	}
	return photo;
}

/**
 * a supporter's own photo as posted: the same intake, and the square the crop on their profile
 * makes, at most `PROFILE_PHOTO_MAX` a side.
 */
export async function checkProfilePhoto(
	db: Db,
	file: FormDataEntryValue | null,
	name: string
): Promise<PostedPhoto> {
	const photo = await checkPostedPhoto(db, file, name);
	if (photo.ok && (photo.width !== photo.height || photo.width > PROFILE_PHOTO_MAX)) {
		return {
			ok: false,
			refusal: 'refused',
			error: `A profile photo is a square of at most ${PROFILE_PHOTO_MAX} pixels.`
		};
	}
	return photo;
}
