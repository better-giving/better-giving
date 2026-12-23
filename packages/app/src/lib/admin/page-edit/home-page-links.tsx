import { Button } from '@better-giving/operator/components/controls/Button';
import { CopyControl } from '@better-giving/operator/components/controls/CopyControl';
import { useState } from 'react';
import { LinkBox } from '../link-box';

// the two presses over the Home page's edit screen: Open Home page, which opens `/` in a new tab and
// is the staff surface's one way to it, and Copy link. the Home page is always published, so nothing
// here moves it. where the clipboard is blocked the link is drawn beneath, to copy by hand.

/** `url` is the page's full address, as donors reach it. */
export function HomePageLinks({ url }: { readonly url: string }) {
	const [copyBlocked, setCopyBlocked] = useState(false);
	return (
		<div className="adm-stack adm-stack--tight">
			<div className="adm-actions">
				<Button as="a" href="/" target="_blank" rel="noopener" markAfter="external-link">
					Open Home page
				</Button>
				<CopyControl
					text={url}
					wording="Copy link"
					copied="Link copied"
					wayOut="The link is shown below, to copy by hand."
					onBlocked={() => setCopyBlocked(true)}
				/>
			</div>
			{copyBlocked ? <LinkBox url={url} label="Home page link" /> : null}
		</div>
	);
}
