import { describe, expect, it } from 'vitest';
import { GOAL_MINOR_MAX } from '../page/catalog';
import {
	resolveSupporterGoal,
	SUPPORTER_EDIT_INPUT,
	SUPPORTER_END_INPUT,
	SUPPORTER_HIDE_INPUT,
	SUPPORTER_NEXT_START_INPUT,
	SUPPORTER_START_INPUT,
	supporterGoalMode
} from './input';

const START = {
	name: ' Maya Rivera ',
	email: ' Maya@Example.ORG ',
	title: 'Run for the shelter',
	goal_mode: 'fixed' as const,
	goal: '500',
	story: 'I am running 10k.'
};

const issuesAt = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
	result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('starting a fundraiser, as posted', () => {
	it('reads the boxes, the fixed goal mode, and the address lowercased', () => {
		expect(SUPPORTER_START_INPUT.parse(START)).toEqual({
			name: 'Maya Rivera',
			email: 'maya@example.org',
			title: 'Run for the shelter',
			goal_mode: 'fixed',
			goal: '500',
			story: 'I am running 10k.',
			end_date: null,
			time_zone: null
		});
		expect(resolveSupporterGoal(SUPPORTER_START_INPUT.parse(START))).toEqual({
			goalMinor: 50_000,
			goalSmart: false
		});
	});

	it('accepts none and smart goal modes even when goal is empty or holds leftover text', () => {
		const none = SUPPORTER_START_INPUT.parse({ ...START, goal_mode: 'none', goal: '' });
		expect(resolveSupporterGoal(none)).toEqual({ goalMinor: null, goalSmart: false });

		const smart = SUPPORTER_NEXT_START_INPUT.parse({
			title: 'Run for the shelter',
			goal_mode: 'smart',
			goal: 'not a number',
			story: 'I am running 10k.'
		});
		expect(resolveSupporterGoal(smart)).toEqual({ goalMinor: null, goalSmart: true });
	});

	it('derives the goal mode back from stored columns', () => {
		expect(supporterGoalMode({ goalMinor: null, goalSmart: false })).toBe('none');
		expect(supporterGoalMode({ goalMinor: null, goalSmart: true })).toBe('smart');
		expect(supporterGoalMode({ goalMinor: 50_000, goalSmart: false })).toBe('fixed');
	});

	it('refuses a missing goal_mode, a blank fixed goal, or a non-numeric fixed goal', () => {
		const { goal_mode: _missing, ...noMode } = START;
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse(noMode))).toEqual(['goal_mode']);
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, goal: '' }))).toEqual(['goal']);
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, goal: undefined }))).toEqual([
			'goal'
		]);
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, goal: 'abc' }))).toEqual(['goal']);
	});

	it('reports the fixed goal error alongside blank sibling boxes and an invalid end date', () => {
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, title: '', goal: '' }))).toEqual([
			'title',
			'goal'
		]);
		expect(
			issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, end_date: '2027-02-30', goal: '' }))
		).toEqual(['end_date', 'goal']);
		expect(
			issuesAt(
				SUPPORTER_START_INPUT.safeParse({
					name: undefined,
					email: undefined,
					title: undefined,
					story: undefined,
					goal_mode: 'fixed',
					goal: undefined
				})
			)
		).toEqual(['name', 'email', 'title', 'story', 'goal']);
	});

	it('accepts an optional YYYY-MM-DD end date and time zone and refuses impossible calendar dates', () => {
		expect(
			SUPPORTER_START_INPUT.parse({
				...START,
				end_date: ' 2027-03-01 ',
				time_zone: ' America/New_York '
			})
		).toMatchObject({ end_date: '2027-03-01', time_zone: 'America/New_York' });
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, end_date: '2027-02-30' }))).toEqual(
			['end_date']
		);
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, end_date: 'tomorrow' }))).toEqual([
			'end_date'
		]);
	});

	it('lowercases past ASCII, which the database cannot', () => {
		expect(SUPPORTER_START_INPUT.parse({ ...START, email: 'ÉLODIE@example.org' }).email).toBe(
			'élodie@example.org'
		);
	});

	it('takes a fixed goal of 50 on public start and refuses 49.99 on both start forms', () => {
		const parsed = SUPPORTER_START_INPUT.parse({ ...START, goal: '50' });
		expect(resolveSupporterGoal(parsed)).toEqual({ goalMinor: 5_000, goalSmart: false });
		const under = { ...START, goal: '49.99' };
		const { name: _name, email: _email, ...signedIn } = under;
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse(under))).toEqual(['goal']);
		expect(issuesAt(SUPPORTER_NEXT_START_INPUT.safeParse(signedIn))).toEqual(['goal']);
	});

	it('takes a fixed goal of exactly the cap a campaign goal has', () => {
		const atCap = String(GOAL_MINOR_MAX / 100);
		const parsed = SUPPORTER_START_INPUT.parse({ ...START, goal: atCap });
		expect(resolveSupporterGoal(parsed)).toEqual({ goalMinor: GOAL_MINOR_MAX, goalSmart: false });
	});

	it('refuses a fixed goal past the cap a campaign goal has', () => {
		const over = String((GOAL_MINOR_MAX + 1) / 100);
		expect(issuesAt(SUPPORTER_START_INPUT.safeParse({ ...START, goal: over }))).toEqual(['goal']);
	});

	it('refuses a title past 80 and a story past 1,500 characters', () => {
		expect(
			issuesAt(
				SUPPORTER_START_INPUT.safeParse({
					...START,
					title: 'x'.repeat(81),
					story: 'y'.repeat(1_501)
				})
			)
		).toEqual(['title', 'story']);
	});

	it('counts a formatted story by the text a donor reads, not by its stored form', () => {
		const story = (length: number) =>
			JSON.stringify({
				type: 'doc',
				content: [{ type: 'paragraph', content: [{ type: 'text', text: 'y'.repeat(length) }] }]
			});
		const read = (length: number) =>
			SUPPORTER_START_INPUT.safeParse({ ...START, story: story(length) });
		expect(read(1_500).success).toBe(true);
		expect(issuesAt(read(1_501))).toEqual(['story']);
	});

	it.each([10_001, 100_001])('says a story of %i characters is too long, not blank', (length) => {
		const story = JSON.stringify({
			type: 'doc',
			content: [{ type: 'paragraph', content: [{ type: 'text', text: 'y'.repeat(length) }] }]
		});
		const read = SUPPORTER_START_INPUT.safeParse({ ...START, story });
		expect(read.error?.issues.map((issue) => issue.message)).toEqual([
			'must be at most 1,500 characters'
		]);
	});

	it('refuses a blank name, title or story and an address that is none', () => {
		expect(
			issuesAt(
				SUPPORTER_START_INPUT.safeParse({
					...START,
					name: ' ',
					email: 'maya',
					title: '',
					story: '  '
				})
			)
		).toEqual(['name', 'email', 'title', 'story']);
	});

	it('drops a photo id posted beside it: a start’s photo is its own file part', () => {
		expect(SUPPORTER_START_INPUT.parse({ ...START, photo_id: 'img-1' })).not.toHaveProperty(
			'photo_id'
		);
	});
});

describe('editing a fundraiser, as posted', () => {
	it('takes no address and no email', () => {
		expect(SUPPORTER_EDIT_INPUT.parse({ ...START, slug: 'elsewhere' })).toEqual({
			title: 'Run for the shelter',
			goal_mode: 'fixed',
			goal: '500',
			story: 'I am running 10k.',
			photo_id: null,
			end_date: null,
			time_zone: null
		});
	});

	it('refuses a fixed goal under 50 on edit and accepts smart', () => {
		const { email: _email, ...edit } = START;
		expect(issuesAt(SUPPORTER_EDIT_INPUT.safeParse({ ...edit, goal: '49.99' }))).toEqual(['goal']);
		expect(
			resolveSupporterGoal(SUPPORTER_EDIT_INPUT.parse({ ...edit, goal_mode: 'smart', goal: '' }))
		).toEqual({ goalMinor: null, goalSmart: true });
	});

	it('carries a photo by its id, and a blank box as none', () => {
		const { email: _email, ...edit } = START;
		expect(SUPPORTER_EDIT_INPUT.parse({ ...edit, photo_id: ' img-1 ' }).photo_id).toBe('img-1');
		expect(SUPPORTER_EDIT_INPUT.parse({ ...edit, photo_id: '' }).photo_id).toBeNull();
	});
});

describe('hiding a fundraiser, as posted', () => {
	it('takes a note of up to 300 characters, and a blank one as none', () => {
		expect(SUPPORTER_HIDE_INPUT.parse({ note: ' spam ' })).toEqual({ note: 'spam' });
		expect(SUPPORTER_HIDE_INPUT.parse({ note: '' })).toEqual({ note: null });
		expect(issuesAt(SUPPORTER_HIDE_INPUT.safeParse({ note: 'z'.repeat(301) }))).toEqual(['note']);
	});
});

describe('ending a fundraiser by staff, as posted', () => {
	it('takes a message of up to 500 normalized characters with CRLF breaks, and rejects 501', () => {
		expect(SUPPORTER_END_INPUT.parse({ message: ' Thanks for running. ' })).toEqual({
			message: 'Thanks for running.'
		});
		const withCrlf = `${'a'.repeat(494)}${'\r\n'.repeat(6)}`;
		expect(withCrlf.length).toBe(506);
		expect(SUPPORTER_END_INPUT.parse({ message: withCrlf })).toEqual({
			message: 'a'.repeat(494)
		});
		const exact500 = `${'a'.repeat(493)}${'\r\n'.repeat(6)}b`;
		expect(exact500.length).toBe(506);
		expect(SUPPORTER_END_INPUT.parse({ message: exact500 })).toEqual({
			message: `${'a'.repeat(493)}${'\n'.repeat(6)}b`
		});
		expect(SUPPORTER_END_INPUT.parse({ message: '' })).toEqual({ message: null });
		expect(SUPPORTER_END_INPUT.parse({})).toEqual({ message: null });
		const over = `${'a'.repeat(494)}${'\r\n'.repeat(6)}b`;
		expect(issuesAt(SUPPORTER_END_INPUT.safeParse({ message: over }))).toEqual(['message']);
	});
});

it('accepts the web link sent for review and refuses executable links', () => {
	const story = (href: string) =>
		JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{
							type: 'text',
							text: 'Our packing schedule',
							marks: [{ type: 'link', attrs: { href } }]
						}
					]
				}
			]
		});
	expect(
		SUPPORTER_EDIT_INPUT.safeParse({ ...START, story: story('https://example.org/pack') }).success
	).toBe(true);
	expect(
		SUPPORTER_EDIT_INPUT.safeParse({ ...START, story: story('javascript:alert(1)') }).success
	).toBe(false);
});
