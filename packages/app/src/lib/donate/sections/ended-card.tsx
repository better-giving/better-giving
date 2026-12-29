import { useId } from 'react';
import * as copy from '../copy';

// the notice drawn inside a campaign's donation box once the campaign has ended, replacing the
// gift form while the rest of the campaign page stays visible.

export function EndedCampaignCard({
	endedOn,
	orgName
}: {
	/** the closing day worded for a donor, or null where none is known. */
	readonly endedOn: string | null;
	/** the organisation's display name for the link label; null or blank falls back to "Donate". */
	readonly orgName: string | null;
}) {
	const headingId = useId();
	return (
		<section className="page-ended-card" aria-labelledby={headingId}>
			<div className="page-ended-copy">
				<h2 className="page-ended-heading" id={headingId}>
					{copy.campaignEndedOn(endedOn)}
				</h2>
				<p className="page-ended-body">{copy.CAMPAIGN_ENDED_THANKS}</p>
			</div>
			<a className="ds-btn ds-btn-primary ds-btn-sentence ds-btn-full page-ended-act" href="/">
				{copy.donateTo(orgName)}
			</a>
		</section>
	);
}
