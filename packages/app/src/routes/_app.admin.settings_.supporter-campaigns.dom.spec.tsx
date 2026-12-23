import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import SupporterCampaigns from './_app.admin.settings_.supporter-campaigns';

// the Supporter campaigns tab as the route mounts it: its one box, when its presses open, what
// Submit changes sends, and how a save or a refusal is said.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = '/admin/settings/supporter-campaigns';

type Drawn = Parameters<typeof SupporterCampaigns>[0]['loaderData'];

/** the tab drawn over a stored setting, which a post replaces unless `answer` refuses it. */
function screen(over: Partial<Drawn> = {}, answer: unknown = null) {
	const posted: FormData[] = [];
	const drawn: Drawn = { enabled: true, saved: null, ...over };
	let stored = drawn;
	const Stub = createRoutesStub([
		{
			id: 'supporter-campaigns',
			path: SCREEN,
			loader: () => stored,
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				if (answer === null) stored = { ...stored, enabled: body.get('enabled') === 'on' };
				return answer;
			},
			Component: () =>
				createElement(SupporterCampaigns as never, {
					loaderData: useLoaderData(),
					actionData: useActionData(),
					params: {},
					matches: []
				})
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() =>
		mounted.render(
			withToasts(
				createElement(Stub, {
					initialEntries: [SCREEN],
					hydrationData: { loaderData: { 'supporter-campaigns': drawn } }
				})
			)
		)
	);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
	if (box === null) throw new Error('no box on the screen');
	return { root, box, posted };
}

function button(root: HTMLElement, words: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((b) => b.textContent === words);
	if (found === undefined) throw new Error(`no button reading ${words}`);
	return found;
}

const shut = (root: HTMLElement) =>
	['Reset changes', 'Submit changes'].map(
		(words) => button(root, words).getAttribute('aria-disabled') === 'true'
	);

const press = (it: HTMLElement) => act(async () => it.click());

describe('the Supporter campaigns tab of Settings', () => {
	it('draws the box as stored, named by its own words', () => {
		const { root, box } = screen({ enabled: false });

		expect([...root.querySelectorAll('h1')].map((h1) => h1.textContent)).toEqual(['Settings']);
		expect(box.checked).toBe(false);
		expect(box.closest('label')?.textContent).toBe(
			'Allow campaigns to be created on behalf of your nonprofit'
		);
		expect(root.querySelector(`#${box.getAttribute('aria-describedby')}`)?.textContent).toBe(
			'By opting in, people will be able to create campaigns on your behalf. Turning it off stops new campaigns. Ones already live stay live.'
		);
	});

	it('opens its presses on a change, and Reset changes puts the box back', async () => {
		const { root, box } = screen();
		expect(shut(root)).toEqual([true, true]);

		await press(box);
		expect(shut(root)).toEqual([false, false]);

		await press(button(root, 'Reset changes'));
		expect(box.checked).toBe(true);
		expect(shut(root)).toEqual([true, true]);
	});

	it.each([
		{ stored: true, sent: null },
		{ stored: false, sent: 'on' }
	])('sends the box as left on Submit changes, from $stored', async ({ stored, sent }) => {
		const { root, box, posted } = screen({ enabled: stored });

		await press(box);
		expect(posted).toEqual([]);
		await press(button(root, 'Submit changes'));

		expect(posted.map((body) => body.get('enabled'))).toEqual([sent]);
	});

	it('closes both presses while a save runs, and Reset changes puts nothing back', async () => {
		const { root, box } = screen({}, new Promise(() => {}));

		await press(box);
		await press(button(root, 'Submit changes'));
		expect(shut(root)).toEqual([true, true]);
		expect(button(root, 'Submit changes').getAttribute('aria-busy')).toBe('true');

		await press(button(root, 'Reset changes'));
		expect(box.checked).toBe(false);
	});

	it('holds what was stored once a save has landed, with both presses closed', async () => {
		const { root, box } = screen();

		await press(box);
		await press(button(root, 'Submit changes'));

		expect(box.checked).toBe(false);
		expect(shut(root)).toEqual([true, true]);
	});

	it('says a refused save on the card and keeps the box as left', async () => {
		const said = 'Save the Organization section first, then turn supporter campaigns off.';
		const { root, box } = screen(
			{},
			{
				form: {
					id: 'settings-supporter-campaigns',
					result: { status: 'error', initialValue: {}, error: { '': [said] } }
				}
			}
		);

		await press(box);
		await press(button(root, 'Submit changes'));

		expect(root.querySelector('.ds-card [role="alert"]')?.textContent).toContain(said);
		expect(box.checked).toBe(false);
		expect(await toasts()).toEqual([]);
	});

	it('says a landed save in a toast', async () => {
		screen({ enabled: false, saved: 'supporter-campaigns' });

		expect(await toasts()).toEqual(['Settings updated']);
	});
});
