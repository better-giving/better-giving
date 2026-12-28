import { z } from 'zod';
import { SECTION_DATA } from '../../page/catalog';
import { FEATURE_EXTRAS, STORY_THRESHOLD } from '../../page/shape';
import { CONTENT_KEYS, type ContentKey } from './campaigns';

// `content.catalog`: every content key a page holds, what it shows a donor, and the JSON Schema of
// its value as the page rule holds it (../../page/catalog.ts), so a chat writes content the rule
// takes; how each page picks its layout, since no chat picks one; and when donors see an edit, since
// no step stands between one and a published page. a campaign
// holds every key, the donation page its heading alone. a page's own rules beyond a key's shape are
// refused at the write, naming the key.

const DESCRIPTIONS: Record<ContentKey, string> = {
	heading:
		'On a campaign, the page’s title; an empty heading shows the campaign’s name. On the donation page, the title over the donation box; an empty heading shows no title there.',
	lede: 'A sentence or two under the title; a campaign only.',
	story: 'The story behind the appeal, in rich text; a campaign only.',
	hero: 'The cover photo, the organization’s logo standing in without one; a campaign only.',
	photos: 'Photos beside the cover; a campaign only.',
	tiers: 'Up to six gift amounts, each with what that gift buys; a campaign only.',
	faq: 'Up to ten questions donors ask, each with its answer; a campaign only.'
};

export type CatalogEntry = {
	readonly key: ContentKey;
	readonly description: string;
	readonly schema: Record<string, unknown>;
};

/** the catalog: the content keys in `CONTENT_KEYS` order, the layout rule, and when donors see an edit. */
export function contentCatalog() {
	const content: CatalogEntry[] = CONTENT_KEYS.map((key) => ({
		key,
		description: DESCRIPTIONS[key],
		schema: z.toJSONSchema(SECTION_DATA[key], { io: 'input' }) as Record<string, unknown>
	}));
	return {
		content,
		layout: {
			description: `A campaign is drawn in one of three layouts, picked from its content and never set: the card for a story of at most ${STORY_THRESHOLD} characters and nothing else; the letter for a longer story, or one to ${FEATURE_EXTRAS - 1} tiers, questions, videos and photos beside the cover counted together; the feature for ${FEATURE_EXTRAS} or more. A campaign’s videos are added on it in the dashboard, so no content key holds them. The donation page is drawn as the feature for ${FEATURE_EXTRAS} or more videos and donor messages, any number of messages counting as one, and as the letter otherwise; its layout is never set.`,
			story_threshold: STORY_THRESHOLD,
			feature_extras: FEATURE_EXTRAS
		},
		publishing: {
			description:
				'A page holds one version. Saved edits go live immediately on the donation page and on published campaigns that have not ended. Only staff can see unpublished campaigns. Set published to true or false with campaigns.publish to show or hide a campaign. When a published campaign ends, donors see its closing message.'
		}
	};
}
