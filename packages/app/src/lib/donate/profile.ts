import type { Video } from '../page/catalog';
import { imageSrc } from '../page/image-src';
import { type ShownVideo, shownVideos } from '../page/videos';
import type { DonorMessages } from './messages';
import type { PageLogo } from './page-view';
import type { PageOrg, WayToHelp } from './sections/types';

// what the Donation page's profile head draws at `/`: who the organisation is and how to reach
// it, and never what it has raised: progress is drawn only on a page that raises toward a goal.
// the loader reads it with the rest of the page (`loadPageView` in ../server/pages/view.ts); a
// campaign at its own address is handed none.
//
// fields only: which layout the head takes, the letter or the feature, is picked from what is here
// by `profileShape` in $lib/page/profile-shape.ts.

/** a stored photo as the page draws it: the address it is served from, and its shape. */
export type ProfilePhoto = {
	readonly src: string;
	readonly width: number;
	readonly height: number;
};

export type DonateProfile = {
	readonly name: string;
	/** the EIN as printed, `12-3456789`; null where the organisation has stated none. */
	readonly taxId: string | null;
	/** the 4:1 banner; null where none is put on. */
	readonly banner: { readonly src: string } | null;
	readonly logo: ProfilePhoto | null;
	/** plain text, a blank line between paragraphs; null where the organisation has written none. */
	readonly mission: string | null;
	readonly vision: string | null;
	/**
	 * the newest six messages from donors, read on this request (`readShownMessages` in
	 * ../server/pages/messages.ts); the next six are `/donate/messages?after=` `messages.next`.
	 */
	readonly messages: DonorMessages;
	/**
	 * the drawn document's videos in its order, none where it holds none. each poster is served
	 * from this deployment, and nothing here names a YouTube address: the player's is built from
	 * `videoId` once a donor presses play (`youTubeEmbedUrl` in ../page/videos.ts).
	 */
	readonly videos: readonly ShownVideo[];
	/** what the page lists under "Ways to help", in its order; none draws no list. */
	readonly ways: readonly WayToHelp[];
};

/**
 * the profile head's fields, from the organisation, its photos, messages, videos and ways to help
 * as read.
 */
export function donateProfile({
	org,
	logo,
	bannerImageId,
	messages,
	videos,
	ways
}: {
	readonly org: PageOrg;
	readonly logo: PageLogo | null;
	readonly bannerImageId: string | null;
	readonly messages: DonorMessages;
	readonly videos: readonly Video[] | undefined;
	readonly ways: readonly WayToHelp[];
}): DonateProfile {
	return {
		name: org.name,
		taxId: org.info.ein,
		banner: bannerImageId === null ? null : { src: imageSrc(bannerImageId) },
		logo:
			logo === null
				? null
				: { src: imageSrc(logo.imageId), width: logo.width, height: logo.height },
		mission: org.mission,
		vision: org.vision,
		messages,
		videos: shownVideos(videos),
		ways
	};
}
