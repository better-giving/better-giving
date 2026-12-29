import { CopyControl } from '@better-giving/operator/components/controls/CopyControl';
import { useState } from 'react';
import { LinkBox } from '../link-box';

/**
 * a page's own links: open it, and copy its public URL. a blocked clipboard leaves the address
 * available to select by hand, in a box under the links. with `onBlocked` no box is drawn here: the
 * caller is told of the refusal and draws its own.
 */
export function PageLinks({
	url,
	href,
	onBlocked
}: {
	url: string;
	href: string;
	onBlocked?: () => void;
}) {
	const [blocked, setBlocked] = useState(false);
	return (
		<div className="adm-stack adm-stack--tight">
			<div className="adm-edit-links">
				<a href={href} aria-label="View page, opens in a new tab" rel="noopener" target="_blank">
					View page
				</a>
				<CopyControl
					text={url}
					label="Copy page link"
					onBlocked={onBlocked ?? (() => setBlocked(true))}
				/>
			</div>
			{blocked ? <LinkBox url={url} label="Page link" /> : null}
		</div>
	);
}
