import { act, createElement, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, useFetcher, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { chosen } from '$lib/forms/giving-choice.testing';
import { type FormOnSite, SITE_CHOICE_FORM_ID } from '$lib/forms/giving-choice-input';
import { UNREACHED } from '../unreached';
import { type SiteOfferDrawn, SiteWaysToGive } from './site-ways-to-give';

// the site's ways to give on /admin/payments, which save themselves: what a change puts on the screen,
// what it sends, which boxes can't change, and what is left when a save is refused or never arrives.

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
					createElement(SiteWaysToGive, { offer: useLoaderData<SiteOfferDrawn>(), forms: [] }),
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

/** the block over `offer`, which never moves, on a site with `forms`. */
function screen(
	offer: SiteOfferDrawn,
	answer: (body: FormData) => unknown = saved,
	forms: readonly FormOnSite[] = []
) {
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			path: '/admin/payments',
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				return answer(body);
			},
			Component: () => createElement(SiteWaysToGive, { offer, forms })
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
const refusal = (error: Record<string, string[]>, status = 400) =>
	data({ form: { id: SITE_CHOICE_FORM_ID, result: { status: 'error', error } } }, { status });

/** the words naming `box`, its row and then its column. */
const named = (root: HTMLElement, box: HTMLInputElement) =>
	(box.getAttribute('aria-labelledby') ?? '')
		.split(' ')
		.map((id) => root.querySelector(`[id="${id}"]`)?.textContent);

const box = (root: HTMLElement, method: string, often = 'One-time') => {
	const found = [...root.querySelectorAll('input')].find(
		(input) => named(root, input).join(' ') === `${method} ${often}`
	);
	if (found === undefined) throw new Error(`no box for ${method} ${often}`);
	return found;
};

/** each method's name with the columns ticked in its row, in the order the rows stand. */
const rows = (root: HTMLElement) =>
	[...root.querySelectorAll('li')].map((row) => [
		row.querySelector('[data-ds-name]')?.textContent,
		...[...row.querySelectorAll('input')]
			.filter(({ checked }) => checked)
			.map((input) => named(root, input)[1])
	]);

const names = (root: HTMLElement) => rows(root).map(([name]) => name);

async function tick(root: HTMLElement, method: string, often?: string) {
	await act(async () => box(root, method, often).click());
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

const ALL = ['One-time', 'Monthly', 'Yearly'];

const sent = (body: FormData | undefined) => body?.getAll('ways_to_give');

describe('what it draws', () => {
	it('ticks everything in the default order on a site that has chosen nothing', () => {
		const { root } = screen(OFFER);

		expect(rows(root)).toEqual([
			['Card', ...ALL],
			['PayPal', ...ALL],
			['Venmo', 'One-time'],
			['Crypto', 'One-time']
		]);
		expect(
			box(root, 'Card').closest('li')?.querySelector('[role="img"]')?.getAttribute('aria-label')
		).toBe('Apple Pay and Google Pay');
	});

	it('draws the saved order and ticks, and holds the grip of a method turned off', () => {
		const { root } = screen({
			...OFFER,
			choice: [
				{ method: 'paypal', frequencies: ['one_time', 'yearly'] },
				{ method: 'venmo', frequencies: [] },
				{ method: 'card', frequencies: ['monthly'] }
			]
		});

		expect(rows(root)).toEqual([['PayPal', 'One-time', 'Yearly'], ['Venmo'], ['Card', 'Monthly']]);
		expect(
			[...root.querySelectorAll('li button')].map((grip) => grip.hasAttribute('disabled'))
		).toEqual([false, true, false]);
	});

	it.each([
		['no method can be taken here', { methods: [] }],
		['one method can, given once', { methods: ['card'], frequencies: ['one_time'] }]
	] as const)('draws nothing where %s', (_, over) => {
		expect(screen({ ...OFFER, ...over }).root.textContent).toBe('');
	});

	it('leaves the repeating columns out where no gift can repeat', () => {
		const { root } = screen({ ...OFFER, methods: ['card', 'venmo'], frequencies: ['one_time'] });

		expect(rows(root)).toEqual([
			['Card', 'One-time'],
			['Venmo', 'One-time']
		]);
		expect(root.textContent).not.toContain('Monthly');
	});
});

describe('a change', () => {
	it('is on the screen at once and saved without a press', async () => {
		const { root, posted } = screen(OFFER);

		await move(root, 'Card', 'ArrowDown');
		expect(names(root)).toEqual(['PayPal', 'Card', 'Venmo', 'Crypto']);
		expect(
			[...root.querySelectorAll('li button')].map((grip) => grip.getAttribute('aria-label'))
		).toEqual([
			'Reorder PayPal, position 1 of 4',
			'Reorder Card, position 2 of 4',
			'Reorder Venmo, position 3 of 4',
			'Reorder Crypto, position 4 of 4'
		]);
		expect(root.querySelector('[role="status"]')?.textContent).toBe(
			'Card moved to position 2 of 4'
		);
		await settle();

		expect(posted).toHaveLength(1);
		expect(posted[0]?.get(WHICH_FORM)).toBe(SITE_CHOICE_FORM_ID);
		expect(posted[0]?.getAll('ways_to_give_order').slice(0, 2)).toEqual(['paypal', 'card']);
		expect(sent(posted[0])).toHaveLength(8);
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
		expect(sent(posted[1])).not.toContain('venmo:one_time');
		const drawn: readonly unknown[] = OFFER.methods;
		expect(
			posted[1]?.getAll('ways_to_give_order').filter((method) => drawn.includes(method))
		).toEqual(['card', 'crypto', 'paypal', 'venmo']);
		expect(names(root)).toEqual(['Card', 'Crypto', 'PayPal', 'Venmo']);
	});

	it('made as the answer to a save lands is kept and saved', async () => {
		const posted: FormData[] = [];
		let pressed = false;
		const Stub = createRoutesStub([
			{
				path: '/admin/payments',
				action: async ({ request }) => {
					posted.push(await request.formData());
					return saved();
				},
				Component: () => {
					const { data: answer } = useFetcher({ key: SITE_CHOICE_FORM_ID });
					// runs once the answer is drawn and before the block has read it.
					useLayoutEffect(() => {
						if (answer === undefined || pressed) return;
						pressed = true;
						box(document.body, 'Crypto').click();
					});
					return createElement(SiteWaysToGive, { offer: OFFER, forms: [] });
				}
			}
		]);
		const { root } = mount(Stub);

		await tick(root, 'Venmo');
		await settle();

		expect(rows(root).slice(2)).toEqual([['Venmo'], ['Crypto']]);
		expect(posted).toHaveLength(2);
		expect(sent(posted[1])).not.toContain('crypto:one_time');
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
			['Card', ...ALL],
			['PayPal', ...ALL],
			['Venmo'],
			['Crypto', 'One-time'],
			['Stocks', 'One-time']
		]);
		await tick(root, 'Card', 'Yearly');
		await settle();
		expect(sent(posted[1])).toContain('stock:one_time');
		expect(sent(posted[1])).not.toContain('venmo:one_time');
	});
});

it('leaves a method that cannot be taken today in its place, while others are moved or unticked', async () => {
	const { root, posted } = screen({
		...OFFER,
		choice: chosen(['paypal', 'ach', 'card', 'venmo'])
	});
	const order = async () => {
		await settle();
		return posted.at(-1)?.getAll('ways_to_give_order').slice(0, 4);
	};

	await tick(root, 'PayPal');
	expect(await order()).toEqual(['paypal', 'ach', 'card', 'venmo']);

	await tick(root, 'PayPal');
	await move(root, 'Card', 'ArrowUp');
	expect(names(root).slice(0, 2)).toEqual(['Card', 'PayPal']);
	await move(root, 'Card', 'ArrowDown');
	expect(await order()).toEqual(['paypal', 'ach', 'card', 'venmo']);
});

it('leaves a method turned off unticked at a frequency that is set up after', async () => {
	const onceOnly: SiteOfferDrawn = {
		...OFFER,
		methods: ['card', 'ach'],
		frequencies: ['one_time']
	};
	const { root, posted } = screenOver((nth) =>
		nth === 1 ? onceOnly : { ...onceOnly, frequencies: OFFER.frequencies }
	);
	await settle();

	await tick(root, 'Bank account');
	await settle();
	await act(async () => root.querySelector<HTMLButtonElement>('#card')?.click());
	await settle();

	expect(rows(root)).toEqual([['Card', ...ALL], ['Bank account']]);
	await tick(root, 'Card', 'Yearly');
	await settle();
	expect(sent(posted[1])).toEqual(['card:one_time', 'card:monthly']);
});

/** what the list is described by, a line each, and nothing where nothing stands under it. */
const under = (root: HTMLElement) => {
	const id = root.querySelector('ul')?.getAttribute('aria-describedby');
	return [...root.querySelectorAll(`[id="${id}"] p`)].map((line) => line.textContent);
};

describe('a box that cannot change', () => {
	const held = (root: HTMLElement, method: string, often?: string) =>
		box(root, method, often).getAttribute('aria-disabled') === 'true';
	const gala = {
		name: 'Spring gala',
		campaignId: null,
		givingChoice: chosen(['paypal']),
		givesBack: false
	};
	const galaSays = [
		'One-time gifts by PayPal are all the Spring gala form takes.',
		'Add another way to give there first.'
	];

	it('is the last one ticked, and a press on it says why and saves nothing', async () => {
		const { root, posted } = screen({ ...OFFER, choice: chosen(['card', 'venmo']) });
		expect(held(root, 'Card')).toBe(false);

		await tick(root, 'Venmo');
		await settle();
		expect(held(root, 'Card')).toBe(true);
		expect(held(root, 'Venmo')).toBe(false);

		await tick(root, 'Card');
		expect(under(root)).toEqual(['Donors need at least one way to give']);
		expect(box(root, 'Card').checked).toBe(true);
		expect(posted).toHaveLength(1);

		await tick(root, 'Venmo');
		expect(under(root)).toEqual([]);
	});

	it('is all that a form takes, and a press on it says which', async () => {
		const { root, posted } = screen(OFFER, saved, [gala]);
		expect(held(root, 'PayPal')).toBe(true);
		expect(held(root, 'PayPal', 'Monthly')).toBe(false);

		await tick(root, 'PayPal');
		expect(document.activeElement).toBe(box(root, 'PayPal'));
		expect(under(root)).toEqual(galaSays);
		expect(posted).toHaveLength(0);

		await tick(root, 'Crypto');
		expect(held(root, 'PayPal')).toBe(true);
		expect(under(root)).toEqual([]);
	});

	it('shares its place under the list with a refused save, the later one standing', async () => {
		const answers: ((answer: unknown) => void)[] = [];
		const { root } = screen(OFFER, () => new Promise((resolve) => answers.push(resolve)), [gala]);

		await tick(root, 'Venmo');
		await tick(root, 'PayPal');
		expect(under(root)).toEqual(galaSays);

		answers.shift()?.(refusal({ '': [UNREACHED] }, 503));
		await settle();
		expect(held(root, 'PayPal')).toBe(true);
		expect(under(root)).toEqual([UNREACHED]);

		await tick(root, 'PayPal');
		expect(under(root)).toEqual(galaSays);
	});

	it('is read out from a region that stood empty, and again on a second press', async () => {
		const { root } = screen({ ...OFFER, choice: chosen(['card']) });
		const why = 'Donors need at least one way to give';
		// the list's own region, which tells of a moved row, has no id.
		const region = root.querySelector('[role="status"][id]');
		expect(region?.textContent).toBe('');

		await tick(root, 'Card');
		expect(region?.textContent).toBe(why);
		const said = region?.firstChild;

		// a screen reader says nothing of words left as they were.
		await tick(root, 'Card');
		expect(region?.textContent).toBe(why);
		expect(region?.firstChild).not.toBe(said);
	});

	it('brings what it says into view, which can stand below a small window', async () => {
		const shown: (string | null)[] = [];
		vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
			shown.push(this.textContent);
		});
		const { root } = screen({ ...OFFER, choice: chosen(['card']) });

		await tick(root, 'Card');
		expect(shown).toEqual(['Donors need at least one way to give']);
	});
});

it('puts back what is stored where the server refuses a change, and says why under the list', async () => {
	const why = 'One-time gifts by Venmo are all the Spring gala form takes.';
	const answers = [() => refusal({ ways_to_give: [why] }), saved];
	const { root, posted } = screen(OFFER, () => answers.shift()?.());

	await tick(root, 'Venmo');
	await settle();

	expect(box(root, 'Venmo').checked).toBe(true);
	const list = root.querySelector('ul');
	expect(root.querySelector(`[id="${list?.getAttribute('aria-describedby')}"]`)?.textContent).toBe(
		why
	);

	await tick(root, 'Crypto');
	await settle();
	expect(posted).toHaveLength(2);
	expect(root.textContent).not.toContain(why);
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
	expect(root.textContent).toContain(UNREACHED);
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

	expect(sent(posted[1])).not.toContain('venmo:one_time');
	expect(sent(posted[1])).not.toContain('crypto:one_time');
	expect(rows(root).slice(2)).toEqual([['Venmo'], ['Crypto']]);
	expect(root.textContent).not.toContain(UNREACHED);
});

describe('when the list stands alone on its screen (plain)', () => {
	it('shows the self-hosted note by default and omits it when plain, keeping the list named and saving changes', async () => {
		const defaultMounted = screen(OFFER, () => saved());
		expect(defaultMounted.root.textContent).toContain(
			'Only payment methods set up above show here.'
		);

		const posted: FormData[] = [];
		const Stub = createRoutesStub([
			{
				path: '/admin/payments',
				action: async ({ request }) => {
					posted.push(await request.formData());
					return { choice: 'saved' as const };
				},
				Component: () => createElement(SiteWaysToGive, { offer: OFFER, forms: [], plain: true })
			}
		]);
		const { root } = mount(Stub);

		expect(root.textContent).not.toContain('Only payment methods set up above show here.');
		const heading = root.querySelector('h2');
		expect(heading?.textContent).toBe('Ways to give');
		expect(heading?.id).toBeTruthy();
		expect(root.querySelector('section')?.getAttribute('aria-labelledby')).toBe(heading?.id);
		expect(root.querySelector('ul')?.getAttribute('aria-labelledby')).toBe(heading?.id);

		await tick(root, 'Venmo');
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		expect(sent(posted[0])).not.toContain('venmo:one_time');
	});
});
