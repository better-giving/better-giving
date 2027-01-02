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
				Object.assign(run, { reviewHref: url });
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

type Blocks = RichTextDocument['content'];

/**
 * the block each side's block is read against. blocks in both stories, in the same order, answer
 * each other, so a paragraph added or removed leaves the ones around it unmarked. what is left
 * between two such blocks is paired in order, and a block with nothing to answer it has none.
 */
function blockPeers(old: Blocks, next: Blocks) {
	const before = old.map((block) => JSON.stringify(block));
	const after = next.map((block) => JSON.stringify(block));
	// shared[i][j] is how many blocks the stories share from `i` and `j` on.
	const shared = Array.from({ length: before.length + 1 }, () =>
		new Array<number>(after.length + 1).fill(0)
	);
	const at = (i: number, j: number) => shared[i]?.[j] ?? 0;
	for (let i = before.length - 1; i >= 0; i--) {
		const row = shared[i];
		if (!row) continue;
		for (let j = after.length - 1; j >= 0; j--)
			row[j] = before[i] === after[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
	}
	const oldPeers: Blocks[number][] = [];
	const nextPeers: Blocks[number][] = [];
	function pair(i: number, j: number) {
		const [left, right] = [old[i], next[j]];
		if (!left || !right) return;
		oldPeers[i] = right;
		nextPeers[j] = left;
	}
	let [i, j] = [0, 0];
	while (i < before.length || j < after.length) {
		if (i < before.length && before[i] === after[j]) {
			pair(i++, j++);
			continue;
		}
		const [fromOld, fromNext] = [i, j];
		while (
			(i < before.length || j < after.length) &&
			(i >= before.length || before[i] !== after[j])
		) {
			if (j >= after.length || (i < before.length && at(i + 1, j) >= at(i, j + 1))) i++;
			else j++;
		}
		for (let k = 0; fromOld + k < i && fromNext + k < j; k++) pair(fromOld + k, fromNext + k);
	}
	return [oldPeers, nextPeers] as const;
}

/** a story's blocks without its blank lines, which change nothing a donor reads. */
const drawn = (story: string): Blocks =>
	reviewDocument(story).content.filter(
		(block) => block.type !== 'paragraph' || block.content?.some((run) => run.text.trim() !== '')
	);

function storyChanges(old: Blocks, next: Blocks) {
	const [oldPeers, nextPeers] = blockPeers(old, next);
	function side(blocks: Blocks, peers: Blocks, Tag: 'ins' | 'del') {
		return (
			<div className="adm-review-story">
				{blocks.map((block, index) => {
					const peer = peers[index];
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
	return [side(old, oldPeers, 'del'), side(next, nextPeers, 'ins')] as const;
}

export function Comparison({
	live,
	proposed,
	currency,
	supporter = false,
	closed = false,
	expired = false
}: {
	readonly live: ReviewFields;
	readonly proposed: ReviewFields;
	readonly currency: string;
	readonly supporter?: boolean;
	/** visitors can't open the page now, so its approved version is not called live. */
	readonly closed?: boolean;
	/** the pending request's requested end date has already passed. */
	readonly expired?: boolean;
}) {
	const heading = supporter ? 'Your changes' : 'Proposed';
	const current = closed ? 'Last approved' : 'Live now';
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
	const stories = [drawn(live.story), drawn(proposed.story)] as const;
	if (JSON.stringify(stories[0]) !== JSON.stringify(stories[1]))
		rows.push(['Story', ...storyChanges(...stories)]);
	if (live.photoId !== proposed.photoId) {
		const photo = (id: string | null, label: string) =>
			id ? <img className="adm-review-photo" src={imageSrc(id)} alt={label} /> : 'None';
		rows.push([
			'Photo',
			photo(live.photoId, closed ? 'Approved campaign photo' : 'Live campaign photo'),
			photo(proposed.photoId, 'Proposed campaign photo')
		]);
	}
	return (
		<section className="adm-review-comparison">
			<h2>{supporter && !expired ? 'Waiting for approval' : 'Proposed changes'}</h2>
			{rows.length === 0 ? (
				<p>No changes to the {closed ? 'approved' : 'live'} campaign.</p>
			) : (
				<>
					<div className="adm-review-columns" aria-hidden="true">
						<span>Field</span>
						<span>{current}</span>
						<span>{heading}</span>
					</div>
					{rows.map(([name, before, after]) => (
						<section className="adm-review-pair" key={name}>
							<h3>{name}</h3>
							<div>
								<span className="ds-sr-only">{current}</span>
								<span className="adm-review-side" aria-hidden="true">
									{current}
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
