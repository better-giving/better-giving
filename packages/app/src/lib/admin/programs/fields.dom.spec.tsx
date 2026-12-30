import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { MAX_PROGRAM_DESCRIPTION } from '$lib/programs/input-schema';
import { boxErrorId } from '../use-admin-form';
import { ProgramFields } from './fields';
import { ProgramPhotoControl } from './photo-control';

// what a program's boxes are bound to, and where a refusal about one of them is said.
//
// in the dom pool because every claim is a relationship in the tree: the name a body carries a box
// under, which element a sentence is in, and which control an `aria-invalid` sits on.
//
// nothing here reads a class or asks how any of it looks, which is what keeps it clear of
// CLAUDE.md's ban on a browser spec over a dashboard screen.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

const NAME = 'program-edit-name';
const DESCRIPTION = 'program-edit-description';
const GOAL_MODE = 'program-edit-goal_mode';
const GOAL = 'program-edit-goal_minor';

/** the group as the program's editor mounts it. */
function group(
	errors: { name?: string[]; description?: string[]; goal_minor?: string[] } = {},
	photo?: ReactNode,
	goalMode = 'fixed'
): HTMLElement {
	return mount(
		createElement(
			'form',
			null,
			createElement(ProgramFields, {
				boxes: {
					name: {
						id: NAME,
						name: 'name',
						defaultValue: 'Clean water',
						...(errors.name === undefined ? {} : { errors: errors.name })
					},
					description: {
						id: DESCRIPTION,
						name: 'description',
						defaultValue: 'Wells and filters in the eastern districts.',
						...(errors.description === undefined ? {} : { errors: errors.description })
					},
					goal_mode: { id: GOAL_MODE, name: 'goal_mode', defaultValue: goalMode },
					goal_minor: {
						id: GOAL,
						name: 'goal_minor',
						defaultValue: '25,000',
						...(errors.goal_minor === undefined ? {} : { errors: errors.goal_minor })
					}
				},
				photo
			})
		)
	);
}

function box(root: HTMLElement, id: string): HTMLElement {
	const found = root.querySelector(`[id="${id}"]`);
	if (!(found instanceof HTMLElement)) throw new Error(`no box for ${id}`);
	return found;
}

/** what the browser would send, as the pairs a form posts. */
function submitted(root: HTMLElement): [string, string][] {
	const form = root.querySelector('form');
	if (form === null) throw new Error('the case drew no form to read');
	return [...new FormData(form)].map(([name, value]) => [name, String(value)]);
}

it('binds its boxes by the name a body carries them under, holding what was typed', () => {
	const root = group();

	expect(submitted(root)).toEqual([
		['name', 'Clean water'],
		['description', 'Wells and filters in the eastern districts.'],
		['goal_mode', 'fixed'],
		['goal_minor', '25,000']
	]);
});

it('names its boxes as the program’s own, and says which have to be filled in', () => {
	const root = group();
	for (const [id, label] of [
		[NAME, 'Title of program'],
		[DESCRIPTION, 'Description of program']
	] as const) {
		expect(root.querySelector(`label[for="${id}"]`)?.textContent).toContain(label);
		expect(
			box(root, id).getAttribute('aria-required') ?? box(root, id).getAttribute('required')
		).not.toBeNull();
	}
	expect(box(root, GOAL).getAttribute('aria-label')).toBe('Goal amount (US dollars)');
	expect(box(root, GOAL).getAttribute('aria-required')).toBe('true');
});

it('takes the description in a box a sentence fits in', () => {
	// a single line hides every word but the last few typed, and what goes in this box is a
	// sentence.
	expect(box(group(), DESCRIPTION).tagName).toBe('TEXTAREA');
	expect(box(group(), NAME).tagName).toBe('INPUT');
});

it('says how long a description may be', () => {
	const root = group();

	expect(box(root, DESCRIPTION).getAttribute('aria-describedby')).toBe(`${DESCRIPTION}-hint`);
	expect(root.querySelector(`[id="${DESCRIPTION}-hint"]`)?.textContent).toBe(
		`Up to ${MAX_PROGRAM_DESCRIPTION} characters.`
	);
});

it('says a refusal under the box it belongs to, and marks that box alone', () => {
	const root = group({ name: ['is required'] });

	expect(root.querySelector(`[id="${boxErrorId(NAME)}"]`)?.textContent).toBe('is required');
	expect(box(root, NAME).getAttribute('aria-invalid')).toBe('true');
	// and the box nobody was refused about reads as fine: no mark, and no message element of its
	// own for a description to name.
	expect(box(root, DESCRIPTION).getAttribute('aria-invalid')).toBeNull();
	expect(root.querySelector(`[id="${boxErrorId(DESCRIPTION)}"]`)).toBeNull();
});

/** the choice of goal under `label`. */
function choice(root: HTMLElement, label: string): HTMLInputElement {
	const found = [...root.querySelectorAll<HTMLInputElement>('[name="goal_mode"]')].find(
		(radio) => radio.labels?.[0]?.textContent === label
	);
	if (found === undefined) throw new Error(`no choice called ${label}`);
	return found;
}

it('offers None, Smart with help tooltip, and Fixed with an inline amount', () => {
	const root = group({}, undefined, 'none');
	const amount = box(root, GOAL) as HTMLInputElement;
	const help = root.querySelector<HTMLButtonElement>('button[aria-label="How Smart works"]');
	const tip = document.getElementById(help?.getAttribute('aria-describedby') ?? '');
	expect(tip?.textContent).toBe('Starts at $100 and doubles each time donations reach it.');
	expect(choice(root, 'None').checked).toBe(true);
	expect(amount.disabled).toBe(true);

	act(() => help?.click());
	expect(choice(root, 'None').checked).toBe(true);

	act(() => choice(root, 'Fixed').click());
	expect(amount.disabled).toBe(false);

	act(() => choice(root, 'Smart').click());
	expect(amount.disabled).toBe(true);
});

it('posts an empty amount under another goal, and keeps the one typed for a second look', () => {
	const root = group();
	const amount = box(root, GOAL) as HTMLInputElement;
	act(() => {
		amount.value = '30000';
		amount.setSelectionRange(5, 5);
		amount.dispatchEvent(new InputEvent('input', { bubbles: true }));
	});

	act(() => choice(root, 'Smart').click());
	expect(submitted(root).filter(([name]) => name.startsWith('goal_'))).toEqual([
		['goal_mode', 'smart'],
		['goal_minor', '']
	]);

	act(() => choice(root, 'Fixed').click());
	expect((box(root, GOAL) as HTMLInputElement).value).toBe('30,000');
});

it('says why a goal was refused under its box', () => {
	const root = group({ goal_minor: ['must be more than $0'] });

	expect(root.querySelector(`[id="${boxErrorId(GOAL)}"]`)?.textContent).toBe(
		'must be more than $0'
	);
	expect(box(root, GOAL).getAttribute('aria-invalid')).toBe('true');
});

it('groups the thousands of a goal as it is typed', () => {
	const goal = box(group(), GOAL) as HTMLInputElement;
	act(() => {
		goal.value = '125000';
		goal.setSelectionRange(6, 6);
		goal.dispatchEvent(new InputEvent('input', { bubbles: true }));
	});

	expect(goal.value).toBe('125,000');
});

it('keeps the standing sentence beside a refusal rather than instead of it', () => {
	const root = group({ description: ['cannot be blank'] });

	// both are reachable from the box at once: the refusal says what the last press answered with
	// and the hint says what the box takes, and the one that would disappear is the second.
	expect(box(root, DESCRIPTION).getAttribute('aria-describedby')).toBe(
		`${DESCRIPTION}-hint ${boxErrorId(DESCRIPTION)}`
	);
});

it('draws a marked value in a refusal as code rather than showing the marks', () => {
	const root = group({ name: ['`Clean water` is already a program'] });

	const said = root.querySelector(`[id="${boxErrorId(NAME)}"]`);
	expect(said?.textContent).not.toContain('`');
	expect(said?.querySelector('code')?.textContent).toBe('Clean water');
});

it('stands the photo after the name and posts it with the program', () => {
	const root = group(
		{},
		createElement(ProgramPhotoControl, {
			imageId: 'img-coats',
			name: 'photo_id',
			onCropped: () => {},
			onRemove: () => {}
		})
	);
	const photo = root.querySelector('[name="photo_id"]');
	if (photo === null) throw new Error('the case drew no photo to read');

	expect(
		box(root, NAME).compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect(submitted(root)).toContainEqual(['photo_id', 'img-coats']);
});
