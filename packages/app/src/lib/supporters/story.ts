import { parseRichText, type RichTextDocument } from '../rich-text/document';

/** the same restricted document as a staff campaign. plain story text stays literal. */
export function readStory(value: string): RichTextDocument | null {
	if (value.startsWith('{')) {
		try {
			const input: unknown = JSON.parse(value);
			const result = parseRichText(input);
			if (result.ok) return result.doc;
			return null;
		} catch {
			return null;
		}
	}
	return {
		type: 'doc',
		content: value
			.split(/\n\s*\n/)
			.map((text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }))
	};
}
export function storyDocument(story: string): RichTextDocument {
	return (
		readStory(story) ?? {
			type: 'doc',
			content: [{ type: 'paragraph', content: [{ type: 'text', text: story }] }]
		}
	);
}
