import { photoTooNarrow, photoTooShort, type Refusal } from './copy';

// the two photos a supporter gives, as rules: what each is cut to, how large the image it is cut
// from has to be, and the size the cut is kept at. the server holds a posted photo to the same
// widths ($lib/server/supporters/photo.ts).

export type PhotoRule = {
	/** width over height of what is kept. */
	readonly aspect: number;
	/** whether it is drawn as a circle. */
	readonly round: boolean;
	/** the smallest image taken, in its own pixels. */
	readonly widthMin: number;
	readonly heightMin: number;
	/** the widths what is kept is drawn between, whatever part of the image it is cut from. */
	readonly keptMin: number;
	readonly keptMax: number;
};

/** the narrowest campaign photo kept, in the photo's own pixels. */
export const PHOTO_WIDTH_MIN = 1200;

/** the photo across the top of a campaign's page: 16:9. */
export const CAMPAIGN_PHOTO: PhotoRule = {
	aspect: 16 / 9,
	round: false,
	widthMin: PHOTO_WIDTH_MIN,
	heightMin: Math.ceil((PHOTO_WIDTH_MIN * 9) / 16),
	keptMin: PHOTO_WIDTH_MIN,
	keptMax: 1600
};

/** the widest a supporter's own photo is kept: twice the largest circle it is drawn in, 192px. */
export const PROFILE_PHOTO_MAX = 384;

/** a supporter's own photo: a square, drawn as a circle. a small cut is kept as small as it is. */
export const PROFILE_PHOTO: PhotoRule = {
	aspect: 1,
	round: true,
	widthMin: 192,
	heightMin: 192,
	keptMin: 1,
	keptMax: PROFILE_PHOTO_MAX
};

/** why an image of `width` × `height` is turned down before it is cropped, or null. */
export function photoSourceRefusal(rule: PhotoRule, width: number, height: number): Refusal | null {
	if (width < rule.widthMin) return photoTooNarrow(width, rule.widthMin);
	if (height < rule.heightMin) return photoTooShort(height, rule.heightMin);
	return null;
}

/**
 * the size a cut `width` pixels wide is kept at. a campaign's photo is drawn up to its narrowest
 * where the cut is smaller, since the crop's frame can take any part of an image large enough.
 */
export function keptSize(rule: PhotoRule, width: number): { width: number; height: number } {
	const kept = Math.round(Math.min(Math.max(width, rule.keptMin), rule.keptMax));
	return { width: kept, height: Math.max(1, Math.round(kept / rule.aspect)) };
}
