import { SOCIAL_PLATFORMS, type SocialLink, type SocialPlatform } from './org';
import { MAX_SOCIAL_LINK } from './org-rules';

// which platform a typed web address is on, the list of them an organisation keeps, and the address
// of its own website — the whole of each, in the one module every surface reads them from.
//
// it is here for ./org-rules.ts's reason: the deployment parses every list it is sent
// (`packages/app/src/lib/server/org/org-input.ts`) and the settings screen reads the same boxes in
// front of the person typing (`packages/app/src/routes/_app.admin.settings_.organisation.tsx`), so
// a copy at either end is a link one half takes and the other refuses. the deployment stays the
// authority. the donor pages name each platform off `SOCIAL_PLATFORM_NAMES` too, so a link reads
// the same wherever it is drawn.

/** each platform as a fundraiser writes it. */
export const SOCIAL_PLATFORM_NAMES: Readonly<Record<SocialPlatform, string>> = {
	facebook: 'Facebook',
	linkedin: 'LinkedIn',
	x: 'X',
	instagram: 'Instagram',
	youtube: 'YouTube',
	tiktok: 'TikTok',
	discord: 'Discord'
};

/**
 * the hosts each platform answers on, and every subdomain of each — `www.`, `m.`, `uk.linkedin.com`,
 * `vm.tiktok.com` — matched at a dot, so `evilfacebook.com` and `facebook.com.evil.org` are no
 * platform's.
 */
const HOSTS: ReadonlyMap<string, SocialPlatform> = new Map([
	['facebook.com', 'facebook'],
	['fb.com', 'facebook'],
	['instagram.com', 'instagram'],
	['youtube.com', 'youtube'],
	['youtu.be', 'youtube'],
	['linkedin.com', 'linkedin'],
	['tiktok.com', 'tiktok'],
	['x.com', 'x'],
	['twitter.com', 'x'],
	['discord.com', 'discord'],
	['discord.gg', 'discord']
]);

/** the platforms as a refusal lists them: `Facebook, …, TikTok or Discord`. */
const PLATFORMS_LISTED = (() => {
	const names = SOCIAL_PLATFORMS.map((platform) => SOCIAL_PLATFORM_NAMES[platform]);
	return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
})();

export type SocialLinkReading =
	| { readonly ok: true; readonly link: SocialLink }
	| { readonly ok: false; readonly error: string };

/**
 * one typed address read as a link on one of `SOCIAL_PLATFORMS`, or the sentence refusing it.
 *
 * the scheme is added where the address carries none (`youtu.be/…` is a link anyone would paste),
 * and what is stored is always `https:` with no user, password or port: `http:` is rewritten and
 * the other three dropped, since a donor page draws the link as typed. an address naming any other
 * scheme is refused, never rewritten.
 */
export function readSocialLink(typed: string): SocialLinkReading {
	const address = typed.trim();
	if (address.length > MAX_SOCIAL_LINK) {
		return { ok: false, error: tooLong(address) };
	}
	const url = webAddress(address);
	const platform = url && platformOf(url.hostname);
	if (!url || !platform) {
		return { ok: false, error: `${address} is not a ${PLATFORMS_LISTED} address.` };
	}
	return { ok: true, link: { platform, href: url.href } };
}

const tooLong = (address: string) =>
	`This address is ${address.length} characters, over the ${MAX_SOCIAL_LINK}-character limit.`;

export type SocialBoxReading =
	| { readonly ok: true; readonly link: SocialLink | null }
	| { readonly ok: false; readonly error: string };

/** what was typed in the box for `platform`: a blank is no link, and another site's address is refused. */
export function readSocialBox(platform: SocialPlatform, typed: string): SocialBoxReading {
	const address = typed.trim();
	if (address === '') return { ok: true, link: null };
	const read = readSocialLink(address);
	if (read.ok ? read.link.platform === platform : address.length > MAX_SOCIAL_LINK) return read;
	return {
		ok: false,
		error: `${address} is not an address on ${SOCIAL_PLATFORM_NAMES[platform]}.`
	};
}

function platformOf(hostname: string): SocialPlatform | undefined {
	for (const [host, platform] of HOSTS) {
		if (hostname === host || hostname.endsWith(`.${host}`)) return platform;
	}
	return undefined;
}

/** a scheme at the front of an address: a name and a colon that no port could be. */
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?![0-9])/;

function webAddress(address: string): URL | null {
	const url = secureAddress(address);
	if (url === null) return null;
	url.username = '';
	url.password = '';
	url.port = '';
	return url;
}

/** a typed web address with its scheme added where it carries none, and `https:` for `http:`. */
function secureAddress(address: string): URL | null {
	try {
		const url = new URL(SCHEME.test(address) ? address : `https://${address}`);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
		url.protocol = 'https:';
		return url;
	} catch {
		return null;
	}
}

/** a host on the public web: a dot, and a last part that starts with a letter. */
const PUBLIC_HOST = /\.[a-z][a-z0-9-]+$/;

export type WebsiteReading =
	| { readonly ok: true; readonly href: string | null }
	| { readonly ok: false; readonly error: string };

/**
 * the organisation's own web address as typed: a blank is none, and an email address, a word or a
 * sentence is refused. a bare host is stored without the slash `URL` ends it with.
 */
export function readWebsite(typed: string): WebsiteReading {
	const address = typed.trim();
	if (address === '') return { ok: true, href: null };
	if (address.length > MAX_SOCIAL_LINK) return { ok: false, error: tooLong(address) };
	const url = secureAddress(address);
	if (url === null || url.username !== '' || !PUBLIC_HOST.test(url.hostname)) {
		return { ok: false, error: 'Enter a web address, like example.org.' };
	}
	return { ok: true, href: url.href === `${url.origin}/` ? url.origin : url.href };
}

/** a stored website as a donor reads it: `example.org` for `https://www.example.org/about`. */
export const websiteName = (href: string): string => new URL(href).hostname.replace(/^www\./, '');

export type SocialLinksReading =
	| { readonly ok: true; readonly links: readonly SocialLink[] }
	| { readonly ok: false; readonly error: string };

/**
 * the boxes as typed read as the list stored: blank ones skipped, the rest in the order typed, at
 * most one per platform. the first box refused is the one the sentence names — one sentence, because
 * the list is one box to the deployment's error map (`social_links`).
 */
export function readSocialLinks(typed: readonly string[]): SocialLinksReading {
	const links: SocialLink[] = [];
	for (const box of typed) {
		if (box.trim() === '') continue;
		const read = readSocialLink(box);
		if (!read.ok) return read;
		const { platform } = read.link;
		if (links.some((link) => link.platform === platform)) {
			const name = SOCIAL_PLATFORM_NAMES[platform];
			return { ok: false, error: `${name} is listed twice. Keep one ${name} address.` };
		}
		links.push(read.link);
	}
	return { ok: true, links };
}
