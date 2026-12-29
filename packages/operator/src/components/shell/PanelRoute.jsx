/**
 * @import { ReactNode } from 'react'
 */

/**
 * @typedef {object} PanelRouteProps
 * @property {ReactNode} [bar] a strip across the top of the route, carrying whatever the surface
 * puts in it. the slot positions and composes nothing: two children land at the two ends of the
 * strip and what they are is the caller's. absent, the route is the panel alone and no strip is
 * drawn. it is ../../styles/adm.css's `.adm-head`.
 * @property {ReactNode} [foot] the same strip at the other edge and the same arrangement — two
 * children, one at each end. it wraps the same way the head does: a line too narrow for both ends
 * puts them on two rows starting at the same edge. absent, no strip is drawn, for the same reason
 * the head's absence draws none.
 * @property {ReactNode} [children]
 */

/* a route outside the shell: sign-in and the error pages are one composition — a centred panel
   carrying a heading, one field and one action, on the page's own ground with no box around it. */
/** @param {PanelRouteProps} props */
export function PanelRoute({ bar, foot, children }) {
	return (
		<div className="adm-panelroute">
			{/* each strip is the row it is written in — ../../styles/adm.css places nothing by name —
			    so the head stands before the panel and the foot after it. a route handed no strip draws
			    none rather than an empty one, which would stand at that edge with nothing in it and
			    pull the panel off centre. the sheet tracks all three combinations that carry one. */}
			{bar === undefined ? null : (
				<div className="adm-head">
					<div className="adm-headstrip">{bar}</div>
				</div>
			)}
			{/* the page is the main region, so a reader can jump past the strips to it. */}
			<main className="adm-panel">{children}</main>
			{foot === undefined ? null : <div className="adm-footstrip">{foot}</div>}
		</div>
	);
}
