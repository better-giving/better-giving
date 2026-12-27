import { describe, expect, it } from 'vitest';
import { type ProfileContent, profileShape } from './profile-shape';

// node pool, no database: the Donation page's shape is a pure function of what its profile holds.
// every row of the shape's worked cases, then the measures' edges.

const NOTHING: ProfileContent = {
	mission: null,
	vision: null,
	videos: [],
	messages: { total: 0 }
};

const video = (n: number) => ({ videoId: `video-${n}` });
const videos = (count: number) => Array.from({ length: count }, (_, n) => video(n));
/** a mission and a vision that read 332 characters joined by one blank line: 200 + 2 + 130. */
const MISSION_AND_VISION = { mission: 'm'.repeat(200), vision: 'v'.repeat(130) };

describe('the layout / is drawn in, by the worked cases', () => {
	it.each([
		['Demo, nothing written', {}, 0, 0, 'letter', 'none'],
		[
			'Mission of 200 characters, nothing else',
			{ mission: 'm'.repeat(200) },
			200,
			0,
			'letter',
			'short'
		],
		[
			'Mission and vision (332), one video',
			{ ...MISSION_AND_VISION, videos: videos(1) },
			332,
			1,
			'letter',
			'story'
		],
		['No mission, 3 approved messages', { messages: { total: 3 } }, 0, 1, 'letter', 'none'],
		['No mission, 48 approved messages', { messages: { total: 48 } }, 0, 1, 'letter', 'none'],
		['Three videos, no messages', { videos: videos(3) }, 0, 3, 'letter', 'none'],
		[
			'Three videos and one approved message',
			{ videos: videos(3), messages: { total: 1 } },
			0,
			4,
			'feature',
			'none'
		],
		[
			'Banner, mission and vision (332), four videos, 48 messages',
			{ ...MISSION_AND_VISION, videos: videos(4), messages: { total: 48 } },
			332,
			5,
			'feature',
			'story'
		],
		['Four videos, no messages', { videos: videos(4) }, 0, 4, 'feature', 'none']
	] as const)('%s', (_, holds, storyLength, extras, layout, kind) => {
		expect(profileShape({ ...NOTHING, ...holds })).toMatchObject({
			layout,
			storyLength,
			extras,
			words: { kind }
		});
	});
});

describe('a mission or vision that is empty after trimming', () => {
	it.each([
		['whitespace for a mission', { mission: ' \n\t ' }],
		['whitespace for both', { mission: '  ', vision: '\n' }],
		['an empty string for a vision', { vision: '' }]
	])('is not written: %s draws no words', (_, written) => {
		expect(profileShape({ ...NOTHING, ...written })).toEqual({
			layout: 'letter',
			storyLength: 0,
			extras: 0,
			words: { kind: 'none' }
		});
	});

	it('still draws the other one when only one is blank', () => {
		expect(profileShape({ ...NOTHING, mission: '   ', vision: 'v'.repeat(10) })).toMatchObject({
			storyLength: 10,
			words: { kind: 'short', lead: 'v'.repeat(10), beneath: null }
		});
	});
});

describe('where the words stand', () => {
	const words = (mission: string | null, vision: string | null = null) =>
		profileShape({ ...NOTHING, mission, vision }).words;
	/** a paragraph of `length` characters, told apart by its letter. */
	const paragraph = (letter: string, length: number) => letter.repeat(length);

	it('leads short words with the mission, the vision beneath it', () => {
		expect(words(' We feed families. ', 'Nobody hungry.')).toEqual({
			kind: 'short',
			lead: 'We feed families.',
			beneath: 'Nobody hungry.'
		});
	});

	it('counts the mission and the vision together, 320 characters short and 321 a story', () => {
		expect(words(paragraph('m', 200), paragraph('v', 118)).kind).toBe('short');
		expect(words(paragraph('m', 200), paragraph('v', 119)).kind).toBe('story');
	});

	it('keeps a story of 900 characters whole beside the box', () => {
		const mission = `${paragraph('a', 449)}\n\n${paragraph('b', 449)}`;
		expect(mission).toHaveLength(900);
		expect(words(mission)).toEqual({ kind: 'story', beside: mission, rest: null });
	});

	it('stands whole paragraphs beside the box until the next would pass 900, and the rest under both', () => {
		const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((letter) => paragraph(letter, 400));
		expect(words(`${a}\n\n${b}\n\n${c}`, d)).toEqual({
			kind: 'story',
			beside: `${a}\n\n${b}`,
			rest: `${c}\n\n${d}`
		});
	});

	it('keeps one paragraph left over with the others, since it cannot fill two columns', () => {
		const [a, b, c] = ['a', 'b', 'c'].map((letter) => paragraph(letter, 400));
		expect(words(`${a}\n\n${b}\n\n${c}`)).toEqual({
			kind: 'story',
			beside: `${a}\n\n${b}\n\n${c}`,
			rest: null
		});
	});

	it('stands a first paragraph past 900 beside the box whole, and only what follows it under both', () => {
		const long = paragraph('a', 1200);
		expect(words(`${long}\n\nb\n\nc`)).toEqual({ kind: 'story', beside: long, rest: 'b\n\nc' });
	});
});

describe('the measures', () => {
	it('counts the mission and the vision trimmed, joined by one blank line', () => {
		expect(profileShape({ ...NOTHING, mission: '  abc \n', vision: '\n de ' }).storyLength).toBe(
			'abc\n\nde'.length
		);
	});

	it('counts messages as one extra whatever their total, so Show more never moves the layout', () => {
		const at = (total: number) =>
			profileShape({ ...NOTHING, videos: videos(2), messages: { total } });
		expect(at(6)).toEqual(at(48));
		expect(at(1).extras).toBe(3);
	});
});

describe('the measures, edge by edge', () => {
	it('keeps the whitespace inside a text and trims only its ends', () => {
		const at = (inside: string) =>
			profileShape({ ...NOTHING, mission: `  ${inside}  ` }).storyLength;
		expect(at('one  two\nthree')).toBe('one  two\nthree'.length);
	});

	it('turns to the feature at the fourth extra: three videos and a message, never three alone', () => {
		const at = (count: number, total: number) =>
			profileShape({ ...NOTHING, videos: videos(count), messages: { total } });
		expect(at(3, 0)).toMatchObject({ extras: 3, layout: 'letter' });
		expect(at(3, 1)).toMatchObject({ extras: 4, layout: 'feature' });
		expect(at(4, 0)).toMatchObject({ extras: 4, layout: 'feature' });
	});
});
