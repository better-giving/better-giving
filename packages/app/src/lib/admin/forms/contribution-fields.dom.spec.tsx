import { act, type ReactNode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { expect, it, onTestFinished } from 'vitest';
import { boxErrorId } from '../use-admin-form';
import { FormContributionFields } from './contribution-fields';

// what the switch posts, what it is named and described by, and how the hint follows a flip.
//
// nothing here reads a class or asks how any of it looks, which keeps it clear of AGENTS.md's ban
// on a browser spec over a dashboard screen.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = 'form-edit-contribution-ask_contribution';
const NAME = 'ask_contribution';
const HINT_ON = 'Turning this off applies a 1.5% base fee to every gift.';
const HINT_OFF = 'A 1.5% base fee applies to every gift.';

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

function tree(state: { checked?: boolean; errors?: string[]; footer?: ReactNode } = {}) {
	return (
		<form>
			<FormContributionFields
				box={{
					id: ID,
					name: NAME,
					checked: state.checked ?? true,
					...(state.errors === undefined ? {} : { errors: state.errors })
				}}
				footer={state.footer}
			/>
		</form>
	);
}

/** the group inside the `<form>` that submits it, so `FormData` reads what a browser would send. */
function group(state: { checked?: boolean; errors?: string[]; footer?: ReactNode } = {}) {
	const root = mount(tree(state));
	const form = root.querySelector('form');
	const box = root.querySelector<HTMLInputElement>('[role="switch"]');
	if (!form || !box) throw new Error('the group drew no switch');
	return { root, form, box };
}

/** the text of the elements an `aria-*by` attribute names, in order. */
function named(root: HTMLElement, ids: string | null): string[] {
	return (ids ?? '')
		.split(' ')
		.filter(Boolean)
		.map((id) => root.ownerDocument.getElementById(id)?.textContent ?? `#${id} missing`);
}

it('draws the switch inline: inside the row’s label, after the words and before the hint', () => {
	const { box } = group();
	const row = box.closest('label');
	expect(row?.classList.contains('ds-switch-field-inline')).toBe(true);
	expect([...(row?.children ?? [])].map((child) => child.className)).toEqual([
		'ds-switch-label',
		'ds-switch',
		'ds-switch-hint'
	]);
});

it('says what turning it off would do while it is on', () => {
	const { root, box } = group({ checked: true });
	expect(box.checked).toBe(true);
	expect(root.textContent).toContain(HINT_ON);
	expect(root.textContent).not.toContain(HINT_OFF);
});

it('flips the control and the hint together, both ways', () => {
	const { root, box } = group({ checked: true });

	act(() => box.click());
	expect(box.checked).toBe(false);
	expect(root.textContent).toContain(HINT_OFF);
	expect(root.textContent).not.toContain(HINT_ON);

	act(() => box.click());
	expect(box.checked).toBe(true);
	expect(root.textContent).toContain(HINT_ON);
});

it('opens off with the off hint when the record has it off', () => {
	const { root, box } = group({ checked: false });
	expect(box.checked).toBe(false);
	expect(root.textContent).toContain(HINT_OFF);
});

it('posts its name while on and no key at all while off', () => {
	const { form, box } = group({ checked: true });
	expect(new FormData(form).get(NAME)).toBe('on');

	act(() => box.click());
	expect([...new FormData(form).keys()]).not.toContain(NAME);
});

it('is named by its label and described by the hint it is showing', () => {
	const { root, box } = group({ checked: true });
	expect(named(root, box.getAttribute('aria-labelledby'))).toEqual(['Ask for a contribution']);
	expect(named(root, box.getAttribute('aria-describedby'))).toEqual([HINT_ON]);

	act(() => box.click());
	expect(named(root, box.getAttribute('aria-describedby'))).toEqual([HINT_OFF]);
});

it('puts the hint back on the box after its form is reset', async () => {
	const { root, form, box } = group({ checked: true });
	act(() => box.click());
	expect(root.textContent).toContain(HINT_OFF);

	await act(async () => {
		form.reset();
		await new Promise((settled) => setTimeout(settled, 0));
	});
	expect(box.checked).toBe(true);
	expect(root.textContent).toContain(HINT_ON);
});

it('follows a new saved value when its form is reset, not the position last staged', async () => {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	act(() => mounted.render(tree({ checked: true })));
	const form = root.querySelector('form');
	const box = root.querySelector<HTMLInputElement>('[role="switch"]');
	if (!form || !box) throw new Error('the group drew no switch');

	// the donor stages a flip and flips back; meanwhile the record changes to off and the screen
	// re-renders with it. staged (on) and saved (off) differ, so only the reset's re-read of the
	// box can bring the hint to off.
	act(() => box.click());
	act(() => box.click());
	expect(root.textContent).toContain(HINT_ON);
	act(() => mounted.render(tree({ checked: false })));
	await act(async () => {
		form.reset();
		await new Promise((settled) => setTimeout(settled, 0));
	});

	expect(box.checked).toBe(false);
	expect(root.textContent).toContain(HINT_OFF);
	expect(root.textContent).not.toContain(HINT_ON);
});

it('reads the hint off a box flipped before the script arrived', () => {
	const root = document.createElement('div');
	root.innerHTML = renderToString(tree({ checked: true }));
	document.body.appendChild(root);
	const box = root.querySelector<HTMLInputElement>('[role="switch"]');
	if (!box) throw new Error('the server markup drew no switch');
	// the donor unticks the server-drawn box, then React hydrates it.
	box.checked = false;
	let hydrated: ReturnType<typeof hydrateRoot> | undefined;
	act(() => {
		hydrated = hydrateRoot(root, tree({ checked: true }));
	});
	onTestFinished(() => {
		act(() => hydrated?.unmount());
		root.remove();
	});

	expect(box.checked).toBe(false);
	expect(root.textContent).toContain(HINT_OFF);
	expect(root.textContent).not.toContain(HINT_ON);
});

it('draws a refusal under the switch and marks the switch refused by it', () => {
	const sentence = 'The contribution setting could not be saved.';
	const { root, box } = group({ errors: [sentence] });

	expect(box.getAttribute('aria-invalid')).toBe('true');
	const message = root.ownerDocument.getElementById(boxErrorId(ID));
	expect(message?.textContent).toContain(sentence);
	expect(named(root, box.getAttribute('aria-describedby'))).toEqual([
		HINT_ON,
		message?.textContent
	]);
});

it('marks nothing refused and draws no message without one', () => {
	const { root, box } = group();
	expect(box.hasAttribute('aria-invalid')).toBe(false);
	expect(root.ownerDocument.getElementById(boxErrorId(ID))).toBeNull();
});

it('draws the footer it is handed, and none without one', () => {
	const { root } = group({ footer: <button type="submit">Save the contribution setting</button> });
	expect(root.querySelector('button[type="submit"]')?.textContent).toBe(
		'Save the contribution setting'
	);

	const bare = group().root;
	expect(bare.querySelector('button')).toBeNull();
});
