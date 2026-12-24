import { CopyControl } from '@better-giving/operator/components/controls/CopyControl';
import { useState } from 'react';
import { LinkBox } from '../link-box';

/** copy the public URL. a blocked clipboard leaves the address available to select by hand. */
export function PageLinks({ url, href }: { url: string; href: string }) {
	const [blocked, setBlocked] = useState(false);
	return (
		<div className="adm-stack adm-stack--tight">
			<div className="adm-edit-links">
				<a href={href} aria-label="View page, opens in a new tab" rel="noopener" target="_blank">
					View page
				</a>
				<CopyControl text={url} label="Copy page link" onBlocked={() => setBlocked(true)} />
			</div>
			{blocked ? <LinkBox url={url} label="Page link" /> : null}
		</div>
	);
}
