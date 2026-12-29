import { Shell } from '@better-giving/operator/components/shell/Shell';
import { brandScaleCss, generateBrandScale } from '@better-giving/form/styles/radix-scale';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { href, useLocation, useNavigation, useSubmit } from 'react-router';
import { RouterLink } from '$lib/admin/router-link';
import type { PageLogo } from '$lib/donate/page-view';
import { imageSrc } from '$lib/page/image-src';
import { CAMPAIGNS_TITLE, GIFTS_TITLE, PROFILE_TITLE, RECURRING_TITLE } from '../area/copy';
import { INTENT, INTENTS } from '../area/forms';

// the frame of a signed-in supporter's own screens: the shell /admin is drawn in (`Shell` in
// @better-giving/operator), with the organisation's logo, name and colour, the supporter's own menu,
// and the account at its foot. it wears /admin's sheet (src/app.css), which shares no document with
// the donor page's, so a move between a screen here and a public one loads the document: a plain
// `<a>`, or `redirectDocument` from an action.

/** the menu, in order. */
const MENU = [
	{ label: GIFTS_TITLE, mark: 'circle-dollar-sign', href: '/fundraise/gifts' },
	{ label: RECURRING_TITLE, mark: 'refresh-cw', href: '/fundraise/recurring' },
	{ label: PROFILE_TITLE, mark: 'user-round', href: href('/fundraise/profile') },
	{ label: CAMPAIGNS_TITLE, mark: 'heart', href: href('/fundraise/pages') }
] as const;

/** the row for `pathname`: its own page, or one under it. */
function currentRow(pathname: string) {
	const row = MENU.find((at) => pathname === at.href || pathname.startsWith(`${at.href}/`));
	return row && { label: row.label, nested: pathname !== row.href };
}

export type DashboardData = {
	readonly org: {
		readonly name: string;
		readonly logo: PageLogo | null;
		/** lowercase `#rrggbb`, or null for the registry's default accent. */
		readonly brandColour: string | null;
	};
	readonly person: {
		readonly name: string;
		readonly email: string;
		readonly photoId: string | null;
	};
	/** where the logo and the name lead: the screen a supporter lands on. */
	readonly homeHref: string;
	/** the sidebar as the shell's cookie left it. */
	readonly railCollapsed: boolean;
};

export function DashboardFrame({
	data: { org, person, homeHref, railCollapsed },
	children
}: {
	readonly data: DashboardData;
	readonly children: ReactNode;
}) {
	const { pathname } = useLocation();
	const navigation = useNavigation();
	const submit = useSubmit();
	useHeadingOnArrival(pathname);
	return (
		<>
			<Accent colour={org.brandColour} />
			<Shell
				initialCollapsed={railCollapsed}
				orgName={org.name}
				orgLogo={org.logo === null ? undefined : imageSrc(org.logo.imageId)}
				homeHref={homeHref}
				groups={[{ destinations: MENU }]}
				current={currentRow(pathname)}
				staff={person}
				visitor={{
					photo: person.photoId === null ? undefined : imageSrc(person.photoId),
					runs: [
						[
							{ label: 'View public site', mark: 'globe', href: href('/') },
							{
								label: 'Sign out',
								mark: 'log-out',
								onSelect: () =>
									submit(
										{ [INTENT]: INTENTS.signOut },
										{ method: 'post', action: href('/fundraise/sign-out') }
									)
							}
						]
					]
				}}
				navigating={navigation.location !== undefined && navigation.location.pathname !== pathname}
				link={RouterLink}
			>
				{children}
			</Shell>
		</>
	);
}

/**
 * the organisation's colour as the accent the sheet's roles read: every role is an alias of a step on
 * `:root`, so the steps are declared there, over the registry's own (`:root:root`).
 */
function Accent({ colour }: { readonly colour: string | null }) {
	const css = useMemo(() => {
		const scale = colour === null ? null : generateBrandScale(colour);
		return scale === null ? null : brandScaleCss(':root:root', scale);
	}, [colour]);
	return css === null ? null : <style>{css}</style>;
}

/** a page arrived at by a link is named to a screen reader, which hears no new document load. */
function useHeadingOnArrival(pathname: string) {
	const at = useRef(pathname);
	useEffect(() => {
		if (at.current === pathname) return;
		at.current = pathname;
		document.querySelector<HTMLElement>('main h1')?.focus({ focusVisible: false });
	}, [pathname]);
}
