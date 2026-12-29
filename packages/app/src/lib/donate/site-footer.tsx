import { SOCIAL_PLATFORM_NAMES, websiteName } from '@better-giving/operator/console/social-links';
import { useContext } from 'react';
import type { OrgInfo } from './sections/types';
import { StaffMarkerContext } from './staff-marker-context';

// the foot of every donor page: the registry's compact site footer
// (packages/operator/src/registry/styles/site-footer-css.usage.md). its lines say who the gift is
// made to, as the organisation's legal details state it — the legal name, the EIN and the postal
// address, each on its own line in one block at the row's start, with no joiner between them (an
// address's own lines stay joined by commas) — and its links are the ways to reach the
// organisation: its website, the email, then the social links in the console's order. each detail
// is drawn only where the organisation has set it.
//
// the list ends with a quiet "Console" link to the dashboard only on a browser that has signed in
// as staff before (`StaffMarkerContext`, read off a cookie by ../../root.tsx): a donor is shown no
// staff link at all, and with no organisation details and no marker there is nothing to draw, so
// the footer draws nothing. the marker authorizes nothing, so the link is a convenience and
// `/admin` is behind the session gate regardless ($lib/server/auth/gate.ts).

/** where the footer's console link goes: the dashboard. */
const CONSOLE_PATH = '/admin';

export type SiteFooterInfo = Omit<OrgInfo, 'legalName'> & {
	/** null where none is set, which leaves the name out of the lines. */
	readonly legalName: string | null;
};

/**
 * the footer of a page that names nobody, such as a refusal, which says nothing back about who it
 * would serve: it holds only the console link, and only for a browser that carries the marker.
 */
export const NAMELESS_FOOTER: SiteFooterInfo = {
	legalName: null,
	ein: null,
	addressLines: [],
	website: null,
	email: null,
	socialLinks: []
};

export function SiteFooter({ info }: { readonly info: SiteFooterInfo }) {
	const returningStaff = useContext(StaffMarkerContext);
	const lines = [
		info.legalName,
		info.ein === null ? null : `EIN ${info.ein}`,
		info.addressLines.length === 0 ? null : info.addressLines.join(', ')
	].filter((part) => part !== null);
	const linked =
		info.website !== null || info.email !== null || info.socialLinks.length > 0 || returningStaff;
	if (lines.length === 0 && !linked) return null;
	return (
		<footer className="ds-site-footer-compact">
			<div className="ds-site-footer-compact-row">
				{lines.length === 0 ? null : (
					<div>
						{lines.map((line) => (
							<p key={line}>{line}</p>
						))}
					</div>
				)}
				{linked ? (
					<nav aria-label="Footer">
						<ul>
							{info.website === null ? null : (
								<OutsideLink href={info.website} name={websiteName(info.website)} />
							)}
							{info.email === null ? null : (
								<li>
									<a href={`mailto:${info.email}`}>{info.email}</a>
								</li>
							)}
							{info.socialLinks.map(({ href, platform }) => (
								<OutsideLink key={href} href={href} name={SOCIAL_PLATFORM_NAMES[platform]} />
							))}
							{returningStaff ? (
								<li>
									<a href={CONSOLE_PATH}>Console</a>
								</li>
							) : null}
						</ul>
					</nav>
				) : null}
			</div>
		</footer>
	);
}

/** a link that leaves the donor's page open behind it. */
function OutsideLink({ href, name }: { readonly href: string; readonly name: string }) {
	return (
		<li>
			<a
				href={href}
				target="_blank"
				rel="noopener noreferrer"
				aria-label={`${name}, opens in a new tab`}
			>
				{name}
			</a>
		</li>
	);
}
