import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { PROGRAM_CHOICE_NOTE } from '$lib/forms/program-modes';
import { boxErrorId } from '../use-admin-form';
import { FormProgramFields } from './program-fields';

// what the group does as the mode changes, and what the body carries while it does.
//
// in the dom pool because every claim here is about the tree rather than about a value: whether a
// box is still in the document while it is not on the screen, what a body would carry if the form
// were submitted right now, and which element a refusal is said in.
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

const MODE = 'form-edit-program-program_mode';
const PROGRAM = 'form-edit-program-program_id';

const PROGRAMS = [
	{ value: 'prg_water', label: 'Clean water' },
	{ value: 'prg_school', label: 'Scholarships' }
];

type Case = {
	mode?: string;
	programs?: { value: string; label: string }[];
	retired?: { value: string; label: string } | null;
	modeErrors?: string[];
	programErrors?: string[];
};

/**
 * the group as a form screen mounts it, inside the `<form>` that submits it.
 *
 * the form is what makes the body readable: `FormData` over it is what a browser would send, which
 * is the only way to ask whether a box nobody can see is still one of the values the parser is
 * owed.
 */
function group(state: Case = {}): HTMLElement {
	return mount(
		createElement(
			'form',
			null,
			createElement(FormProgramFields, {
				boxes: {
					program_mode: {
						id: MODE,
						name: 'program_mode',
						defaultValue: state.mode ?? 'none',
						...(state.modeErrors === undefined ? {} : { errors: state.modeErrors })
					},
					program_id: {
						id: PROGRAM,
						name: 'program_id',
						defaultValue: '',
						...(state.programErrors === undefined ? {} : { errors: state.programErrors })
					}
				},
				programs: state.programs ?? PROGRAMS,
				retired: state.retired ?? null
			})
		)
	);
}

/** the box an operator presses, which carries the id every description on it is named from. */
function select(root: HTMLElement, id: string): HTMLButtonElement {
	const box = root.querySelector(`[id="${id}"]`);
	if (!(box instanceof HTMLButtonElement)) throw new Error(`no box for ${id}`);
	return box;
}

/** the lines the form would submit a choice out of, off the element that carries the name. */
function options(root: HTMLElement, id: string): HTMLOptionElement[] {
	const list = select(root, id).closest('.adm-selectwrap')?.querySelector('select');
	if (!(list instanceof HTMLSelectElement)) throw new Error(`no form control for ${id}`);
	return [...list.options];
}

/** whether the program box is on the screen — hidden is a wrapper of the field's, not the field. */
function drawn(root: HTMLElement): boolean {
	return select(root, PROGRAM).closest('[hidden]') === null;
}

/** what the browser would send from where this stands, as the pairs a form posts. */
function submitted(root: HTMLElement): [string, string][] {
	const form = root.querySelector('form');
	if (form === null) throw new Error('the case drew no form to read');
	return [...new FormData(form)].map(([name, value]) => [name, String(value)]);
}

/**
 * a mode chosen the way an operator chooses one: the box pressed open and the line pressed. async,
 * because the machine behind the box settles on a microtask.
 */
async function choose(root: HTMLElement, mode: string): Promise<void> {
	await act(async () => select(root, MODE).click());
	const line = root.querySelector<HTMLElement>(`[data-part="item"][data-value="${mode}"]`);
	if (line === null) throw new Error(`no line for ${mode}`);
	await act(async () => line.click());
}

it('says the word once, as the label of the one select', () => {
	const root = group();

	expect(root.querySelector(`label[for="${MODE}"]`)?.textContent).toBe('Program');
	expect(root.querySelector('legend, h2, h3')).toBeNull();
});

it('keeps the program box in the body while the mode names no program', () => {
	const root = group({ mode: 'none' });

	// off the screen and still in the submission: every box a form states must arrive
	// (`$lib/server/conform.ts`), and the mode the parser reads is the one chosen here rather than
	// the one the record was loaded with.
	expect(drawn(root)).toBe(false);
	expect(submitted(root)).toEqual([
		['program_mode', 'none'],
		['program_id', '']
	]);
});

it('draws the program box for a pinned form, and takes it away again', async () => {
	const root = group({ mode: 'none' });

	await choose(root, 'pinned');
	expect(drawn(root)).toBe(true);

	// and back: the box a mode change put on the screen is a box the next change takes off it,
	// rather than one that stays because it has been drawn once.
	await choose(root, 'none');
	expect(drawn(root)).toBe(false);
});

it('names the program box for what it asks rather than by the word over it', () => {
	const root = group({ mode: 'pinned' });

	expect(root.querySelector(`label[for="${PROGRAM}"]`)?.textContent).toBe('Which program');
});

it('says a program is now being asked for, once the mode change asks for one', async () => {
	const root = group({ mode: 'none' });
	const said = root.querySelector('[aria-live="polite"]');

	// empty on arrival: a screen that announced itself as it opened would say this to every
	// operator, including the one whose form names no program at all.
	expect(said?.textContent).toBe('');

	await choose(root, 'pinned');
	expect(said?.textContent).toBe('Choose which program below.');

	// and taken back when the box goes: the sentence is a standing fact about the screen rather
	// than a record of what was pressed.
	await choose(root, 'none');
	expect(said?.textContent).toBe('');
});

it('draws the program box on a form already pinned to one', () => {
	// seeded from the record rather than reached by a press, which is the state every edit screen
	// opens in.
	expect(drawn(group({ mode: 'pinned' }))).toBe(true);
});

it('explains the one choice whose name does not, and no other', async () => {
	const root = group({ mode: 'none' });
	const hint = () => root.querySelector(`[id="${MODE}-hint"]`)?.textContent;

	expect(hint()).toBeUndefined();
	await choose(root, 'choice');
	expect(hint()).toBe(PROGRAM_CHOICE_NOTE);
	await choose(root, 'pinned');
	expect(hint()).toBeUndefined();
});

it('offers the archived program a form is still pinned to, and says it is retired', () => {
	const root = group({
		mode: 'pinned',
		retired: { value: 'prg_gala', label: 'Gala appeal' }
	});

	const values = options(root, PROGRAM).map((option) => option.value);
	// last, after the active ones: it is the choice this form holds rather than one on offer.
	expect(values).toEqual(['', 'prg_water', 'prg_school', 'prg_gala']);
	expect(options(root, PROGRAM).at(-1)?.textContent).toBe('No longer offered: Gala appeal');
});

it.each([false, true])('submits the only program directly, archived %s', async (archived) => {
	const program = { value: 'prg_water', label: 'Clean water' };
	const root = group(
		archived ? { programs: [], retired: program, mode: 'pinned' } : { programs: [program] }
	);
	if (!archived) await choose(root, 'pinned');
	expect(options(root, MODE).find((option) => option.value === 'pinned')?.textContent).toBe(
		archived ? 'Archived program: Clean water' : 'Clean water'
	);
	expect(root.querySelector('select[name="program_id"]')).toBeNull();
	expect(submitted(root)).toEqual([
		['program_mode', 'pinned'],
		['program_id', 'prg_water']
	]);
	await choose(root, 'none');
	expect(submitted(root)).toEqual([
		['program_mode', 'none'],
		['program_id', '']
	]);
});

it('sends both program fields without offering a choice when no program exists', () => {
	const root = group({ programs: [] });
	expect(root.querySelector('select')).toBeNull();
	expect(submitted(root)).toEqual([
		['program_mode', 'none'],
		['program_id', '']
	]);
});

it('keeps an existing donor choice without offering a new pin when the last program retires', () => {
	const root = group({ programs: [], mode: 'choice' });
	expect(options(root, MODE).map((o) => o.value)).toEqual(['none', 'choice']);
	expect(submitted(root)).toEqual([
		['program_mode', 'choice'],
		['program_id', '']
	]);
});

it('shows a program refusal on the mode box when a sole program collapses the program picker', () => {
	const root = group({
		programs: [{ value: 'prg_water', label: 'Clean water' }],
		mode: 'pinned',
		programErrors: ['that program is no longer active']
	});

	expect(root.querySelector('select[name="program_id"]')).toBeNull();
	expect(root.querySelector(`[id="${boxErrorId(MODE)}"]`)?.textContent).toBe(
		'that program is no longer active'
	);
	expect(select(root, MODE).getAttribute('aria-invalid')).toBe('true');
});

it('keeps a program refusal visible when no active programs remain', () => {
	const root = group({
		programs: [],
		mode: 'none',
		programErrors: ['that program is no longer active']
	});

	expect(root.querySelector(`[id="${boxErrorId(MODE)}"]`)?.textContent).toBe(
		'that program is no longer active'
	);
	expect(select(root, MODE).getAttribute('aria-invalid')).toBe('true');
});

it('says a refusal under the box it belongs to, and marks that box alone', () => {
	const root = group({ mode: 'pinned', programErrors: ['is required'] });

	expect(root.querySelector(`[id="${boxErrorId(PROGRAM)}"]`)?.textContent).toBe('is required');
	expect(select(root, PROGRAM).getAttribute('aria-invalid')).toBe('true');
	expect(select(root, MODE).getAttribute('aria-invalid')).not.toBe('true');
});

it('draws a marked value in a refusal as code rather than showing the marks', () => {
	const root = group({ modeErrors: ['must be one of `none`, `pinned` or `choice`'] });

	const said = root.querySelector(`[id="${boxErrorId(MODE)}"]`);
	expect(said?.textContent).not.toContain('`');
	expect([...(said?.querySelectorAll('code') ?? [])].map((code) => code.textContent)).toEqual([
		'none',
		'pinned',
		'choice'
	]);
});
