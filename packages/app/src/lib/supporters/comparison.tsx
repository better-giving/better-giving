import { Fragment, type ReactNode } from 'react';
import { formatMinorBrief } from '$lib/donations/money';
import { dayWords } from '$lib/page/end-date';
import { imageSrc } from '$lib/page/image-src';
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

// The reviewer needs the destination even when the author gave a link an innocent label.
// The document belongs to this render. Leave all its other formatting intact.
function reviewDocument(story: string) {
	const doc = storyDocument(story);
	function expose(content: RichTextDocument['content']) {
		for (const block of content) {
			if (block.type !== 'paragraph') {
				for (const item of block.content) expose(item.content);
				continue;
			}
			const runs = block.content ?? [];
			for (const [index, run] of runs.entries()) {
				const url = run.marks?.find((mark) => mark.type === 'link')?.attrs.href;
				if (!url) continue;
				run.marks = run.marks?.filter((mark) => mark.type !== 'link');
				const next = runs[index + 1]?.marks?.find((mark) => mark.type === 'link')?.attrs.href;
				if (next !== url) run.text += ` (${url})`;
			}
		}
	}
	expose(doc.content);
	return doc;
}

export function PreviewStory({ story }: { story: string }) {
	return (
		<div className="adm-review-story">
			<RichText doc={reviewDocument(story)} />
		</div>
	);
}

function highlight(before: string, after: string) {
	const old = before.split(/(\s+)/);
	const next = after.split(/(\s+)/);
	let start = 0;
	while (start < old.length && old[start] === next[start]) start++;
	let end = 0;
	while (end < Math.min(old.length, next.length) - start && old.at(-1 - end) === next.at(-1 - end))
		end++;
	function side(words: string[], Tag: 'ins' | 'del') {
		const stop = words.length - end;
		const change = words.slice(start, stop).join('');
		return (
			<>
				{words.slice(0, start).join('')}
				{change && <Tag>{change}</Tag>}
				{words.slice(stop).join('')}
			</>
		);
	}
	return [side(old, 'del'), side(next, 'ins')] as const;
}

function storyChanges(live: string, proposed: string) {
	const old = reviewDocument(live).content;
	const next = reviewDocument(proposed).content;
	function side(blocks: typeof old, other: typeof old, Tag: 'ins' | 'del') {
		return (
			<div className="adm-review-story">
				{blocks.map((block, index) => {
					const peer = other[index];
					const current = <RichText doc={{ type: 'doc', content: [block] }} />;
					if (JSON.stringify(block) === JSON.stringify(peer))
						return <Fragment key={index}>{current}</Fragment>;
					if (
						block.type === 'paragraph' &&
						peer?.type === 'paragraph' &&
						block.content?.length === 1 &&
						peer.content?.length === 1
					) {
						const text = block.content[0];
						const contrast = peer.content[0];
						if (text && contrast && !text.marks?.length && !contrast.marks?.length) {
							return (
								<p key={index}>
									{Tag === 'ins'
										? highlight(contrast.text, text.text)[1]
										: highlight(text.text, contrast.text)[0]}
								</p>
							);
						}
					}
					return <Tag key={index}>{current}</Tag>;
				})}
			</div>
		);
	}
	return [side(old, next, 'del'), side(next, old, 'ins')] as const;
}

export function Comparison({
	live,
	proposed,
	currency,
	supporter = false
}: {
	readonly live: ReviewFields;
	readonly proposed: ReviewFields;
	readonly currency: string;
	readonly supporter?: boolean;
}) {
	const heading = supporter ? 'Your changes' : 'Proposed';
	const rows: [string, ReactNode, ReactNode][] = [];
	if (live.title !== proposed.title)
		rows.push(['Campaign name', ...highlight(live.title, proposed.title)]);
	if (live.goalMinor !== proposed.goalMinor || live.goalSmart !== proposed.goalSmart)
		rows.push([
			'Goal',
			<del>{goalWords(live, currency)}</del>,
			<ins>{goalWords(proposed, currency)}</ins>
		]);
	if (live.endDate !== proposed.endDate)
		rows.push([
			'End date',
			<del>{live.endDate ? dayWords(live.endDate) : 'None'}</del>,
			<ins>{proposed.endDate ? dayWords(proposed.endDate) : 'None'}</ins>
		]);
	if (live.story !== proposed.story)
		rows.push(['Story', ...storyChanges(live.story, proposed.story)]);
	if (live.photoId !== proposed.photoId) {
		const photo = (id: string | null, label: string) =>
			id ? <img className="adm-review-photo" src={imageSrc(id)} alt={label} /> : 'None';
		rows.push([
			'Photo',
			photo(live.photoId, 'Live campaign photo'),
			photo(proposed.photoId, 'Proposed campaign photo')
		]);
	}
	return (
		<section className="adm-review-comparison">
			<h2>{supporter ? 'Waiting for approval' : 'Proposed changes'}</h2>
			{rows.length === 0 ? (
				<p>No changes to the live campaign.</p>
			) : (
				<>
					<div className="adm-review-columns" aria-hidden="true">
						<span>Field</span>
						<span>Live now</span>
						<span>{heading}</span>
					</div>
					{rows.map(([name, before, after]) => (
						<section className="adm-review-pair" key={name}>
							<h3>{name}</h3>
							<div>
								<span className="ds-sr-only">Live now</span>
								<span className="adm-review-side" aria-hidden="true">
									Live now
								</span>
								{before}
							</div>
							<div>
								<span className="ds-sr-only">{heading}</span>
								<span className="adm-review-side" aria-hidden="true">
									{heading}
								</span>
								{after}
							</div>
						</section>
					))}
				</>
			)}
		</section>
	);
}
