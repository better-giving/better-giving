import { describe, expect, it } from 'vitest';
import { sentence } from './copy';
import {
	CAMPAIGN_PHOTO,
	keptSize,
	PHOTO_WIDTH_MIN,
	PROFILE_PHOTO,
	PROFILE_PHOTO_MAX,
	photoSourceRefusal
} from './photo-crop';

const refusal = (...at: Parameters<typeof photoSourceRefusal>) => {
	const refused = photoSourceRefusal(...at);
	return refused && sentence(refused);
};

describe('a campaign’s photo', () => {
	it('is turned down narrower or shorter than the smallest cut', () => {
		expect(refusal(CAMPAIGN_PHOTO, 640, 480)).toBe(
			'That image is only 640 pixels wide. A photo needs at least 1200. Choose a larger one.'
		);
		expect(refusal(CAMPAIGN_PHOTO, 1600, 600)).toBe(
			'That image is only 600 pixels tall. A photo needs at least 675. Choose a taller one.'
		);
		expect(refusal(CAMPAIGN_PHOTO, 1200, 675)).toBeNull();
	});

	it('is kept sixteen to nine, and never narrower than the server takes', () => {
		expect(keptSize(CAMPAIGN_PHOTO, 400)).toEqual({ width: PHOTO_WIDTH_MIN, height: 675 });
		expect(keptSize(CAMPAIGN_PHOTO, 1280)).toEqual({ width: 1280, height: 720 });
		expect(keptSize(CAMPAIGN_PHOTO, 4000)).toEqual({ width: 1600, height: 900 });
	});
});

describe('a supporter’s own photo', () => {
	it('is turned down smaller than the largest circle it is drawn in', () => {
		expect(refusal(PROFILE_PHOTO, 120, 400)).toBe(
			'That image is only 120 pixels wide. A photo needs at least 192. Choose a larger one.'
		);
		expect(refusal(PROFILE_PHOTO, 400, 120)).toBe(
			'That image is only 120 pixels tall. A photo needs at least 192. Choose a taller one.'
		);
	});

	it('is kept square, no larger than it was cut and no larger than it is drawn', () => {
		expect(keptSize(PROFILE_PHOTO, 90.4)).toEqual({ width: 90, height: 90 });
		expect(keptSize(PROFILE_PHOTO, 2000)).toEqual({
			width: PROFILE_PHOTO_MAX,
			height: PROFILE_PHOTO_MAX
		});
	});
});
