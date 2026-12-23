import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, redirect } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import NewDonationForm from './_app.admin.forms.new';

// the amount row editor and the submit, pressed.
//
// what it covers: adding and removing a suggested-amount row on the screen that makes a donation
// form. the rows are form state — `form.insert` and `form.remove` over
// `fields.suggested_amounts.getFieldList()` — which reaches no action and so is invisible to every
// db spec in the tree. a row editor that stopped inserting, or that dropped the row after the one
// pressed, would ship with the suite green.
//
// and what the submit does to itself while its own write is in flight, which is invisible to a
// db spec for the same reason: the payload is unchanged either way, and what a native
// `disabled` costs is the focus of the operator standing on the button.
//
// mounted rather than rendered to a string, and that is why this file is in the dom pool: the
// intents are handled by conform inside a submit event, so a row is added by a press and by
// nothing else. a `renderToStaticMarkup` can read the attributes the controls carry and never what
// pressing one does, which is the whole of the behaviour.
//
// it is not the `/admin` browser spec AGENTS.md bans: it mounts in happy-dom, and nothing here reads
// a computed style, and the one class named is read to find the draft band's sentence, never as
// appearance. The cases check the submitted fields, their labels and values, and the draft
// notice when a blocker prevents publishing.
//
// the action never settles unless a case answers it, so a press that does reach it leaves the
// screen mid-flight rather than re-rendering over the evidence — which is what the pending-state
// cases read. the one that answers redirects to the list, and holds the screen in the `loading`
// phase the list is read in. an intent submission is not one of those presses: it is
// `formNoValidate` and conform stops it before react router sees it, so an added row that reached
// the network would be a different defect from the one this file is here for, and a case of its
// own holds that it does not.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 */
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

/**
 * the boxes with nothing typed and one blank amount row.
 *
 * not the seed `NEW_FORM` publishes, which fills the bounds and opens three amount rows: the row
 * editor is what this file reads, and it is read from one row so that adding and removing are
 * counted against a group whose starting size is not itself under test.
 */
const EMPTY_FORM = {
	name: '',
	status: 'draft',
	program_mode: 'none',
	program_id: '',
	min_minor: '',
	max_minor: '',
	suggested_amounts: [''],
	benefit_description: '',
	benefit_value_minor: '',
	allowed_origins: []
} as const;

/**
 * the same boxes filled in the way an operator would leave them.
 *
 * every rule in `FORM_INPUT_FORM` passes on these, which is what a case about the pending state
 * needs: conform validates in the browser before react router sees the submit, so a seed with a
 * blank box would be refused on the press and no navigation would ever start.
 */
const FILLED_FORM = {
	...EMPTY_FORM,
	name: 'Spring appeal',
	min_minor: '5',
	max_minor: '100',
	suggested_amounts: ['25']
} as const;

/**
 * the screen as a deployment that is ready to make a form serves it, opened on `values`.
 *
 * one suggested site and none selected. a form can be made before it has a site.
 * nothing here is a blocker unless `readiness` says so, which turns the form into a draft.
 *
 * `answer` is what the action returns once it has counted the press. by default it never settles,
 * so a press that did reach the action leaves the screen mid-flight rather than re-rendering over
 * the evidence. the list a created form redirects to is routed with a loader that never settles
 * either, so an answer that redirects holds the screen in the `loading` phase the landing is read
 * in.
 *
 * `deployer` is whose session draws it: the deployer's by default, a member's when false.
 */
function screen(
	values: Record<string, unknown> = EMPTY_FORM,
	answer: () => unknown = () => new Promise<never>(() => {}),
	readiness: unknown = null,
	deployer = true
): {
	root: HTMLElement;
	posted: string[];
} {
	const posted: string[] = [];
	const Stub = createRoutesStub([
		{
			path: '/admin/forms/new',
			Component: () =>
				createElement(NewDonationForm as never, {
					loaderData: {
						readiness,
						deployer,
						sites: [{ site: 'https://example.org', forms: ['Gala'] }],
						ownSite: 'https://give.example.org',
						programs: [],
						values,
						currency: 'USD'
					},
					actionData: undefined,
					params: {},
					matches: []
				}),
			action: () => {
				posted.push('post');
				return answer();
			}
		},
		{
			path: '/admin/forms',
			loader: () => new Promise<never>(() => {})
		}
	]);
	return { root: mount(createElement(Stub, { initialEntries: ['/admin/forms/new'] })), posted };
}

/** every amount box, in the order the screen draws them. */
function amountBoxes(root: HTMLElement): HTMLInputElement[] {
	return [...root.querySelectorAll('input[name^="suggested_amounts"]')] as HTMLInputElement[];
}

/** the amount box at `index`, which is what a case types into. */
function amountBox(root: HTMLElement, index: number): HTMLInputElement {
	const box = amountBoxes(root)[index];
	if (box === undefined) throw new Error(`the screen drew no amount box at position ${index}`);
	return box;
}

/** the control that adds a row. found by its accessible name, the way an operator finds it. */
function addControl(root: HTMLElement): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find(
		(b) => b.textContent?.trim() === 'Add an amount'
	);
	if (found === undefined) throw new Error('the screen drew no control that adds an amount');
	return found as HTMLButtonElement;
}

/** the control that drops the row at `index`, which says which row it is and nothing else does. */
function removeControl(root: HTMLElement, index: number): HTMLButtonElement {
	const label = `Remove suggested amount ${index + 1}`;
	const found = root.querySelector(`button[aria-label="${label}"]`);
	if (found === null) throw new Error(`the screen drew no control labelled "${label}"`);
	return found as HTMLButtonElement;
}

/**
 * the control that writes the form, found by the name it carries at rest.
 *
 * the same node keeps the label swap, so a case holds the reference across the press it made.
 */
function submitControl(root: HTMLElement): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find(
		(b) => b.textContent?.trim() === 'Add donation form'
	);
	if (found === undefined) throw new Error('the screen drew no control that adds a donation form');
	return found;
}

/**
 * types into a box the way a keystroke does.
 *
 * through the prototype setter, which is what react's own change tracking reads — assigning
 * `box.value` leaves it believing the box still holds what it rendered.
 */
function type(box: HTMLInputElement, value: string): void {
	act(() => {
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		setter?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** presses a control and lets the form settle, which is what carries the intent to conform. */
function press(button: HTMLButtonElement): void {
	act(() => {
		button.click();
	});
}

it('draws one empty amount box with nothing to remove', () => {
	const { root } = screen();

	// the one row the fixture holds, and a lone row draws no Remove: dropping it would leave the
	// group with nothing to type into, which is a state the editor has no shape for.
	expect(amountBoxes(root).map((b) => b.name)).toEqual(['suggested_amounts[0]']);
	expect(root.querySelector('button[aria-label^="Remove suggested amount"]')).toBeNull();
});

it('adds an amount box, indexed after the boxes already there', () => {
	const { root } = screen();

	press(addControl(root));

	// the index is the whole of it: two boxes sharing a name is one value in the submitted body,
	// and a second box that reused index 0 would silently overwrite the first amount.
	expect(amountBoxes(root).map((b) => b.name)).toEqual([
		'suggested_amounts[0]',
		'suggested_amounts[1]'
	]);
});

it('keeps what is already typed when a box is added', () => {
	const { root } = screen();

	type(amountBox(root, 0), '25');
	press(addControl(root));

	const boxes = amountBoxes(root);
	// the press is a submit event, and a submit that re-seeded the boxes from the loader would hand
	// an operator back an empty group every time they added a row.
	expect(boxes.map((b) => b.value)).toEqual(['25', '']);
});

it('draws a Remove on every row the moment there are two', () => {
	const { root } = screen();

	press(addControl(root));

	expect(
		[...root.querySelectorAll('button[aria-label^="Remove suggested amount"]')].map((b) =>
			b.getAttribute('aria-label')
		)
	).toEqual(['Remove suggested amount 1', 'Remove suggested amount 2']);
});

it('removes the row whose own control was pressed', () => {
	const { root } = screen();

	press(addControl(root));
	press(addControl(root));
	type(amountBox(root, 0), '10');
	type(amountBox(root, 1), '25');
	type(amountBox(root, 2), '50');

	press(removeControl(root, 1));

	// the case the whole file is for. an off-by-one in the index the control carries drops a
	// neighbour, and every remaining figure still looks like a figure an operator typed — so the
	// values are what is read, never the count.
	const left = amountBoxes(root);
	expect(left.map((b) => b.value)).toEqual(['10', '50']);
	// and the survivors renumber, because the index is the position in the submitted body rather
	// than an identity the row keeps.
	expect(left.map((b) => b.name)).toEqual(['suggested_amounts[0]', 'suggested_amounts[1]']);
});

it('drops back to one box with no Remove when the second is removed', () => {
	const { root } = screen();

	press(addControl(root));
	press(removeControl(root, 1));

	expect(amountBoxes(root)).toHaveLength(1);
	expect(root.querySelector('button[aria-label^="Remove suggested amount"]')).toBeNull();
});

it('adds and removes without posting anything', () => {
	const { root, posted } = screen();

	press(addControl(root));
	press(removeControl(root, 1));
	press(addControl(root));

	// adding a row is form state, not a write: CLAUDE.md bans a client-side mutation path in /admin,
	// and these two controls are only allowed to be the form's own because they reach no action.
	expect(posted).toEqual([]);
});

it('keeps the pressed submit focusable and focused while the write is in flight', () => {
	const { root, posted } = screen(FILLED_FORM);

	const submit = submitControl(root);
	submit.focus();
	press(submit);

	expect(posted).toEqual(['post']);
	// the native attribute is what takes focus off a control, so the pending state may not reach it:
	// an operator standing on the button they just pressed has to still be standing on it when the
	// dots arrive over the label to say the press was heard.
	expect(submit.disabled).toBe(false);
	expect(submit.getAttribute('aria-busy')).toBe('true');
	expect(document.activeElement).toBe(submit);
	expect(submit.textContent?.trim()).toBe('Add donation form');
});

it('ignores a second press while the write is in flight', () => {
	const { root, posted } = screen(FILLED_FORM);

	const submit = submitControl(root);
	press(submit);
	press(submit);

	// `aria-disabled` is advisory and stops nothing, so the press is closed in the handler: one
	// operator intent that reached the action twice is two donation forms made.
	expect(posted).toEqual(['post']);
});

it('ignores a second press while the redirect to the list is loading', async () => {
	const { root, posted } = screen(FILLED_FORM, () => redirect('/admin/forms'));

	const submit = submitControl(root);
	await act(async () => submit.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(posted).toEqual(['post']);
	// the form is made and the list is being read: the press is still this one's.
	expect(submit.getAttribute('aria-disabled')).toBe('true');

	await act(async () => submit.click());
	expect(posted).toEqual(['post']);
});

// where focus lands after a row is added or dropped. a Remove stands inside the row it drops, so a
// keyboard operator who pressed it is standing on a node that is gone — focus on the page itself,
// which sends them back to the top. the rule is the shared row editor's
// (`@better-giving/operator/components/forms/RepeatingRows`), and these cases hold that this screen
// is drawn through it with the form's real intents.

/** presses a control the way a keyboard does: standing on it first. */
function pressFocused(button: HTMLButtonElement): void {
	act(() => {
		button.focus();
		button.click();
	});
}

/** three rows holding three figures, which is what every focus case starts from. */
function threeRows(): HTMLElement {
	const { root } = screen();
	press(addControl(root));
	press(addControl(root));
	type(amountBox(root, 0), '10');
	type(amountBox(root, 1), '25');
	type(amountBox(root, 2), '50');
	return root;
}

it('puts focus on the box above a middle row that was removed', () => {
	const root = threeRows();

	pressFocused(removeControl(root, 1));

	expect(document.activeElement).toBe(amountBox(root, 0));
	expect(amountBox(root, 0).value).toBe('10');
});

it('puts focus on the box that took the first row’s place when the first is removed', () => {
	const root = threeRows();

	pressFocused(removeControl(root, 0));

	expect(document.activeElement).toBe(amountBox(root, 0));
	expect(amountBox(root, 0).value).toBe('25');
});

it('puts focus on the box above when the last row is removed', () => {
	const root = threeRows();

	pressFocused(removeControl(root, 2));

	expect(document.activeElement).toBe(amountBox(root, 1));
	expect(amountBox(root, 1).value).toBe('25');
});

it('leaves focus on the one box left, which offers no Remove, when the second is removed', () => {
	// a lone row draws no Remove, so the press that would empty the group — and owe focus to Add —
	// is not one this screen offers. the last Remove there is lands on the box that stays.
	const { root } = screen();
	press(addControl(root));

	pressFocused(removeControl(root, 1));

	expect(amountBoxes(root)).toHaveLength(1);
	expect(document.activeElement).toBe(amountBox(root, 0));
	expect(root.querySelector('button[aria-label^="Remove suggested amount"]')).toBeNull();
});

it('puts focus in the new box when an amount is added', () => {
	const { root } = screen();

	pressFocused(addControl(root));

	expect(amountBoxes(root)).toHaveLength(2);
	expect(document.activeElement).toBe(amountBox(root, 1));
});

it('submits the amounts under their indexed names, in the order and with the figures shown', () => {
	const root = threeRows();
	press(addControl(root));
	type(amountBox(root, 3), '100');
	pressFocused(removeControl(root, 1));

	const form = amountBox(root, 0).form;
	if (form === null) throw new Error('the amount boxes stand in no form');
	// the body the action reads, which is built from the boxes' names and values alone: the row
	// editor drawing them is invisible to it, so this is what a remount may not change.
	const body = [...new FormData(form).entries()].filter(([name]) =>
		name.startsWith('suggested_amounts')
	);
	expect(body).toEqual([
		['suggested_amounts[0]', '10'],
		['suggested_amounts[1]', '50'],
		['suggested_amounts[2]', '100']
	]);
});

it('submits what the donor gets back and what it is worth', () => {
	const { root } = screen({
		...FILLED_FORM,
		benefit_description: 'two gala tickets',
		benefit_value_minor: '4'
	});
	const form = root.querySelector<HTMLInputElement>('[name="benefit_description"]')?.form;
	if (form == null) throw new Error('the benefit box stands in no form');

	const body = new FormData(form);
	expect(body.get('benefit_description')).toBe('two gala tickets');
	expect(body.get('benefit_value_minor')).toBe('4');
	expect(body.get('min_minor')).toBe('5');
});

it('says the form will be saved as a draft while a blocker stands, and its submit says so', () => {
	const { root } = screen(EMPTY_FORM, undefined, [
		{ job: 'organisation', severity: 'blocker' },
		{ job: 'processor', severity: 'resolved' }
	]);

	const band = root.querySelector('[role="status"] .adm-banner__word');
	expect(band?.textContent).toBe('This form will be saved as a draft');
	expect(root.textContent).toContain('It can go live once the items above are done.');
	// the hint under the band is the one place that says it: the status box draws no note of its own.
	expect(root.textContent).not.toContain('Live is unavailable');
	// every group is still drawn: the screen loses nothing but Live.
	expect([...root.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual([
		'Name and status',
		'Program',
		'What a donor may give',
		'Sites'
	]);
	const submits = [...root.querySelectorAll('button')].filter((b) => b.type === 'submit');
	expect(submits.map((b) => b.textContent)).toContain('Save as draft');
	expect(submits.map((b) => b.textContent)).not.toContain('Add donation form');
});

it('keeps its own submit on a deployment ready to publish', () => {
	const { root } = screen();

	expect(root.textContent).not.toContain('saved as a draft');
	const submits = [...root.querySelectorAll('button')].filter((b) => b.type === 'submit');
	expect(submits.map((b) => b.textContent)).toContain('Add donation form');
});

it('offers a member only existing sites', async () => {
	const { root } = screen(EMPTY_FORM, undefined, null, false);
	expect(root.querySelector('input[name="new_site"]')).toBeNull();
	const input = root.querySelector<HTMLInputElement>(
		'input[role="combobox"][placeholder="Pick a site"]'
	);
	if (!input) throw new Error('the site picker is missing');
	await act(async () => input.focus());
	await act(async () => {
		input.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
		);
	});
	const suggestions = document.getElementById(input.getAttribute('aria-controls') ?? '');
	expect(suggestions?.querySelector('[role="option"]')?.textContent).toContain('example.org');
});
