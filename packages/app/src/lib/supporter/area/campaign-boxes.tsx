import { useEffect, useState } from 'react';
import { tomorrowInZone } from '$lib/supporters/end-date';
import { SUPPORTER_STORY_MAX } from '$lib/supporters/input';
import { type BoxState, DateField, StoryField, TextField } from './field';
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
	photo,
	photoKey,
	goal,
	endDate,
	timeZoneName
}: {
	readonly title: BoxState;
	readonly story: BoxState;
	readonly photo: Omit<PhotoFieldProps, 'rule'>;
	/** each new value draws the photo's field afresh, holding nothing. */
	readonly photoKey?: number | undefined;
	readonly goal: BoxState;
	readonly endDate: BoxState;
	readonly timeZoneName: string;
}) {
	// read after hydration: the server does not know the supporter's browser time zone.
	const [zone, setZone] = useState('');
	const [earliest, setEarliest] = useState<string | undefined>(undefined);
	useEffect(() => {
		const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		setZone(browserZone);
		setEarliest(tomorrowInZone(Date.now(), browserZone) ?? undefined);
	}, []);
	return (
		<>
			<TextField box={title} label="Campaign name" />
			<StoryField box={story} label="Story" max={SUPPORTER_STORY_MAX} />
			<PhotoField key={photoKey} {...photo} rule={CAMPAIGN_PHOTO} />
			<TextField box={goal} label="Amount to raise" prefix="$" inputMode="decimal" />
			<DateField box={endDate} label="End date" min={earliest} />
			<input type="hidden" name={timeZoneName} value={zone} readOnly />
		</>
	);
}
