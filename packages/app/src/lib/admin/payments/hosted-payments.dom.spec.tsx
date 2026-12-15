import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { AdminActionData } from '$lib/admin/use-admin-form';
import {
	HOSTED_PAYMENTS_FORM_ID,
	NO_FREQUENCY,
	NO_PAYMENT_METHOD
} from '$lib/payments/hosted-payments-form';
import { HostedPayments, type HostedPaymentsProps } from './hosted-payments';

// the hosted Payments body, mounted inside a stub because its form does not render without a
// router. the look is PM acceptance; what is held here is what the screen does.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALL_ON: Pick<HostedPaymentsProps, 'paymentMethods' | 'frequencies'> = {
	paymentMethods: (['card', 'ach', 'paypal', 'venmo', 'daf', 'crypto'] as const).map((method) => ({
		method,
		on: true
	})),
	frequencies: (['one_time', 'monthly', 'yearly'] as const).map((frequency) => ({
		frequency,
		on: true
	}))
};

type Drawn = {
	readonly rows?: Pick<HostedPaymentsProps, 'paymentMethods' | 'frequencies'>;
	readonly landed?: boolean;
	/** handed straight to the component in place of the stub action's answer. */
	readonly actionData?: AdminActionData;
};

async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	}
}

/** the screen drawn, and the bodies that reached the action. */
async function screen(drawn: Drawn = {}) {
	const posted: FormData[] = [];
	const loaded = { ...(drawn.rows ?? ALL_ON), landed: drawn.landed ?? false };
	const Stub = createRoutesStub([
		{
			id: 'payments',
			path: '/admin/payments',
			loader: () => loaded,
			action: async ({ request }) => {
				posted.push(await request.formData());
				return null;
			},
			Component: function Payments() {
				const data = useLoaderData() as typeof loaded;
				const answered = useActionData() as AdminActionData;
				return createElement(HostedPayments, {
					...data,
					actionData: 'actionData' in drawn ? drawn.actionData : answered
				});
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() =>
		mounted.render(
			createElement(Stub, {
				initialEntries: ['/admin/payments'],
				hydrationData: { loaderData: { payments: loaded } }
			})
		)
	);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	await settle();
	return { root, posted };
}

function section(root: HTMLElement, heading: string): HTMLElement {
	const found = [...root.querySelectorAll('section')].find(
		(s) => s.querySelector('h2')?.textContent === heading
	);
	if (found === undefined) throw new Error(`no section headed ${heading}`);
	return found;
}

const switches = (within: Element) => [
	...within.querySelectorAll<HTMLInputElement>('input[role="switch"]')
];

function button(root: HTMLElement, words: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((b) => b.textContent === words);
	if (found === undefined) throw new Error(`no button reading ${words}`);
	return found;
}

function textOf(root: HTMLElement, ids: string | null): string | undefined {
	return ids
		?.split(' ')
		.map((id) => root.querySelector(`#${CSS.escape(id)}`)?.textContent)
		.join(' ');
}

describe('the hosted payments screen', () => {
	it('draws a row only for each entry it is given, in order', async () => {
		const { root } = await screen({
			rows: {
				paymentMethods: [
					{ method: 'paypal', on: true },
					{ method: 'card', on: false }
				],
				frequencies: [{ frequency: 'one_time', on: true }]
			}
		});

		expect(switches(section(root, 'Payment methods')).map((s) => [s.value, s.checked])).toEqual([
			['paypal', true],
			['card', false]
		]);
		expect(switches(section(root, 'How often')).map((s) => s.value)).toEqual(['one_time']);
	});

	it('reads each row switch, title, sub-line, named by the title and described by the sub-line', async () => {
		const { root } = await screen();
		const methods = section(root, 'Payment methods');
		const group = methods.querySelector('[role="group"]');
		const daf = switches(methods).find((s) => s.value === 'daf');
		const row = daf?.closest('label');

		expect(textOf(root, group?.getAttribute('aria-labelledby') ?? null)).toBe('Payment methods');
		expect([...(row?.children ?? [])].map((c) => c.className)).toEqual([
			'ds-switch ds-switch-xs',
			'ds-switch-label',
			'ds-switch-hint'
		]);
		expect(daf?.name).toBe('payment_methods');
		expect(textOf(root, daf?.getAttribute('aria-labelledby') ?? null)).toBe('Donor-advised fund');
		expect(textOf(root, daf?.getAttribute('aria-describedby') ?? null)).toBe(
			'Donors recommend a grant from their fund. One-time gifts only.'
		);

		const monthly = switches(section(root, 'How often')).find((s) => s.value === 'monthly');
		expect(monthly?.name).toBe('frequencies');
		expect(textOf(root, monthly?.getAttribute('aria-labelledby') ?? null)).toBe('Monthly');
		expect(monthly?.hasAttribute('aria-describedby')).toBe(false);
	});

	it('states no rule before a save, and offers neither press while nothing changed', async () => {
		const { root } = await screen();

		expect(root.querySelector('[role="alert"]')).toBeNull();
		expect(root.textContent).not.toContain('must stay on');
		expect(button(root, 'Discard').getAttribute('aria-disabled')).toBe('true');
		expect(button(root, 'Save').getAttribute('aria-disabled')).toBe('true');
	});

	it('opens both presses once a switch is turned, and Discard puts it back', async () => {
		const { root } = await screen();
		const ach = switches(root).find((s) => s.value === 'ach');
		await act(async () => ach?.click());

		expect(ach?.checked).toBe(false);
		expect(button(root, 'Discard').hasAttribute('aria-disabled')).toBe(false);
		expect(button(root, 'Save').hasAttribute('aria-disabled')).toBe(false);

		await act(async () => button(root, 'Discard').click());
		await settle();
		expect(ach?.checked).toBe(true);
		expect(button(root, 'Save').getAttribute('aria-disabled')).toBe('true');
	});

	it.each([
		['Payment methods', 'How often', NO_PAYMENT_METHOD],
		['How often', 'Payment methods', NO_FREQUENCY]
	])(
		'refuses a save with every switch under %s off, there and nowhere else',
		async (heading, other, said) => {
			const { root, posted } = await screen();
			const list = section(root, heading);
			for (const s of switches(list)) await act(async () => s.click());
			await act(async () => button(root, 'Save').click());
			await settle();

			expect(posted).toEqual([]);
			const alert = list.querySelector('[role="alert"]');
			expect(alert?.textContent).toBe(said);
			// under the group, rather than above it.
			expect(list.querySelector('[role="group"]')?.nextElementSibling).toBe(alert);
			expect(section(root, other).querySelector('[role="alert"]')).toBeNull();
			expect(document.activeElement).toBe(switches(list)[0]);
			// what was typed stays as typed.
			expect(switches(list).every((s) => !s.checked)).toBe(true);
			expect(switches(section(root, other)).every((s) => s.checked)).toBe(true);
		}
	);

	it('sends the switches that are on when the save is allowed', async () => {
		const { root, posted } = await screen();
		await act(async () =>
			switches(root)
				.find((s) => s.value === 'venmo')
				?.click()
		);
		await act(async () => button(root, 'Save').click());
		await settle();

		expect(posted).toHaveLength(1);
		expect(posted[0]?.getAll('payment_methods')).toEqual([
			'card',
			'ach',
			'paypal',
			'daf',
			'crypto'
		]);
		expect(posted[0]?.getAll('frequencies')).toEqual(['one_time', 'monthly', 'yearly']);
	});

	it('shows Saved in place of the presses once a save has landed', async () => {
		const { root } = await screen({ landed: true });

		expect(button(root, 'Saved').getAttribute('aria-disabled')).toBe('true');
		expect([...root.querySelectorAll('button')].some((b) => b.textContent === 'Discard')).toBe(
			false
		);
	});

	it('draws a refusal from the server under the list it names', async () => {
		const { root } = await screen({
			actionData: {
				form: {
					id: HOSTED_PAYMENTS_FORM_ID,
					result: {
						status: 'error',
						initialValue: { payment_methods: ['card'] },
						error: { frequencies: [NO_FREQUENCY] }
					}
				}
			}
		});

		expect(section(root, 'How often').querySelector('[role="alert"]')?.textContent).toBe(
			NO_FREQUENCY
		);
		expect(section(root, 'Payment methods').querySelector('[role="alert"]')).toBeNull();
	});
});
