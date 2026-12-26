import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, useFetcher, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { SITE_CHOICE_FORM_ID } from '$lib/forms/giving-choice-input';
import { UNREACHED } from '../unreached';
import { type SiteOfferDrawn, SiteWaysToGive } from './site-ways-to-give';

// the site's payment methods and cadences on /admin/payments, which save themselves: what a change
// puts on the screen, what it sends, and what is left when a save is refused or never arrives.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OFFER: SiteOfferDrawn = {
	methods: ['card', 'paypal', 'venmo', 'crypto'],
	frequencies: ['one_time', 'monthly', 'yearly'],
	choice: null,
	wallets: ['apple_pay', 'google_pay']
};

/**
 * the block over what `read` answers each time the screen reads itself, beside a card with a press
 * of its own, each save handed to `answer` and each press of the card's to `press`, which may hold it
 * as long as they like.
 */
function screenOver(
	read: (nth: number) => SiteOfferDrawn | Promise<SiteOfferDrawn>,
	answer: (body: FormData) => unknown = saved,
	press: () => unknown = () => ({})
) {
	const posted: FormData[] = [];
	const reads = { count: 0 };
	const Stub = createRoutesStub([
		{
			path: '/admin/payments',
			loader: () => {
				reads.count += 1;
				return read(reads.count);
			},
			HydrateFallback: () => null,
			action: async ({ request }) => {
				const body = await request.formData();
				if (body.get('card') !== null) return press();
				posted.push(body);
				return answer(body);
			},
			Component: () => {
				const card = useFetcher({ key: 'card' });
				return createElement(
					'div',
					null,
					createElement(SiteWaysToGive, { offer: useLoaderData<SiteOfferDrawn>() }),
					createElement(
						'button',
						{
							id: 'card',
							type: 'button',
							onClick: () => card.submit({ card: 'on' }, { method: 'post' })
						},
						'Enable stocks'
					)
				);
			}
		}
	]);
	return { ...mount(Stub), posted, reads };
}

/** the block over `offer`, which never moves. */
function screen(offer: SiteOfferDrawn, answer: (body: FormData) => unknown = saved) {
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			path: '/admin/payments',
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				return answer(body);
			},
			Component: () => createElement(SiteWaysToGive, { offer })
		}
	]);
	return { ...mount(Stub), posted };
}

function mount(Stub: ReturnType<typeof createRoutesStub>) {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: ['/admin/payments'] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return { root };
}

const saved = () => ({ choice: 'saved' });

/** a refusal as the action answers one. */
const refusal = (error: Record<string, string[]>, status = 400, beside = {}) =>
	data(
		{ form: { id: SITE_CHOICE_FORM_ID, result: { status: 'error', error } }, ...beside },
		{ status }
	);

const box = (root: HTMLElement, label: string) => {
	const found = [...root.querySelectorAll('input')].find((input) =>
		[...(input.labels ?? [])].some((one) => one.textContent?.trim() === label)
	);
	if (found === undefined) throw new Error(`no box labelled ${label}`);
	return found;
};

/** each method's name with whether it is ticked, in the order the rows stand. */
const rows = (root: HTMLElement) =>
	[...root.querySelectorAll('li')].map((row) => [
		row.querySelector('label')?.textContent,
		row.querySelector('input')?.checked
	]);

const names = (root: HTMLElement) => rows(root).map(([name]) => name);

async function tick(root: HTMLElement, label: string) {
	await act(async () => box(root, label).click());
}

/** the row's grip pressed with an arrow key. */
async function move(root: HTMLElement, name: string, key: 'ArrowUp' | 'ArrowDown') {
	const grip = root.querySelector<HTMLButtonElement>(`button[aria-label^="Reorder ${name},"]`);
	if (grip === null) throw new Error(`no grip for ${name}`);
	await act(async () => {
		grip.focus();
		grip.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
	});
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

const chosen = (body: FormData | undefined) => ({
	methods: body?.getAll('payment_methods'),
	frequencies: body?.getAll('frequencies')
});

describe('what it draws', () => {
	it('ticks everything in the default order on a site that has chosen nothing', () => {
		const { root } = screen(OFFER);

		expect(rows(root)).toEqual([
			['Card', true],
			['PayPal', true],
			['Venmo', true],
			['Crypto', true]
		]);
		expect(['One-time', 'Monthly', 'Yearly'].map((name) => box(root, name).checked)).toEqual([
			true,
			true,
			true
		]);
	});

	it('puts the chosen methods first, in their order, and holds the grip of one left out', () => {
		const { root } = screen({
			...OFFER,
			choice: { paymentMethods: ['paypal', 'card'], frequencies: ['one_time', 'yearly'] }
		});

		expect(rows(root)).toEqual([
			['PayPal', true],
			['Card', true],
			['Venmo', false],
			['Crypto', false]
		]);
		expect(
			[...root.querySelectorAll('li button')].map((grip) => grip.hasAttribute('disabled'))
		).toEqual([false, false, true, true]);
		expect(box(root, 'Monthly').checked).toBe(false);
	});

	it.each([
		['no method can be taken here', { methods: [] }],
		['one method can, given once', { methods: ['card'], frequencies: ['one_time'] }]
	] as const)('draws nothing where %s', (_, over) => {
		expect(screen({ ...OFFER, ...over }).root.textContent).toBe('');
	});

	it('leaves how often out where no gift can repeat', () => {
		const { root } = screen({ ...OFFER, methods: ['card', 'venmo'], frequencies: ['one_time'] });

		expect(rows(root)).toHaveLength(2);
		expect(root.querySelector('input[value="monthly"]')).toBeNull();
	});

	it('refuses nothing it was handed: a choice short of a method is told of once it is changed', async () => {
		const { root } = screen({
			...OFFER,
			choice: { paymentMethods: ['stock'], frequencies: ['one_time'] }
		});
		expect(root.querySelector('[role="alert"]')).toBeNull();

		await tick(root, 'Yearly');
		expect(root.querySelector('[role="alert"]')?.textContent).toContain(
			'Tick at least one payment method'
		);
	});
});

describe('a change', () => {
	it('is on the screen at once and saved without a press', async () => {
		const { root, posted } = screen(OFFER);

		await move(root, 'Card', 'ArrowDown');
		expect(names(root)).toEqual(['PayPal', 'Card', 'Venmo', 'Crypto']);
		expect(root.querySelector('[role="status"]')?.textContent).toBe(
			'Card moved to position 2 of 4'
		);
		await settle();

		expect(posted).toHaveLength(1);
		expect(posted[0]?.get(WHICH_FORM)).toBe(SITE_CHOICE_FORM_ID);
		expect(chosen(posted[0])).toEqual({
			methods: ['paypal', 'card', 'venmo', 'crypto'],
			frequencies: ['one_time', 'monthly', 'yearly']
		});
	});

	it('made while another is being saved is sent after it, so the last one is what is stored', async () => {
		const held: (() => void)[] = [];
		const { root, posted } = screen(
			OFFER,
			() => new Promise((resolve) => held.push(() => resolve(saved())))
		);

		await move(root, 'Crypto', 'ArrowUp');
		await move(root, 'Crypto', 'ArrowUp');
		await tick(root, 'Venmo');
		await settle();
		expect(names(root)).toEqual(['Card', 'Crypto', 'PayPal', 'Venmo']);
		expect(posted).toHaveLength(1);

		held.shift()?.();
		await vi.waitFor(() => expect(posted).toHaveLength(2));
		held.shift()?.();
		await settle();

		expect(posted).toHaveLength(2);
		expect(chosen(posted[1]).methods).toEqual(['card', 'crypto', 'paypal']);
		expect(names(root)).toEqual(['Card', 'Crypto', 'PayPal', 'Venmo']);
	});
});

describe('the screen reading itself again', () => {
	it('is not asked for by a save, which no other card on it depends on', async () => {
		const { root, posted, reads } = screenOver(() => OFFER);
		await settle();
		expect(reads.count).toBe(1);

		await tick(root, 'Venmo');
		await settle();

		expect(posted).toHaveLength(1);
		expect(reads.count).toBe(1);
	});

	it('is asked for by a save sent while another press is out, which can land over that one’s read', async () => {
		const pressed: (() => void)[] = [];
		const saves: (() => void)[] = [];
		const reads: (() => void)[] = [];
		const withStock = { ...OFFER, methods: [...OFFER.methods, 'stock'] } as const;
		const { root } = screenOver(
			(nth) => (nth === 1 ? OFFER : new Promise((resolve) => reads.push(() => resolve(withStock)))),
			() => new Promise((resolve) => saves.push(() => resolve(saved()))),
			() => new Promise((resolve) => pressed.push(() => resolve({})))
		);
		await settle();

		await act(async () => root.querySelector<HTMLButtonElement>('#card')?.click());
		await tick(root, 'Venmo');
		await settle();
		// the press lands, and its read is still out when the save does.
		for (const landing of [pressed, saves, reads]) {
			await act(async () => {
				for (const land of landing) land();
			});
			await settle();
		}

		expect(names(root)).toContain('Stocks');
	});

	it('draws a method turned on below it, and keeps a tick made meanwhile', async () => {
		// each read after the first waits, and answers what was saved before the tick below.
		const waiting: (() => void)[] = [];
		const withStock = { ...OFFER, methods: [...OFFER.methods, 'stock'] } as const;
		const { root, posted } = screenOver((nth) =>
			nth === 1 ? OFFER : new Promise((resolve) => waiting.push(() => resolve(withStock)))
		);
		await settle();

		await act(async () => root.querySelector<HTMLButtonElement>('#card')?.click());
		await tick(root, 'Venmo');
		await settle();
		await act(async () => {
			for (const answer of waiting) answer();
		});
		await settle();

		expect(rows(root)).toEqual([
			['Card', true],
			['PayPal', true],
			['Venmo', false],
			['Crypto', true],
			['Stocks', true]
		]);
		await tick(root, 'Yearly');
		await settle();
		expect(chosen(posted[1]).methods).toEqual(['card', 'paypal', 'crypto', 'stock']);
	});
});

it('leaves a method that cannot be taken today in its place, while others are moved or unticked', async () => {
	const { root, posted } = screen({
		...OFFER,
		choice: { paymentMethods: ['paypal', 'ach', 'card', 'venmo'], frequencies: ['one_time'] }
	});
	const order = async () => {
		await settle();
		return posted.at(-1)?.getAll('payment_methods_order').slice(0, 4);
	};

	await tick(root, 'PayPal');
	expect(await order()).toEqual(['paypal', 'ach', 'card', 'venmo']);

	await tick(root, 'PayPal');
	await move(root, 'Card', 'ArrowUp');
	expect(names(root).slice(0, 2)).toEqual(['Card', 'PayPal']);
	await move(root, 'Card', 'ArrowDown');
	expect(await order()).toEqual(['paypal', 'ach', 'card', 'venmo']);
});

describe('a choice that cannot stand', () => {
	it('is told why under the box it is about and sent nowhere, until it is put right', async () => {
		const { root, posted } = screen({
			...OFFER,
			choice: { paymentMethods: ['card', 'venmo'], frequencies: ['one_time', 'monthly'] }
		});

		await tick(root, 'Card');
		await settle();
		const said = root.querySelector('[role="alert"]');
		expect([...(said?.children ?? [])].map((line) => line.textContent)).toEqual([
			'Monthly needs a method that repeats',
			'Tick Card or PayPal, or untick Monthly.',
			'Not saved'
		]);
		expect(box(root, 'Monthly').getAttribute('aria-invalid')).toBe('true');
		expect(box(root, 'Monthly').getAttribute('aria-describedby')).toBe(said?.id);
		expect(box(root, 'One-time').hasAttribute('aria-invalid')).toBe(false);
		expect(posted).toHaveLength(0);

		await tick(root, 'PayPal');
		await settle();
		expect(root.querySelector('[role="alert"]')).toBeNull();
		expect(chosen(posted[0])).toEqual({
			methods: ['venmo', 'paypal'],
			frequencies: ['one_time', 'monthly']
		});
	});

	it('names the form it would stop, with the way to it, and keeps the tick as it was made', async () => {
		const { root } = screen(OFFER, () =>
			refusal({ payment_methods: ['This leaves no way to give on Spring gala'] }, 400, {
				stopped: { id: 'frm_gala', name: 'Spring gala', campaignId: null }
			})
		);

		await tick(root, 'Venmo');
		await settle();

		const said = root.querySelector('[role="alert"]');
		expect(said?.textContent).toContain('This leaves no way to give on Spring gala');
		expect(said?.querySelector('a')?.getAttribute('href')).toBe('/admin/forms/frm_gala');
		expect(box(root, 'Venmo').checked).toBe(false);
		expect(box(root, 'Venmo').getAttribute('aria-invalid')).toBe('true');

		// another tick is still a change over the one that stopped it, and the reason stands meanwhile.
		await tick(root, 'Yearly');
		expect(root.querySelector('[role="alert"]')?.textContent).toBe(said?.textContent);
		await settle();
		expect(box(root, 'Venmo').getAttribute('aria-invalid')).toBe('true');
		expect(box(root, 'Yearly').hasAttribute('aria-invalid')).toBe(false);
	});

	it('is told of nothing once the tick it was refused for is put back', async () => {
		const answers = [
			() =>
				refusal({ frequencies: ['This leaves no way to give on Spring gala'] }, 400, {
					stopped: { id: 'frm_gala', name: 'Spring gala', campaignId: null }
				}),
			saved
		];
		const { root, posted } = screen(OFFER, () => answers.shift()?.());

		await tick(root, 'One-time');
		await settle();
		const said = root.querySelector('[role="alert"]');
		expect(box(root, 'One-time').getAttribute('aria-describedby')).toBe(said?.id);

		await tick(root, 'One-time');
		await settle();
		expect(posted).toHaveLength(2);
		expect(root.querySelector('[role="alert"]')).toBeNull();
	});

	it('sends to the campaign where the form it would stop is a campaign’s', async () => {
		const { root } = screen(OFFER, () =>
			refusal({ payment_methods: ['This leaves no way to give on Winter meals'] }, 400, {
				stopped: { id: 'frm_meals', name: 'Winter meals', campaignId: 'pag_meals' }
			})
		);

		await tick(root, 'Venmo');
		await settle();

		expect(root.querySelector('[role="alert"] a')?.getAttribute('href')).toBe(
			'/admin/campaigns/pag_meals'
		);
	});
});

it('puts back what is stored where a save never reached the server, and says so', async () => {
	const answers = [saved, () => refusal({ '': [UNREACHED] }, 503)];
	const { root, posted } = screen(OFFER, () => answers.shift()?.());

	await move(root, 'PayPal', 'ArrowUp');
	await settle();
	await move(root, 'Crypto', 'ArrowUp');
	await settle();

	expect(posted).toHaveLength(2);
	expect(names(root)).toEqual(['PayPal', 'Card', 'Venmo', 'Crypto']);
	expect(root.querySelector('[role="alert"]')?.textContent).toBe(UNREACHED);
});

it('sends a change made while a save was failing to get there, with that save’s own in it', async () => {
	const held: ((answer: unknown) => void)[] = [];
	const { root, posted } = screen(OFFER, () => new Promise((resolve) => held.push(resolve)));

	await tick(root, 'Venmo');
	await tick(root, 'Crypto');
	held.shift()?.(refusal({ '': [UNREACHED] }, 503));
	await vi.waitFor(() => expect(posted).toHaveLength(2));
	held.shift()?.(saved());
	await settle();

	expect(chosen(posted[1]).methods).toEqual(['card', 'paypal']);
	expect(rows(root).map(([, on]) => on)).toEqual([true, true, false, false]);
	expect(root.querySelector('[role="alert"]')).toBeNull();
});
