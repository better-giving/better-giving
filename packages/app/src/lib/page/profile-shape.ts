// how the Donation page at `/` is drawn, picked from what the organisation has put on it and never
// by a setting: which of its two layouts it takes, and where its words stand.
//
// `storyLength` is the mission and the vision, each trimmed, joined by one blank line, in
// characters of plain text. `extras` is one per video shown, and one more where any donor message
// is shown on the page, whether there is one or 48. it reads `messages.total` and never the six
// first drawn, so Show more cannot move the layout: an edit does, and so can the first message shown
// or the last one gone. the banner, the logo and the EIN are not counted.
//
// - feature: `FEATURE_EXTRAS` extras or more, the campaign's own count (./shape.ts).
// - letter: everything else, a page with nothing but a name included.
//
// the words are counted together. up to `STORY_THRESHOLD` characters are short: they stand under
// the name, ahead of the donation box, with no heading. more are a story under About us, after the
// box. a story past `STORY_BESIDE` stands beside the box as far as its last whole paragraph within
// that, its first paragraph always, and the rest under both columns; one paragraph left over cannot
// fill two columns, so it stays with the others.
//
// pure and not under `$lib/server/**`: ../donate/page-view.tsx draws what this returns, and its
// specs read it alike.
import { FEATURE_EXTRAS, type Layout, STORY_THRESHOLD } from './shape';

/** the characters of a story to stand beside the donation box, by the paragraph rule above. */
const STORY_BESIDE = 900;

/** what the shape reads of the Donation page's profile (`DonateProfile` in ../donate/profile.ts). */
export type ProfileContent = {
	readonly mission: string | null;
	readonly vision: string | null;
	readonly videos: readonly unknown[];
	readonly messages: { readonly total: number };
};

export type ProfileWords =
	| { readonly kind: 'none' }
	/** a vision with no mission is the `lead`. */
	| { readonly kind: 'short'; readonly lead: string; readonly beneath: string | null }
	/** both plain text, a blank line between paragraphs. */
	| { readonly kind: 'story'; readonly beside: string; readonly rest: string | null };

export type ProfileShape = {
	readonly layout: Exclude<Layout, 'card'>;
	readonly storyLength: number;
	readonly extras: number;
	readonly words: ProfileWords;
};

export function profileShape(profile: ProfileContent): ProfileShape {
	const written = [profile.mission, profile.vision].flatMap((text) => {
		const shown = text?.trim() ?? '';
		return shown === '' ? [] : [shown];
	});
	const storyLength = written.join('\n\n').length;
	const extras = profile.videos.length + (profile.messages.total > 0 ? 1 : 0);
	return {
		layout: extras >= FEATURE_EXTRAS ? 'feature' : 'letter',
		storyLength,
		extras,
		words: wordsOf(written, storyLength)
	};
}

function wordsOf([lead, beneath]: readonly string[], storyLength: number): ProfileWords {
	if (lead === undefined) return { kind: 'none' };
	if (storyLength <= STORY_THRESHOLD) return { kind: 'short', lead, beneath: beneath ?? null };
	const paragraphs = [lead, beneath ?? ''].flatMap(paragraphsOf);
	const beside: string[] = [];
	for (const paragraph of paragraphs) {
		if (beside.length > 0 && [...beside, paragraph].join('\n\n').length > STORY_BESIDE) break;
		beside.push(paragraph);
	}
	const rest = paragraphs.slice(beside.length);
	return rest.length > 1
		? { kind: 'story', beside: beside.join('\n\n'), rest: rest.join('\n\n') }
		: { kind: 'story', beside: paragraphs.join('\n\n'), rest: null };
}

/** plain text cut at its blank lines, a single line break kept inside its paragraph. */
export function paragraphsOf(text: string): string[] {
	return text
		.replace(/\r\n?/g, '\n')
		.split(/\n[^\S\n]*\n\s*/)
		.map((paragraph) => paragraph.trim())
		.filter((paragraph) => paragraph !== '');
}
