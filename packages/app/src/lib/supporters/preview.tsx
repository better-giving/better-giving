import { formatMinorBrief } from '$lib/donations/money';
import type { RichTextDocument } from '$lib/rich-text/document';
import { RichText } from '$lib/rich-text/render';
import { storyDocument } from './story';

export type ReviewFields = {
	readonly title: string;
	readonly story: string;
	readonly goalMinor: number | null;
	readonly goalSmart: boolean;
	readonly endDate: string;
	readonly photoId: string | null;
};

export function goalWords(fields: ReviewFields, currency: string) {
	return fields.goalSmart
		? 'Smart'
		: fields.goalMinor === null
			? 'None'
			: formatMinorBrief(fields.goalMinor, currency);
}

// the reviewer needs the destination even when the author gave a link an innocent label.
// the document belongs to this render. leave all its other formatting intact.
function reviewDocument(story: string) {
	const doc = storyDocument(story);
	function expose(content: RichTextDocument['content']) {
		for (const block of content) {
			if (block.type !== 'paragraph') {
				for (const item of block.content) expose(item.content);
				continue;
			}
			const runs = block.content ?? [];
			let previous: string | undefined;
			for (const [index, run] of runs.entries()) {
				const url = run.marks?.find((mark) => mark.type === 'link')?.attrs.href;
				const startsLink = url && url !== previous;
				previous = url;
				if (!url) continue;
				if (startsLink) run.text = `“${run.text}`;
				run.marks = run.marks?.filter((mark) => mark.type !== 'link');
				const next = runs[index + 1]?.marks?.find((mark) => mark.type === 'link')?.attrs.href;
				if (next !== url) run.text += `” (${url})`;
			}
		}
	}
	expose(doc.content);
	return doc;
}

export function PreviewStory({
	story,
	className
}: {
	story: string;
	className?: string | undefined;
}) {
	return (
		<div className={className}>
			<RichText doc={reviewDocument(story)} />
		</div>
	);
}
