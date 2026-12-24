import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { WRITE_FAILED } from '$lib/admin/settings/settings-card';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { UNREACHED } from '$lib/admin/unreached';
import SupporterCampaigns from './_app.admin.settings_.supporter-campaigns';

// The switch saves each change immediately. Only a rejected change needs a message.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = '/admin/settings/supporter-campaigns';

type Drawn = Parameters<typeof SupporterCampaigns>[0]['loaderData'];

/** the tab drawn over a stored setting, which a post replaces unless `answer` refuses it. */
function screen(over: Partial<Drawn> = {}, answer: unknown = null) {
	const posted: FormData[] = [];
	const drawn: Drawn = { enabled: true, ...over };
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
	const box = root.querySelector<HTMLInputElement>('input[role="switch"]');
	if (box === null) throw new Error('no switch on the screen');
	return { root, box, posted };
}

const press = (it: HTMLElement) => act(async () => it.click());

describe('the Supporter campaigns tab of Settings', () => {
	it('names the switch and explains what turning it off does', () => {
		const { root, box } = screen();

		expect([...root.querySelectorAll('h1')].map((h1) => h1.textContent)).toEqual(['Settings']);
		expect(root.querySelector(`#${box.getAttribute('aria-labelledby')}`)?.textContent).toBe(
			'Allow supporter campaigns'
		);
		expect(root.querySelector(`#${box.getAttribute('aria-describedby')}`)?.textContent).toBe(
			'Turning this off stops new campaigns. Live campaigns stay live.'
		);
	});

	it.each([
		{ stored: true, sent: null },
		{ stored: false, sent: 'on' }
	])('saves a switch from $stored immediately and quietly', async ({ stored, sent }) => {
		const { box, posted } = screen({ enabled: stored });
		expect(box.checked).toBe(stored);

		await press(box);

		expect(posted.map((body) => body.get('enabled'))).toEqual([sent]);
		expect(box.checked).toBe(!stored);
		expect(await toasts()).toEqual([]);
	});

	it('shows the requested state, keeps focus and ignores another press while saving', async () => {
		const { box, posted } = screen({}, new Promise(() => {}));
		const status = box.parentElement?.querySelector('[role="status"]');
		expect(status?.textContent).toBe('');
		box.focus();
		await press(box);
		expect(status?.textContent).toBe('Saving…');
		expect(box.checked).toBe(false);
		expect(box.getAttribute('aria-disabled')).toBe('true');

		await press(box);

		expect(posted).toHaveLength(1);
		expect(box.checked).toBe(false);
		expect(document.activeElement).toBe(box);
	});

	it.each([
		{ enabled: true, said: 'Save the Organization page first, then turn supporter campaigns off.' },
		{ enabled: false, said: WRITE_FAILED },
		{ enabled: true, said: UNREACHED }
	])('returns to the saved value and reports “$said”', async ({ enabled, said }) => {
		const { box } = screen(
			{ enabled },
			{
				form: {
					id: 'settings-supporter-campaigns',
					result: { status: 'error', error: { '': [said] } }
				}
			}
		);

		await press(box);

		expect(box.checked).toBe(enabled);
		expect(await toasts()).toEqual([said]);
	});
});
