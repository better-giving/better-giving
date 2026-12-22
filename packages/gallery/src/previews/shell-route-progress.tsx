import { type CSSProperties, useState } from 'react';
import { RouteProgress } from '@better-giving/operator/components/shell/RouteProgress';

/*
 * the route-load line where the shell draws it, first in app-shell-css's `<main>`: Start runs a
 * navigation (5%, then toward 95%), Land finishes it (100%, faded and gone `--duration-slow`
 * later). there is no sidebar here, so the line starts at the edge, and the box contains it,
 * so it is not lost among the lines the shell's own specimens pin to the window.
 */
export default function ShellRouteProgressPreview() {
	const [busy, setBusy] = useState(false);
	return (
		<div
			className="ds-shell-main"
			style={{ '--ds-sidebar-w': '0px', contain: 'layout' } as CSSProperties}
		>
			<RouteProgress busy={busy} />
			<div>
				<button type="button" className="ds-btn ds-btn-secondary" onClick={() => setBusy(!busy)}>
					{busy ? 'Land' : 'Start'}
				</button>
			</div>
		</div>
	);
}
