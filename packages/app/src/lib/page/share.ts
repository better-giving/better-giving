// the channels a donor page's share dialog and inline card offer, in the order they stand, what
// each is called, and where each sends a donor. the set is fixed: no page chooses its own
// ($lib/donate/sections/share.tsx).
//
// pure and not under `$lib/server/**`: the page draws the controls and its specs read the same
// list.

export const SHARE_CHANNELS = [
	'copy-link',
	'email',
	'facebook',
	'whatsapp',
	'linkedin',
	'x'
] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

export const SHARE_CHANNEL_LABELS: Record<ShareChannel, string> = {
	facebook: 'Facebook',
	whatsapp: 'WhatsApp',
	linkedin: 'LinkedIn',
	x: 'X',
	email: 'Email',
	'copy-link': 'Copy link'
};

/** what a channel is handed: the page's own address and the message said with it. */
export type ShareOffer = { readonly url: string; readonly message: string };

const q = encodeURIComponent;

/**
 * the address a channel opens. copying the link is a press on the page itself and opens nothing,
 * so it has none. a blank or whitespace-only message sends the address alone, omitting `text` on
 * `x`.
 */
export function shareHref(
	channel: Exclude<ShareChannel, 'copy-link'>,
	{ url, message }: ShareOffer
) {
	const trimmed = message.trim();
	const said = trimmed === '' ? url : `${trimmed} ${url}`;
	switch (channel) {
		case 'facebook':
			return `https://www.facebook.com/sharer/sharer.php?u=${q(url)}`;
		case 'whatsapp':
			return `https://wa.me/?text=${q(said)}`;
		case 'linkedin':
			return `https://www.linkedin.com/feed/?shareActive=true&text=${q(said)}`;
		case 'x':
			return trimmed === ''
				? `https://x.com/intent/tweet?url=${q(url)}`
				: `https://x.com/intent/tweet?text=${q(trimmed)}&url=${q(url)}`;
		case 'email':
			return `mailto:?body=${q(said)}`;
	}
}
