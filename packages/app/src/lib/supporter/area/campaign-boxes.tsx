import { SUPPORTER_STORY_MAX } from '$lib/supporters/input';
import { type BoxState, StoryField, TextField } from './field';
import { CAMPAIGN_PHOTO } from './photo-crop';
import { PhotoField, type PhotoFieldProps } from './photo-field';

/**
 * the boxes that write a campaign's page, the same in the order and words on the form that starts one
 * (./start-form.tsx, ../dashboard/next-campaign.tsx) and the one that edits it
 * (../dashboard/edit-campaign.tsx).
 */
export function CampaignBoxes({
	title,
	story,
	storyPlaceholder,
	photo,
	photoKey,
	goal
}: {
	readonly title: BoxState;
	readonly story: BoxState;
	readonly storyPlaceholder?: string | undefined;
	readonly photo: Omit<PhotoFieldProps, 'rule'>;
	/** each new value draws the photo's field afresh, holding nothing. */
	readonly photoKey?: number | undefined;
	readonly goal: BoxState;
}) {
	return (
		<>
			<TextField box={title} label="Campaign name" />
			<StoryField
				box={story}
				label="Story"
				placeholder={storyPlaceholder}
				max={SUPPORTER_STORY_MAX}
			/>
			<PhotoField key={photoKey} {...photo} rule={CAMPAIGN_PHOTO} />
			<TextField box={goal} label="Amount to raise" prefix="$" inputMode="decimal" />
		</>
	);
}
