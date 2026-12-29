import { useId } from 'react';
import * as copy from './copy';

// the ask to start a supporter campaign, on the Donation page and every live campaign, after
// everything else the page holds. one secondary press: the donation box stays the page's one
// primary. drawn only while supporter campaigns are on; off, nothing stands in its place
// ($lib/donate/page-view.tsx decides). its rules are in $lib/donate/page.css, the sheet every donor
// page links.

export function FundraiserEntryCard({
	orgName,
	boxed
}: {
	readonly orgName: string;
	/** on a plane of its own; otherwise on the page's ground. */
	readonly boxed: boolean;
}) {
	const headingId = useId();
	return (
		<section
			className={boxed ? 'page-fundraise page-fundraise-boxed' : 'page-fundraise'}
			aria-labelledby={headingId}
		>
			<h2 className="page-fundraise-heading" id={headingId}>
				{copy.entryHeading(orgName)}
			</h2>
			<p className="page-fundraise-body">{copy.ENTRY_BODY}</p>
			<a
				className="ds-btn ds-btn-secondary ds-btn-sentence page-fundraise-act"
				href={copy.START_HREF}
			>
				{copy.CREATE_CAMPAIGN}
			</a>
		</section>
	);
}
