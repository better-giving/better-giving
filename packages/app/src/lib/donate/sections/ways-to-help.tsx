import { useEffect, useId, useRef, useState } from 'react';
import type { WayToHelp } from './types';

// what a donor can give to beside the page they are on: on `/` the organisation's campaigns and
// programs, "Ways to help", and on a program's page the campaigns that give to it. each is one link
// to a page of its own, with a photo and a name, and says nothing of what it has raised. with none
// the section is not drawn.
//
// the list is read with the page and never again under it. the first `SHOWN_FIRST` are drawn, and
// one press of Show all draws the rest after them and goes, handing its focus to the first new one.
//
// where at least half of those first drawn have a photo, every item is the registry's photo link.
// one without a photo, or whose photo fails to load, draws the organisation's logo in its place, or
// the registry's placeholder where there is no logo. under half, the list would be mostly one logo
// repeated, which says nothing, so every item is the registry's link card, a name alone, and a lone
// one a plain link. Show all never changes which.
//
// the photo links pick their own columns from the list's width and count (photo-link-css). where
// the section stands on the page, and the link cards' columns, are ../page.css's.

/** the most items drawn before Show all. */
const SHOWN_FIRST = 6;

/**
 * the section's `data-area`. its one button works in the preview too (`PREVIEW_LIVE` in
 * ../page-view.tsx).
 */
export const WAYS_AREA = 'ways';

export type WaysToHelpProps = {
	readonly heading: string;
	/** what Show all counts, read after its number by a screen reader: "ways to help". */
	readonly noun: string;
	readonly ways: readonly WayToHelp[];
	/** the organisation's logo, for an item with no photo; null where it has none. */
	readonly logoSrc: string | null;
};

export function WaysToHelp({ heading, noun, ways, logoSrc }: WaysToHelpProps) {
	const headingId = useId();
	const list = useRef<HTMLUListElement>(null);
	const [all, setAll] = useState(false);

	// the press takes its own button off the page, and focus would fall to the document with it.
	useEffect(() => {
		if (all) list.current?.children[SHOWN_FIRST]?.querySelector('a')?.focus();
	}, [all]);

	if (ways.length === 0) return null;
	const first = ways.slice(0, SHOWN_FIRST);
	const shown = all ? ways : first;
	const photos = first.filter(({ photoSrc }) => photoSrc !== null).length * 2 >= first.length;
	const [lone] = ways.length === 1 && !photos ? ways : [];
	return (
		<section aria-labelledby={headingId} data-area={WAYS_AREA}>
			<h2 className="page-ways-heading" id={headingId}>
				{heading}
			</h2>
			{lone !== undefined ? (
				<a className="page-ways-lone" href={lone.href}>
					{lone.name}
					<Chevron className="page-ways-lone-mark" />
				</a>
			) : photos ? (
				<div className="ds-photo-links">
					{/* biome-ignore lint/a11y/noRedundantRoles: a list drawn with no bullets is no list to
					    VoiceOver without its role. */}
					<ul className="ds-photo-links-list" role="list" ref={list}>
						{shown.map((way) => (
							<li key={way.href}>
								<PhotoLink way={way} logoSrc={logoSrc} />
							</li>
						))}
					</ul>
				</div>
			) : (
				// biome-ignore lint/a11y/noRedundantRoles: as above.
				<ul className="ds-link-cards page-ways-cards" role="list" ref={list}>
					{shown.map((way) => (
						<li key={way.href}>
							<a className="ds-card ds-link-card" href={way.href}>
								<span className="ds-link-card-text">
									<span className="ds-link-card-head">
										<span className="ds-link-card-name">{way.name}</span>
									</span>
								</span>
								<Chevron className="ds-link-card-chevron" />
							</a>
						</li>
					))}
				</ul>
			)}
			{shown.length === ways.length ? null : (
				<button
					type="button"
					className="ds-btn ds-btn-secondary page-ways-more"
					onClick={() => setAll(true)}
				>
					Show all {ways.length}
					<span className="vh"> {noun}</span>
				</button>
			)}
		</section>
	);
}

/** the picture is decoration: the link is named by its words. */
function PhotoLink({
	way: { href, name, photoSrc },
	logoSrc
}: {
	readonly way: WayToHelp;
	readonly logoSrc: string | null;
}) {
	const [failed, setFailed] = useState(false);
	const photo = useRef<HTMLImageElement>(null);

	// a photo that failed before the page was live fired its error at nobody.
	useEffect(() => {
		if (photo.current?.complete && photo.current.naturalWidth === 0) setFailed(true);
	}, []);

	return (
		<a className="ds-photo-link" href={href}>
			<span className="ds-image-frame">
				{photoSrc !== null && !failed ? (
					<img
						ref={photo}
						className="ds-image"
						src={photoSrc}
						alt=""
						loading="lazy"
						decoding="async"
						onError={() => setFailed(true)}
					/>
				) : logoSrc !== null ? (
					<span className="ds-photo-link-logo">
						<img src={logoSrc} alt="" loading="lazy" decoding="async" />
					</span>
				) : (
					<span className="ds-image-placeholder">
						<svg
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeLinecap="round"
							strokeLinejoin="round"
							aria-hidden="true"
							focusable="false"
						>
							<rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
							<circle cx="9" cy="9" r="2" />
							<path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
						</svg>
					</span>
				)}
			</span>
			<span className="ds-photo-link-text">
				<span className="ds-photo-link-name">{name}</span>
			</span>
		</a>
	);
}

/** the registry's `chevron-right`, as link-card-css draws it. */
function Chevron({ className }: { readonly className: string }) {
	return (
		<svg
			className={className}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.75"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			<path d="m9 18 6-6-6-6" />
		</svg>
	);
}
