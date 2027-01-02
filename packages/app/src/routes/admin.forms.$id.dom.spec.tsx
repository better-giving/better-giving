import { act, createElement, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
	createRoutesStub,
	redirect,
	useActionData,
	useLoaderData,
	useNavigate
} from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { colourShown, openPicker, pickColour } from '$lib/admin/colour-picker.testing';
import { toasts } from '$lib/admin/toasts.testing';
import { RESERVE_HEIGHTS, servedConfig } from '$lib/donate/hydrate-form.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import type { ChoosableMethod, GivingChoice } from '$lib/forms/giving-choice';
import { chosen } from '$lib/forms/giving-choice.testing';
import { type FormReadinessLine, liveOffered } from '$lib/forms/readiness';
import DonationForm, { clientAction } from './admin.forms.$id';

// a donation form's record, pressed through the redirect every write on it answers with.
//
// what it covers: both cards' saves and the archive stay held for the whole navigation a press
// started, and not only its `submitting` half. every one of those writes redirects back onto this
// record, and the router spends the redirect's `loading` phase reading it again with the pressed
// control still on the screen. a press that re-armed there sends a second body carrying the version
// the first one moved past — refused as stale, and that refusal cuts off the landing's revalidation
// — or archives a form already archived. neither is visible to the db spec beside this file,
// which drives the action and renders nothing.
//
// and what the record draws for each reading the db spec hands back: the preview, a refusal, an
// archived form, and the line a page load runs.
//
// mounted rather than rendered to a string, because the phase is the router's and exists only
// between a press and a landing.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the preview defines the gift form's element on the document; what it defines is donate-form's.
const gift = vi.hoisted(() => ({ createFormRuntime: vi.fn(), defineDonateForm: vi.fn() }));
vi.mock('@better-giving/form/element', () => gift);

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

const FORM_ID = 'frm_redirectphase1';
const RECORD = `/admin/forms/${FORM_ID}`;

type Loaded = Parameters<typeof DonationForm>[0]['loaderData'];
type Answered = Parameters<typeof DonationForm>[0]['actionData'];
type Giving = NonNullable<Loaded['giving']>;

/** what a landing hands the record beside it: the card it saved, or a create. */
type Landing = { saved?: string | null; created?: boolean };

/**
 * a form stored as `status`, on a deployment ready to take its gifts, or, `blocked`, on one with no
 * organization identity.
 */
function record(
	confirmArchive: boolean,
	status: 'draft' | 'live' = 'draft',
	landing: Landing = {},
	deployer = true,
	blocked = false
): Loaded {
	const readiness: FormReadinessLine[] | null = blocked
		? [{ job: 'organisation', severity: 'blocker' }]
		: null;
	const values = {
		name: 'Spring appeal',
		status,
		program_mode: 'none',
		program_id: '',
		min_minor: '5',
		max_minor: '100',
		suggested_amounts: ['25'],
		benefit_description: 'two gala tickets',
		benefit_value_minor: '4',
		allowed_origins: ['https://example.org']
	};
	return {
		id: FORM_ID,
		name: values.name,
		orgName: 'Hope Shelter',
		raised: '$1,250',
		preview: { kind: 'refused', message: 'The preview could not be loaded.', noMethod: null },
		status,
		currency: 'USD',
		archived: false,
		orgColour: null,
		editor: {
			settingsBoxes: {
				name: values.name,
				status,
				program_mode: 'none',
				program_id: '',
				min_minor: '5',
				max_minor: '100',
				suggested_amounts: ['25'],
				amount_labels: [''],
				benefit_description: 'two gala tickets',
				benefit_value_minor: '4',
				goal_minor: '',
				landing_url: '',
				brand_colour: ''
			},
			originsBoxes: { allowed_origins: ['https://example.org'], new_site: '' }
		},
		values,
		snippet: {
			runtime: '<script src="https://example.org/embed.js"></script>',
			element: `<bg-donate-form form="${FORM_ID}"></bg-donate-form>`
		},
		under: '',
		confirmDisable: false,
		disabledJustNow: false,
		readiness,
		deployer,
		sites: [{ site: 'https://www.charity.org', forms: ['Gala'] }],
		ownSite: 'https://donations.example.org',
		programs: [],
		retiredProgram: null,
		programMode: 'none',
		pinnedProgram: null,
		giving: {
			offered: [{ method: 'card', frequencies: ['one_time'] }],
			wallets: [],
			own: null
		},
		liveOffered: liveOffered(status, readiness),
		giftsBlocked: blocked,
		saved: null,
		created: false,
		archivedJustNow: false,
		confirmArchive,
		version: 1_790_000_000_000,
		...landing
	} as unknown as Loaded;
}

function screen({
	confirmArchive = false,
	status = 'draft' as 'draft' | 'live',
	landing = {} as Landing,
	deployer = true,
	blocked = false,
	fragment = '',
	over = {} as Partial<Loaded>,
	actionData = undefined as Answered
} = {}): {
	root: HTMLElement;
	posted: string[];
	bodies: FormData[];
} {
	const posted: string[] = [];
	const bodies: FormData[] = [];
	// one reading across renders, as the router hands it: a toast is told once per reading.
	const loaderData = { ...record(confirmArchive, status, landing, deployer, blocked), ...over };
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			loader: () => new Promise<never>(() => {}),
			Component: () =>
				createElement(DonationForm as never, {
					loaderData,
					actionData,
					params: { id: FORM_ID },
					matches: []
				}),
			action: async ({ request }) => {
				const body = await request.formData();
				bodies.push(body);
				posted.push(String(body.get(WHICH_FORM)));
				return redirect(RECORD);
			}
		},
		{
			path: '/admin/forms',
			loader: () => new Promise<never>(() => {}),
			Component: () => null
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [confirmArchive ? `${RECORD}?confirm=archive` : `${RECORD}${fragment}`],
			hydrationData: { loaderData: { record: null } }
		})
	);
	return { root, posted, bodies };
}

/** a card's save: both read `Save`, so each is found in its own form. */
function saveIn(root: HTMLElement, card: 'settings' | 'origins'): HTMLButtonElement {
	const form = root.querySelector<HTMLElement>(`#form-edit-${card}`);
	if (form === null) throw new Error(`the screen drew no ${card} card`);
	return buttonReading(form, 'Save');
}

/** the button reading `label`, found the way an operator finds it. */
function buttonReading(root: HTMLElement, label: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((b) => b.textContent === label);
	if (found === undefined) throw new Error(`the screen drew no button reading "${label}"`);
	return found;
}

/**
 * types into a box the way a keystroke does, which is what makes the settings pressable: a
 * card holding nothing to save draws its button closed.
 */
function type(root: HTMLElement, name: string, value: string): void {
	const box = root.querySelector<HTMLInputElement>(`input[name="${name}"]`);
	if (box === null) throw new Error(`the screen drew no box named "${name}"`);
	act(() => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** the box under `label`, by the id its label names. */
function boxUnder(root: HTMLElement, label: string): HTMLElement {
	const id = [...root.querySelectorAll('label')]
		.find((it) => it.textContent === label)
		?.getAttribute('for');
	const box = id ? document.getElementById(id) : null;
	if (box === null) throw new Error(`the screen drew no box under "${label}"`);
	return box;
}

/**
 * chooses a line of the list under `label`. async, because the machine behind the box settles on a
 * microtask.
 */
async function choose(root: HTMLElement, label: string, value: string): Promise<void> {
	await act(async () => boxUnder(root, label).click());
	const line = root.querySelector<HTMLElement>(`[data-part="item"][data-value="${value}"]`);
	if (line === null) throw new Error(`the list under "${label}" holds no ${value}`);
	await act(async () => line.click());
}

/** presses a control, then lets the router carry the press through its action and on. */
async function press(button: HTMLElement): Promise<void> {
	await act(async () => button.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

it('holds the pressed save through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = screen();
	type(root, 'name', 'Spring appeal 2026');
	const save = saveIn(root, 'settings');

	await press(save);
	expect(posted).toEqual(['form-edit-settings']);
	// the action has answered and the record is being read again: the press is still this one's.
	expect(save.getAttribute('aria-disabled')).toBe('true');

	await press(save);
	expect(posted).toEqual(['form-edit-settings']);
});

it('holds the sites’ save through that loading too', async () => {
	const { root, posted } = screen();
	type(root, 'name', 'Spring appeal 2026');
	type(root, 'new_site', 'www.example.org');
	const sites = saveIn(root, 'origins');
	expect(sites.getAttribute('aria-disabled')).not.toBe('true');

	await press(saveIn(root, 'settings'));
	expect(sites.getAttribute('aria-disabled')).toBe('true');

	// the body carries the version the settings have just moved past, so it is refused as stale.
	await press(sites);
	expect(posted).toEqual(['form-edit-settings']);
});

it('opens the settings’ save on a change to any of them, and posts them all', async () => {
	const { root, bodies } = screen();
	expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');

	type(root, 'max_minor', '200');
	await press(saveIn(root, 'settings'));

	const [body] = bodies;
	expect(body?.get('max_minor')).toBe('200');
	expect(body?.get('name')).toBe('Spring appeal');
	expect(body?.get('status')).toBe('draft');
	expect(body?.get('program_mode')).toBe('none');
	expect(body?.get('benefit_description')).toBe('two gala tickets');
	expect(body?.get('benefit_value_minor')).toBe('4');
});

it.each([
	{
		what: 'status',
		change: (root: HTMLElement) => choose(root, 'Status', 'live'),
		field: 'status',
		posts: 'live'
	},
	{
		what: 'program question',
		change: (root: HTMLElement) => choose(root, 'Program', 'choice'),
		field: 'program_mode',
		posts: 'choice'
	},
	{
		what: 'benefit',
		change: async (root: HTMLElement) => type(root, 'benefit_description', 'a tote bag'),
		field: 'benefit_description',
		posts: 'a tote bag'
	},
	{
		what: 'goal',
		change: async (root: HTMLElement) => type(root, 'goal_minor', '250'),
		field: 'goal_minor',
		posts: '250'
	},
	{
		what: 'landing page',
		change: async (root: HTMLElement) =>
			type(root, 'landing_url', 'https://www.example.org/thank-you'),
		field: 'landing_url',
		posts: 'https://www.example.org/thank-you'
	},
	{
		what: 'color',
		change: (root: HTMLElement) => pickColour(root, '#ff5a1f'),
		field: 'brand_colour',
		posts: '#ff5a1f'
	},
	{
		what: 'amount’s label',
		change: async (root: HTMLElement) => type(root, 'amount_labels[0]', 'A meal'),
		field: 'amount_labels[0]',
		posts: 'A meal'
	}
])(
	'opens the settings’ save on the $what alone, and posts it',
	async ({ change, field, posts }) => {
		const { root, bodies } = screen({
			over: { programs: [{ value: 'prg_water', label: 'Clean water' }] }
		});
		expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');

		await change(root);
		expect(saveIn(root, 'settings').getAttribute('aria-disabled')).not.toBe('true');
		await press(saveIn(root, 'settings'));

		expect(bodies).toHaveLength(1);
		expect(bodies[0]?.get(field)).toBe(posts);
	}
);

it('holds the archive through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = screen({ confirmArchive: true });
	expect(root.querySelector('dialog')?.textContent).toContain('Archive Spring appeal?');
	const archive = buttonReading(root, 'Archive form');

	await press(archive);
	expect(posted).toEqual(['form-archive']);
	expect(archive.getAttribute('aria-disabled')).toBe('true');

	// a second archive is refused as already archived, over a form still drawn as editable.
	await press(archive);
	expect(posted).toEqual(['form-archive']);
});

it.each([
	['archive', 'Archive this form', 'Archive form'],
	['disable', 'Disable this form', 'Disable form']
] as const)(
	'holds Cancel and Escape while %s is in flight, leaving the dialog open',
	async (intent, openLabel, label) => {
		const Stub = createRoutesStub([
			{
				id: 'record',
				path: '/admin/forms/:id',
				loader: ({ request }) => {
					const confirm = new URL(request.url).searchParams.get('confirm');
					return {
						...record(confirm === 'archive', 'live'),
						confirmDisable: confirm === 'disable'
					};
				},
				action: () => new Promise<never>(() => {}),
				Component: () =>
					createElement(DonationForm as never, {
						loaderData: useLoaderData(),
						actionData: undefined,
						params: { id: FORM_ID },
						matches: []
					})
			}
		]);
		const root = mount(
			createElement(Stub, {
				initialEntries: [`${RECORD}?confirm=${intent}`],
				hydrationData: {
					loaderData: {
						record: {
							...record(intent === 'archive', 'live'),
							confirmDisable: intent === 'disable'
						}
					}
				}
			})
		);

		// idle: Escape dismisses the dialog.
		await act(async () => {
			root.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(root.querySelector('dialog')).toBeNull();

		const reopen = [...root.querySelectorAll('a')].find((a) => a.textContent === openLabel);
		if (reopen === undefined) throw new Error(`the screen drew no ${openLabel} link`);
		await press(reopen);

		await press(buttonReading(root, label));
		const dialog = root.querySelector('dialog');
		expect(dialog?.hasAttribute('data-busy')).toBe(true);

		const cancel = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Cancel');
		if (cancel === undefined) throw new Error('the question drew no Cancel link');
		expect(cancel.getAttribute('aria-disabled')).toBe('true');

		await press(cancel);
		expect(root.querySelector('dialog')).toBe(dialog);

		await act(async () => {
			dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(root.querySelector('dialog')).toBe(dialog);
	}
);

it.each([
	['archive', 'Archive form'],
	['disable', 'Disable form']
] as const)(
	'shows Not confirmed when %s loses the connection, and clears the refusal while retrying',
	async (intent, label) => {
		let attempt = 0;
		const Stub = createRoutesStub([
			{
				id: 'record',
				path: '/admin/forms/:id',
				loader: () => {
					throw new TypeError('Failed to fetch');
				},
				action: (args) =>
					clientAction({
						...args,
						serverAction: async () => {
							attempt += 1;
							if (attempt === 1) throw new TypeError('Failed to fetch');
							return new Promise<never>(() => {});
						}
					} as never),
				Component: () =>
					createElement(DonationForm as never, {
						loaderData: useLoaderData(),
						actionData: useActionData(),
						params: { id: FORM_ID },
						matches: []
					})
			}
		]);
		const root = mount(
			createElement(Stub, {
				initialEntries: [`${RECORD}?confirm=${intent}`],
				hydrationData: {
					loaderData: {
						record: {
							...record(intent === 'archive', 'live'),
							confirmDisable: intent === 'disable'
						}
					}
				}
			})
		);

		const submit = buttonReading(root, label);
		await press(submit);
		const dialog = root.querySelector('dialog');
		expect(dialog?.textContent).toContain('Not confirmed');
		expect(dialog?.textContent).toContain(
			'That may not have saved: the server couldn’t be reached. Check your connection and press again.'
		);

		await press(submit);
		expect(dialog?.querySelector('[role="alert"]')).toBeNull();
	}
);

it('keeps the editor and typed edits when Save loses the connection', async () => {
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			loader: () => {
				throw new TypeError('Failed to fetch');
			},
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						throw new TypeError('Failed to fetch');
					}
				} as never),
			Component: () =>
				createElement(DonationForm as never, {
					loaderData: useLoaderData(),
					actionData: useActionData(),
					params: { id: FORM_ID },
					matches: []
				})
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [RECORD],
			hydrationData: { loaderData: { record: record(false) } }
		})
	);

	type(root, 'name', 'Spring appeal 2026');
	const save = saveIn(root, 'settings');
	await press(save);

	expect(root.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
		'Spring appeal 2026'
	);
	const said = document.getElementById(save.getAttribute('aria-describedby') ?? '');
	expect(said?.textContent).toContain('Not confirmed');
	expect(said?.textContent).toContain(
		'That may not have saved: the server couldn’t be reached. Check your connection and press again.'
	);
	expect(save.getAttribute('aria-disabled')).toBeNull();
});

it('hands focus back to the link that asked when the question is cancelled', async () => {
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			loader: ({ request }) => record(new URL(request.url).searchParams.has('confirm')),
			Component: () =>
				createElement(DonationForm as never, {
					loaderData: useLoaderData(),
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				})
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [`${RECORD}?confirm=archive`],
			hydrationData: { loaderData: { record: record(true) } }
		})
	);
	const cancel = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Cancel');
	if (cancel === undefined) throw new Error('the question drew no Cancel link');

	await act(async () => cancel.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});

	const ask = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Archive this form');
	expect(ask).toBeDefined();
	expect(document.activeElement).toBe(ask);
});

it('keeps a status refusal visible even when readiness drops before the answer lands', () => {
	const { root } = screen({
		over: { status: 'draft', liveOffered: false },
		actionData: {
			form: {
				id: 'form-edit-settings',
				result: { status: 'error', error: { status: ['Complete setup before activating.'] } }
			}
		} as never
	});

	expect(root.textContent).toContain('Complete setup before activating.');
	expect(boxUnder(root, 'Status').getAttribute('aria-invalid')).toBe('true');
});

it('replaces the confirm step on Escape so Back skips the dismissed Disable dialog', async () => {
	let back: () => void = () => {};
	const Stub = createRoutesStub([
		{ path: '/previous', Component: () => 'Previous page' },
		{
			id: 'record',
			path: '/admin/forms/:id',
			loader: ({ request }) => {
				const params = new URL(request.url).searchParams;
				return {
					...record(false, 'live'),
					confirmDisable: params.get('confirm') === 'disable'
				};
			},
			Component: () => {
				const navigate = useNavigate();
				back = () => {
					void navigate(-1);
				};
				return createElement(DonationForm as never, {
					loaderData: useLoaderData(),
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				});
			}
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: ['/previous', RECORD],
			hydrationData: {
				loaderData: {
					record: record(false, 'live')
				}
			}
		})
	);
	const disableLink = [...root.querySelectorAll('a')].find(
		(a) => a.textContent === 'Disable this form'
	);
	expect(disableLink).toBeDefined();
	if (disableLink) await press(disableLink);

	const dialog = root.querySelector('dialog');
	expect(dialog).not.toBeNull();

	await act(async () => {
		dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
	});
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});

	expect(root.querySelector('dialog')).toBeNull();
	const ask = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Disable this form');
	expect(ask).toBeDefined();
	expect(document.activeElement).toBe(ask);

	await act(async () => {
		back();
	});
	expect(root.textContent).toBe('Previous page');
});

it.each([
	['a settings save', { saved: 'settings' }, ['Form updated']],
	['a sites save', { saved: 'origins' }, ['Form updated']],
	['a create', { created: true }, ['Form created']],
	['a plain visit', {}, []]
])('tells %s in a toast', async (_what, landing, told) => {
	screen({ landing });

	expect(await toasts()).toEqual(told);
});

it('moves focus to the heading after Disable and shows the changed status without a toast', async () => {
	const { root } = screen({ over: { disabledJustNow: true } });
	expect(document.activeElement).toBe(root.querySelector('h1'));
	expect(boxUnder(root, 'Status').textContent).toBe('Inactive');
	expect(await toasts()).toEqual([]);
});

it('keeps the sites’ save closed while nothing in it has changed', async () => {
	const { root, posted } = screen();
	const save = saveIn(root, 'origins');

	expect(save.getAttribute('aria-disabled')).toBe('true');
	await press(save);
	expect(posted).toEqual([]);
});

it('names the organization, the figure and the way back, with the tag as the heading', () => {
	const { root } = screen();

	expect(root.querySelector('h1')?.textContent).toBe('Spring appeal');
	const back = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Forms');
	expect(back?.getAttribute('href')).toBe('/admin/forms');
	expect(root.textContent).toContain('Hope Shelter');
	expect(root.textContent).toContain('$1,250 raised');
});

it('holds Disable while settings or sites have unsaved edits, releases it on revert, and keeps the saved status on save', async () => {
	const { root, bodies, posted } = screen({ status: 'live' });
	expect(root.querySelector('a[href$="?confirm=disable"]')?.getAttribute('href')).toBe(
		`${RECORD}?confirm=disable`
	);
	type(root, 'name', 'Fall appeal');
	const disable = buttonReading(root, 'Disable this form');
	expect(disable.getAttribute('aria-disabled')).toBe('true');
	const heldId = disable.getAttribute('aria-describedby') ?? '';
	expect(document.getElementById(heldId)?.textContent).toBe(
		'Save or discard your changes before disabling this form.'
	);
	await press(disable);
	expect(posted).toEqual([]);
	expect(root.querySelector('a[href$="?confirm=archive"]')?.textContent).toBe('Archive this form');

	type(root, 'name', 'Spring appeal');
	expect(document.getElementById(heldId)).toBeNull();
	expect(root.querySelector('a[href$="?confirm=disable"]')?.textContent).toBe('Disable this form');

	type(root, 'new_site', 'blog.example.org');
	expect(buttonReading(root, 'Disable this form').getAttribute('aria-disabled')).toBe('true');
	type(root, 'new_site', '');
	expect(root.querySelector('a[href$="?confirm=disable"]')?.textContent).toBe('Disable this form');

	type(root, 'name', 'Fall appeal');
	await press(saveIn(root, 'settings'));
	expect(bodies[0]?.get('status')).toBe('live');
});

it('offers the script and element separately and links to the allowed sites', () => {
	const { root } = screen({
		fragment: '?status=active',
		status: 'live',
		over: { under: 'status=active' }
	});
	const snippet = record(false).snippet;
	expect([...root.querySelectorAll('pre')].map((block) => block.textContent)).toEqual([
		snippet?.runtime,
		snippet?.element
	]);
	for (const part of ['script', 'element'])
		expect(
			root.querySelector(`button[aria-label="Copy the ${part} for Spring appeal"]`)
		).not.toBeNull();
	const address = (label: string) =>
		[...root.querySelectorAll('a')].find((a) => a.textContent === label)?.getAttribute('href');
	expect(address('Review allowed sites')).toBe(`${RECORD}?status=active#form-edit-origins`);
	expect(address('Forms')).toBe('/admin/forms?status=active');
	expect(address('Disable this form')).toBe(`${RECORD}?status=active&confirm=disable`);
	expect(address('Archive this form')).toBe(`${RECORD}?status=active&confirm=archive`);
});

it('states where gifts will stop and sends only the disable request once', async () => {
	const { root, posted } = screen({
		status: 'live',
		fragment: '?status=active&confirm=disable',
		over: { under: 'status=active', confirmDisable: true }
	});
	expect(root.querySelector('dialog')?.textContent).toContain('Disable Spring appeal?');
	expect(root.querySelector('dialog')?.textContent).toContain('every site');
	expect(root.querySelector('dialog a')?.getAttribute('href')).toBe(`${RECORD}?status=active`);
	const disable = buttonReading(root, 'Disable form');
	await press(disable);
	await press(disable);
	expect(posted).toEqual(['form-disable']);
});

it('lets a member pick a suggested site and save without posting a typed address', async () => {
	const { root, bodies } = screen({ deployer: false });
	expect(root.querySelector('input[name="new_site"]')).toBeNull();

	const input = root.querySelector<HTMLInputElement>('#form-edit-origins input[role="combobox"]');
	if (!input) throw new Error('the site picker is missing');
	await act(async () => input.focus());
	for (const key of ['ArrowDown', 'Enter']) {
		await act(async () => {
			input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
		});
	}
	await press(saveIn(root, 'origins'));
	expect(bodies[0]?.getAll('allowed_origins')).toEqual([
		'https://example.org',
		'https://www.charity.org'
	]);
	expect(bodies[0]?.has('new_site')).toBe(false);
});

it('lets a member remove the last selected site and save', async () => {
	const { root, bodies } = screen({ deployer: false });
	const remove = root.querySelector<HTMLButtonElement>(
		'#form-edit-origins button[aria-label*="example.org"]'
	);
	if (!remove) throw new Error('the site has no remove button');
	await press(remove);
	await press(saveIn(root, 'origins'));
	expect(bodies[0]?.getAll('allowed_origins')).toEqual([]);
});

it('keeps unsaved sites and the invalid address when Save asks for a correction', async () => {
	const { root, bodies } = screen();
	const site = () => root.querySelector<HTMLInputElement>('input[name="new_site"]');
	const input = site();
	if (!input) throw new Error('the site picker is missing');
	await act(async () => input.focus());
	type(root, 'new_site', 'blog.example.org');
	await act(async () => {
		input.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
		);
	});
	type(root, 'new_site', 'Main website');
	await press(saveIn(root, 'origins'));

	expect(bodies).toHaveLength(0);
	expect(site()?.getAttribute('aria-invalid')).toBe('true');
	expect(site()?.value).toBe('Main website');
	expect(document.activeElement).toBe(site());
	expect(root.querySelector('button[aria-label*="blog.example.org"]')).not.toBeNull();

	type(root, 'new_site', 'www.example.org');
	await press(saveIn(root, 'origins'));
	expect(bodies[0]?.getAll('allowed_origins')).toEqual([
		'https://example.org',
		'https://blog.example.org'
	]);
	expect(bodies[0]?.get('new_site')).toBe('www.example.org');
});

// the reset onto the record a save stored must not leave the sites holding a change nobody made.
it.each([
	{ holds: 'the first site', before: [] },
	{ holds: 'a second site', before: ['https://example.org'] },
	{ holds: 'a third site', before: ['https://example.org', 'https://blog.example.org'] }
])('closes the sites’ save once $holds is typed and saved', async ({ before }) => {
	type Held = { stored: string[]; landing: Landing };
	let held: Held = { stored: before, landing: {} };
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			loader: () => held,
			Component: () => {
				const { stored, landing } = useLoaderData() as Held;
				const loaded = record(false, 'draft', landing);
				return createElement(DonationForm as never, {
					loaderData: {
						...loaded,
						editor: { ...loaded.editor, originsBoxes: { allowed_origins: stored, new_site: '' } }
					},
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				});
			},
			action: async ({ request }) => {
				const body = await request.formData();
				held = {
					stored: [
						...body.getAll('allowed_origins').map(String),
						`https://${body.get('new_site')}`
					],
					landing: { saved: 'origins' }
				};
				return redirect(RECORD);
			}
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [RECORD],
			hydrationData: { loaderData: { record: held } }
		})
	);

	type(root, 'new_site', 'www.example.org');
	await press(saveIn(root, 'origins'));

	expect(held.stored).toEqual([...before, 'https://www.example.org']);
	expect(saveIn(root, 'origins').getAttribute('aria-disabled')).toBe('true');
});

const DISABLED = 'This form has been disabled';

/** the preview as the loader hands it over for a form it could draw. */
const drawn = (config = servedConfig(FORM_ID)) =>
	({ preview: { kind: 'form', config, reserve: RESERVE_HEIGHTS } }) as unknown as Partial<Loaded>;

it('draws the form as a picture nothing can press, and says so where it takes no gifts', async () => {
	const { root: draft } = screen({ over: drawn() });
	expect(draft.querySelector('[inert] bg-donate-form')).not.toBeNull();
	expect(draft.textContent).toContain(DISABLED);

	// each preview imports the gift form. in vitest 4 a second import begun while the first is
	// unanswered can get the real module, not the mock, and the whole form loads behind the cases
	// after this one (https://github.com/vitest-dev/vitest/issues/7040).
	await vi.dynamicImportSettled();

	const { root: live } = screen({ status: 'live', over: drawn() });
	expect(live.querySelector('[inert] bg-donate-form')).not.toBeNull();
	expect(live.textContent).not.toContain(DISABLED);
});

it('says why there is no preview where the form could not be drawn', () => {
	const { root } = screen();

	expect(root.textContent).toContain('The preview could not be loaded.');
	expect(root.querySelector('bg-donate-form')).toBeNull();
});

it('says no payment method is ready, with a way to Payments for the deployer alone', () => {
	const preview = {
		kind: 'refused',
		message: 'This deployment cannot serve.',
		noMethod: 'methods'
	};
	const over = { preview } as unknown as Partial<Loaded>;
	const section = (deployer: boolean) =>
		screen({ deployer, over }).root.querySelector('.adm-formedit__preview');

	const own = section(true);
	expect(own?.textContent).toContain('No payment method is ready for this form.');
	expect(own?.querySelector('a')?.getAttribute('href')).toBe('/admin/payments');

	const member = section(false);
	expect(member?.textContent).toContain('Ask whoever set up this site.');
	expect(member?.textContent).not.toContain('This deployment');
	expect(member?.querySelector('a')).toBeNull();
});

it('says the benefit is why no payment method fits, to the deployer and a member', () => {
	const preview = {
		kind: 'refused',
		message: 'This deployment cannot serve.',
		noMethod: 'benefit'
	};
	const over = { preview } as unknown as Partial<Loaded>;
	const section = (deployer: boolean) =>
		screen({ deployer, over }).root.querySelector('.adm-formedit__preview');
	const why = 'No payment processor set up here can take gifts on a form with a benefit.';

	const own = section(true);
	expect(own?.textContent).toContain(
		`${why} Take the benefit off, or set up Stripe or PayPal in Payments.`
	);
	expect(own?.querySelector('a')?.getAttribute('href')).toBe('/admin/payments');

	const member = section(false);
	expect(member?.textContent).toContain(
		`${why} Take the benefit off, or ask whoever set up this site to add Stripe or PayPal.`
	);
	expect(member?.querySelector('a')).toBeNull();
});

it('sends the deployer to the NOWPayments dashboard where no coin is ready', () => {
	const preview = { kind: 'refused', message: 'This deployment cannot serve.', noMethod: 'coins' };
	const over = { preview } as unknown as Partial<Loaded>;
	const section = (deployer: boolean) =>
		screen({ deployer, over }).root.querySelector('.adm-formedit__preview');

	const own = section(true);
	expect(own?.textContent).toContain(
		'NOWPayments has no coin ready for this form. Switch one on in its dashboard. If one is on already, Payments shows whether the account can be read.'
	);
	expect(own?.querySelector('a')?.getAttribute('href')).toBe('/admin/payments');
	expect(section(false)?.textContent).toContain('Ask whoever set up this site.');
});

it('leaves the reason to the band over the page where that is why there is no preview', () => {
	const { root } = screen({ blocked: true });

	expect(root.textContent).toContain('The preview shows once the items above are done.');
	expect(root.textContent).not.toContain('The preview could not be loaded.');
});

const colourBox = (root: HTMLElement) =>
	root.querySelector<HTMLInputElement>('input[name="brand_colour"]');

it('draws the preview in the colour the field shows, before a save, on the element already up', async () => {
	// the wait below is for this preview's import, not one an earlier case left counted.
	gift.createFormRuntime.mockClear();
	const base = drawn({ ...servedConfig(FORM_ID), brandColour: '#0f766e' });
	const { root } = screen({ over: { ...base, orgColour: '#0f766e' } });
	const element = root.querySelector('bg-donate-form');
	const seed = () =>
		element?.closest<HTMLElement>('[inert]')?.style.getPropertyValue('--donate-primary');
	expect(colourShown(root)).toBe('Organization color');
	expect(seed()).toBe('#0f766e');

	await pickColour(root, '#ff5a1f');
	expect(colourShown(root)).toBe('#FF5A1F');
	expect(seed()).toBe('#ff5a1f');

	await press(buttonReading(root, 'Use organization color'));
	expect(colourShown(root)).toBe('Organization color');
	expect(seed()).toBe('#0f766e');
	expect(colourBox(root)?.value).toBe('');
	expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');
	expect(root.querySelector('bg-donate-form')).toBe(element);

	// the served colour is not in the form's own config, which would draw it where the page sets none
	await vi.waitFor(() => expect(gift.createFormRuntime).toHaveBeenCalled());
	const read = gift.createFormRuntime.mock.lastCall?.[2] as (id: string) => Promise<unknown>;
	expect(await read(FORM_ID)).toMatchObject({ formId: FORM_ID });
	expect(await read(FORM_ID)).not.toHaveProperty('brandColour');
});

it('leaves a form on the organization’s color where the color picked is the one it shows', async () => {
	const { root } = screen({ over: { orgColour: '#0f766e' } });
	await pickColour(root, '#0F766E');

	expect(colourBox(root)?.value).toBe('');
	expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');

	await pickColour(root, '#0f766d');
	expect(colourBox(root)?.value).toBe('#0f766d');
});

it('opens on the color the form was saved with, and clears it to go back', async () => {
	const { editor } = record(false);
	if (editor === null) throw new Error('the record drew no editor');
	const settingsBoxes = { ...editor.settingsBoxes, brand_colour: '#ff5a1f' };
	const { root, bodies } = screen({
		over: { orgColour: '#0f766e', editor: { ...editor, settingsBoxes } }
	});
	expect(colourShown(root)).toBe('#FF5A1F');
	expect(colourBox(root)?.value).toBe('#ff5a1f');

	const back = buttonReading(root, 'Use organization color');
	expect(back.hidden).toBe(false);
	await press(back);
	expect(back.hidden).toBe(true);
	expect(document.activeElement).toBe(root.querySelector('.adm-colour button'));
	await press(saveIn(root, 'settings'));
	expect(bodies[0]?.get('brand_colour')).toBe('');
});

it.each([
	['a mouse', 0],
	['a touch screen', 5]
])(
	'closes the color picker on the field the keyboard moves to, on a device with %s',
	async (_with, points) => {
		vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(points);
		const { root } = screen();
		const hex = (await openPicker(root)).querySelector<HTMLInputElement>('[aria-label="Hex code"]');
		const name = root.querySelector<HTMLInputElement>('input[name="name"]');
		await act(async () => hex?.focus());
		await act(async () => name?.focus());

		await vi.waitFor(() =>
			expect(root.querySelector('.adm-colour button')?.getAttribute('aria-expanded')).toBe('false')
		);
		expect(document.activeElement).toBe(name);
	}
);

it('closes the color picker on a press on plain page, keeps the hex typed, and leaves the keyboard off the control', async () => {
	const { root } = screen();
	const hex = (await openPicker(root)).querySelector<HTMLInputElement>('[aria-label="Hex code"]');
	await act(async () => hex?.focus());
	if (hex !== null) hex.value = '#ff5a1f';
	const plain = root.querySelector('h1');
	if (plain === null) throw new Error('the screen drew no heading');

	// ark starts listening for a press a moment after the picker opens. the keyboard stays in the box
	// through the press, as it does on a page's scrollbar.
	await vi.waitFor(async () => {
		await act(async () => plain.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
		expect(root.querySelector('.adm-colour button')?.getAttribute('aria-expanded')).toBe('false');
	});
	expect(colourBox(root)?.value).toBe('#ff5a1f');
	// ark's own close puts the keyboard on the control a frame or two after.
	await act(() => new Promise((done) => setTimeout(done, 60)));
	expect(document.activeElement).not.toBe(root.querySelector('.adm-colour button'));
});

it('starts a drag on the hue from the hex typed before it', async () => {
	const { root } = screen({ over: { orgColour: '#0f766e' } });
	const panel = await openPicker(root);
	const hex = panel.querySelector<HTMLInputElement>('[aria-label="Hex code"]');
	const hue = panel.querySelector<HTMLElement>('.adm-colour__track');
	if (hue === null) throw new Error('the color picker drew no hue');
	vi.spyOn(hue, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 10));
	await act(async () => hex?.focus());
	if (hex !== null) hex.value = '#804040';
	await act(async () =>
		hue.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 240 }))
	);

	// the typed color's depth at the hue pressed.
	expect(colourBox(root)?.value).toBe('#404080');
});

it('keeps the hex box out of the form, whose refused save puts the keyboard on a nameless box', async () => {
	const { root } = screen();
	const hex = (await openPicker(root)).querySelector<HTMLInputElement>('[aria-label="Hex code"]');
	// what a browser reads as no form at all; this file's document reads it as the form around the box.
	expect(hex?.getAttribute('form')).toBe('');
});

it('tells the browser not to fill the color in on the way back to the page', () => {
	// filled in, the box would post a color left unsaved that the control does not show.
	expect(colourBox(screen().root)?.autocomplete).toBe('off');
});

it('keeps the hue a gray was left on through the hex box', async () => {
	const { root } = screen({ over: { orgColour: '#808080' } });
	const panel = await openPicker(root);
	const hue = panel.querySelector('[role="slider"][aria-label="hue"]');
	const hex = panel.querySelector<HTMLInputElement>('[aria-label="Hex code"]');
	await act(async () =>
		hue?.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
	);
	await act(async () => hex?.focus());
	await act(async () => hex?.blur());

	expect(hue?.getAttribute('aria-valuenow')).toBe('10');
	expect(colourBox(root)?.value).toBe('');
});

it('moves the hue a little on Page Up and Page Down', async () => {
	const { root } = screen({ over: { orgColour: '#0f766e' } });
	const hue = (await openPicker(root)).querySelector('[role="slider"][aria-label="hue"]');
	const at = () => Number(hue?.getAttribute('aria-valuenow'));
	const key = (name: string) =>
		act(async () => hue?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
	const from = at();

	await key('PageUp');
	expect(at() - from).toBeCloseTo(10, 0);
	await key('PageDown');
	await key('PageDown');
	expect(at() - from).toBeCloseTo(-10, 0);
});

it('puts the color back when another setting changed elsewhere, and on another form', async () => {
	const { editor } = record(false);
	if (editor === null) throw new Error('the record drew no editor');
	let show: (over: Partial<Loaded>) => void = () => {};
	const Page = () => {
		const [over, setOver] = useState<Partial<Loaded>>({});
		show = setOver;
		return createElement(DonationForm as never, {
			loaderData: { ...record(false), ...over },
			actionData: undefined,
			params: { id: FORM_ID },
			matches: []
		});
	};
	const Stub = createRoutesStub([{ path: '/admin/forms/:id', Component: Page }]);
	const root = mount(createElement(Stub, { initialEntries: [RECORD] }));
	const control = root.querySelector('.adm-colour button');
	await pickColour(root, '#ff5a1f');
	expect(colourBox(root)?.value).toBe('#ff5a1f');
	const settingsBoxes = { ...editor.settingsBoxes, goal_minor: '900' };
	await act(async () => show({ editor: { ...editor, settingsBoxes } }));
	// the same control, so the keyboard stays on it.
	expect(root.querySelector('.adm-colour button')).toBe(control);
	expect(colourBox(root)?.value).toBe('');
	expect(colourShown(root)).toBe('Default color');

	await pickColour(root, '#ff5a1f');
	expect(colourBox(root)?.value).toBe('#ff5a1f');
	await act(async () => show({ id: 'frm_another', editor: { ...editor, settingsBoxes } }));
	expect(colourBox(root)?.value).toBe('');
	expect(colourShown(root)).toBe('Default color');
});

it('draws the preview again on the settings a save has just stored', async () => {
	let config = servedConfig(FORM_ID);
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			loader: () => ({ config }),
			Component: () => {
				const held = useLoaderData() as { config: typeof config };
				return createElement(DonationForm as never, {
					loaderData: { ...record(false), ...drawn(held.config) },
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				});
			},
			action: () => {
				config = { ...config, maxAmountMinor: 20_000 };
				return redirect(RECORD);
			}
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [RECORD],
			hydrationData: { loaderData: { record: { config } } }
		})
	);
	const before = root.querySelector('bg-donate-form');
	expect(before).not.toBeNull();

	type(root, 'max_minor', '200');
	await press(saveIn(root, 'settings'));

	// the element reads its config once, as it is mounted, so the same one would show the old form.
	const after = root.querySelector('bg-donate-form');
	expect(after).not.toBeNull();
	expect(after).not.toBe(before);
});

it('runs the page-load line on the way to another page, and not for a save on this one', async () => {
	const line = (root: HTMLElement) => root.querySelector('[role="progressbar"]');
	const announced = (root: HTMLElement) =>
		[...root.querySelectorAll('[role="status"]')].some((it) => it.textContent === 'Loading page');

	const { root: saving } = screen();
	type(saving, 'name', 'Spring appeal 2026');
	await press(saveIn(saving, 'settings'));
	expect(line(saving)).toBeNull();
	expect(announced(saving)).toBe(false);

	const { root: leaving } = screen();
	const back = [...leaving.querySelectorAll('a')].find((a) => a.textContent === 'Forms');
	if (back === undefined) throw new Error('the screen drew no way back');
	await press(back);
	expect(line(leaving)).not.toBeNull();
	expect(announced(leaving)).toBe(true);
});

/** what the action hands back for a press on `form` it refused. */
const refused = (
	form: string,
	error: Record<string, string[]>,
	initialValue: Record<string, unknown> = {}
) => ({ form: { id: form, result: { status: 'error', error, initialValue } } }) as Answered;

it('says a refused program under its own box, with the choices that were posted', () => {
	const { root } = screen({
		actionData: refused(
			'form-edit-settings',
			{ program_id: ['Choose an active program.'] },
			{ name: 'Gala 2026', status: 'live', program_mode: 'pinned', program_id: '' }
		)
	});
	const box = boxUnder(root, 'Which program');

	expect(box.getAttribute('aria-invalid')).toBe('true');
	expect(box.closest('[hidden]')).toBeNull();
	const described = box.getAttribute('aria-describedby')?.split(' ') ?? [];
	expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(
		'Choose an active program.'
	);
	expect(root.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe('Gala 2026');
	expect(root.textContent).not.toContain('Not saved');
});

it('says a refused label under its own box on an amount added since the page loaded', async () => {
	const { root, bodies } = screen();
	await press(buttonReading(root, 'Add an amount'));
	type(root, 'suggested_amounts[1]', '50');
	type(root, 'amount_labels[1]', 'a'.repeat(41));
	await press(saveIn(root, 'settings'));

	expect(bodies).toHaveLength(0);
	const box = root.querySelector('input[name="amount_labels[1]"]');
	expect(box?.getAttribute('aria-invalid')).toBe('true');
	const described = box?.getAttribute('aria-describedby')?.split(' ') ?? [];
	expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(
		'must be at most 40 characters'
	);
});

it.each(['form-edit-settings', 'form-edit-origins'])(
	'says a save of %s refused as a whole beside its own Save',
	(form) => {
		const { root } = screen({
			actionData: refused(form, { '': ['This form has changed. Reload the page.'] })
		});

		const described = [...root.querySelectorAll('button')]
			.filter((button) => button.textContent === 'Save')
			.map((save) => {
				const said = document.getElementById(save.getAttribute('aria-describedby') ?? '');
				return [save.closest('form')?.id, said?.textContent];
			})
			.filter(([, said]) => said !== undefined);
		expect(described).toEqual([
			[form, expect.stringContaining('This form has changed. Reload the page.')]
		]);
		expect(described[0]?.[1]).toContain('Not saved');
	}
);

it.each(['archive', 'disable'] as const)(
	'explains a refused %s once in its question or once on the record',
	(intent) => {
		const message = `Could not ${intent} this form.`;
		const actionData = refused(`form-${intent}`, { '': [message] });
		const said = (root: HTMLElement) =>
			[...root.querySelectorAll('*')].filter(
				(it) => it.children.length === 0 && it.textContent === message
			);

		const [asked, ...more] = said(
			screen({
				status: 'live',
				confirmArchive: intent === 'archive',
				over: { confirmDisable: intent === 'disable' },
				actionData
			}).root
		);
		expect(asked).toBeDefined();
		expect(more).toEqual([]);
		expect(asked?.closest('dialog')).not.toBeNull();
		expect(asked?.closest('dialog')?.textContent).toContain(
			intent === 'archive' ? 'Not archived' : 'Not disabled'
		);

		const [standing, ...others] = said(screen({ actionData }).root);
		expect(others).toEqual([]);
		expect(standing).toBeDefined();
		expect(standing?.closest('dialog')).toBeNull();
	}
);

it('says archiving stops the form on every site it was pasted on', () => {
	const { root } = screen({ confirmArchive: true });

	expect(root.querySelector('dialog')?.textContent).toContain(
		'stops accepting gifts on every site that uses it'
	);
});

it('draws an archived form as a record, with why it cannot change and nothing to press', () => {
	const { root } = screen({
		over: {
			status: 'archived',
			archived: true,
			editor: null,
			snippet: null,
			preview: null,
			values: {
				...record(false).values,
				amount_labels: ['A meal'],
				goal_minor: '2,500',
				landing_url: 'https://www.example.org/thank-you',
				brand_colour: '#ff5a1f'
			}
		}
	});

	expect(root.querySelector('h1')?.parentElement?.textContent).toContain('Archived');
	expect(root.textContent).toContain('can’t be changed or brought back');
	const values = [...root.querySelectorAll('dd')].map((it) => it.textContent);
	expect(values).toEqual([
		FORM_ID,
		'No program',
		'$5.00',
		'$100.00',
		'$25.00A meal',
		'$2,500.00',
		'https://www.example.org/thank-you',
		'#ff5a1f',
		'two gala tickets',
		'$4.00',
		'Home page, default, https://donations.example.orgexample.org'
	]);
	expect(root.querySelector('form, button, bg-donate-form')).toBeNull();
	expect(root.textContent).not.toContain('Archive this form');
});

it('draws each label of an archived form under its own amount', () => {
	const { root } = screen({
		over: {
			status: 'archived',
			archived: true,
			editor: null,
			snippet: null,
			preview: null,
			values: {
				...record(false).values,
				suggested_amounts: ['25', '50'],
				amount_labels: ['', 'A meal']
			}
		}
	});

	const dt = [...root.querySelectorAll('dt')].find((it) => it.textContent === 'Suggested amounts');
	const amounts = [...(dt?.nextElementSibling?.querySelectorAll('li') ?? [])];
	expect(amounts.map((it) => it.textContent)).toEqual(['$25.00', '$50.00A meal']);
});

/** the hint under the status box, read through the box's own description. */
function statusHint(root: HTMLElement): string | null | undefined {
	const box = boxUnder(root, 'Status');
	const hint = document.getElementById(`${box.id}-hint`);
	if (hint !== null) expect(box.getAttribute('aria-describedby')?.split(' ')).toContain(hint.id);
	return hint?.textContent;
}

it('says why an inactive form cannot take gifts, and why Active is missing', () => {
	const { root } = screen({ blocked: true });

	const band = root.querySelector('[role="alert"]');
	expect(band?.textContent).toContain('This form can’t take gifts yet');
	expect(band?.querySelector('a')?.getAttribute('href')).toBe('/admin/settings/organisation');
	expect(root.querySelector('h1')?.parentElement?.textContent).toContain('Inactive');
	expect(root.textContent).toContain(
		'Once the setup above is complete, you can make this form active.'
	);
	expect(root.querySelector('[data-part="item"][data-value="live"]')).toBeNull();
});

it('opens an active form under a blocker as Active, with nothing to save', () => {
	const { root } = screen({ blocked: true, status: 'live' });

	expect(root.querySelector('a[href$="?confirm=disable"]')).not.toBeNull();
	expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');
});

it('draws no readiness band and no status hint where nothing blocks', () => {
	const { root } = screen();

	expect(root.textContent).not.toContain('This form can’t take gifts yet');
	expect(statusHint(root)).toBeUndefined();
});

/** lets the arrival's focus happen: the screen moves it one frame after it draws. */
async function arrive(): Promise<void> {
	await act(async () => {
		await new Promise((resolve) => requestAnimationFrame(resolve));
	});
}

const SITES = '#form-edit-origins';

/** a form on its default site alone, where no other form lists a site either. */
const noSites = (): Partial<Loaded> => {
	const { editor } = record(false);
	return {
		sites: [],
		editor: editor && { ...editor, originsBoxes: { allowed_origins: [], new_site: '' } }
	};
};

it('puts focus on the site field when the address points at the sites', async () => {
	const { root } = screen({ fragment: SITES });
	await arrive();
	const field = root.querySelector(`${SITES} input[role="combobox"]`);
	expect(field).not.toBeNull();
	expect(document.activeElement).toBe(field);

	// the picker works from the keyboard on arrival, with no second press to wake it.
	await act(async () => {
		field?.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
		);
	});
	expect(field?.getAttribute('aria-expanded')).toBe('true');
});

it('puts focus on the plain site field where no form has a site to suggest', async () => {
	const { root } = screen({ fragment: SITES, over: noSites() });
	await arrive();
	const field = root.querySelector(`${SITES} input[name="new_site"]`);
	expect(field).not.toBeNull();
	expect(document.activeElement).toBe(field);
});

it('puts focus on the sites’ heading where a member has nothing to pick', async () => {
	const { root } = screen({ deployer: false, fragment: SITES, over: noSites() });
	await arrive();
	expect(document.activeElement).toBe(root.querySelector(`${SITES} h3`));
	expect(document.activeElement?.textContent).toBe('Sites');
});

it('leaves focus alone when the address points at nothing', async () => {
	screen();
	await arrive();
	expect(document.activeElement).toBe(document.body);
});

describe('the ways to give', () => {
	const OFFERED: Giving = {
		offered: [
			{ method: 'card', frequencies: ['one_time', 'monthly', 'yearly'] },
			{ method: 'paypal', frequencies: ['one_time', 'monthly'] },
			{ method: 'crypto', frequencies: ['one_time'] }
		],
		wallets: ['apple_pay'],
		own: null
	};
	const NO_BENEFIT = { benefit_description: '', benefit_value_minor: '' };

	/** the form over `giving`, giving something back where `benefit` says so. */
	const formOver = (giving: Partial<Giving> = {}, benefit = false, actionData?: Answered) => {
		const { editor } = record(false, 'draft', {});
		return screen({
			actionData,
			over: {
				giving: { ...OFFERED, ...giving },
				...(benefit || editor === null
					? {}
					: {
							editor: { ...editor, settingsBoxes: { ...editor.settingsBoxes, ...NO_BENEFIT } }
						})
			}
		});
	};

	const box = (root: HTMLElement, method: string, often = 'One-time') => {
		const found = [...root.querySelectorAll<HTMLInputElement>('li input')].find(
			(input) =>
				(input.getAttribute('aria-labelledby') ?? '')
					.split(' ')
					.map((id) => root.querySelector(`[id="${id}"]`)?.textContent)
					.join(' ') === `${method} ${often}`
		);
		if (found === undefined) throw new Error(`the screen drew no box for ${method} ${often}`);
		return found;
	};

	/**
	 * a choice of the form's own: what the site offers above, with `method`, which the site can't
	 * take, turned off.
	 */
	const heldOff = (method: ChoosableMethod): GivingChoice => [
		...OFFERED.offered,
		{ method, frequencies: [] }
	];

	const names = (root: HTMLElement) =>
		[...root.querySelectorAll('[data-ds-name]')].map((name) => name.textContent);

	const onDefault = (root: HTMLElement) =>
		buttonReading(root, 'Org default').getAttribute('aria-pressed') === 'true';

	/** moves a method's row one place up by its grip. */
	const moveUp = (root: HTMLElement, name: string) => {
		const grip = root.querySelector<HTMLElement>(`button[aria-label^="Reorder ${name},"]`);
		if (grip === null) throw new Error(`the screen drew no grip for ${name}`);
		act(() => {
			grip.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
			);
		});
	};

	it('stand on the org default while the form follows it, with nothing to save', () => {
		const { root } = formOver();

		expect(onDefault(root)).toBe(true);
		expect(names(root)).toEqual(['Card', 'PayPal', 'Crypto']);
		expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');
	});

	it('leave the default on a change, and post what is ticked in the order it stands', async () => {
		const { root, bodies } = formOver();

		moveUp(root, 'PayPal');
		await press(box(root, 'Card', 'Yearly'));
		await press(box(root, 'Crypto'));
		expect(onDefault(root)).toBe(false);
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.get('giving_choice')).toBe('own');
		expect(bodies[0]?.getAll('ways_to_give')).toEqual([
			'paypal:one_time',
			'paypal:monthly',
			'card:one_time',
			'card:monthly'
		]);
		expect(bodies[0]?.getAll('ways_to_give_shown')).toHaveLength(6);
		expect(bodies[0]?.getAll('ways_to_give_order').slice(0, 2)).toEqual(['paypal', 'card']);
	});

	it('are on the default again once put back by hand, with nothing to save', async () => {
		const { root } = formOver();

		moveUp(root, 'PayPal');
		await press(box(root, 'Crypto'));
		expect(names(root)).toEqual(['PayPal', 'Card', 'Crypto']);
		expect(onDefault(root)).toBe(false);
		moveUp(root, 'Card');
		await press(box(root, 'Crypto'));

		expect(onDefault(root)).toBe(true);
		expect(saveIn(root, 'settings').getAttribute('aria-disabled')).toBe('true');
	});

	it('go back to the default on a press, which a save stores as the site’s', async () => {
		const { root, bodies } = formOver({ own: chosen(['crypto', 'paypal']) });
		expect(names(root)).toEqual(['Crypto', 'PayPal', 'Card']);

		await press(buttonReading(root, 'Org default'));
		expect(names(root)).toEqual(['Card', 'PayPal', 'Crypto']);
		expect(box(root, 'Card', 'Yearly').checked).toBe(true);
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.get('giving_choice')).toBe('site');
	});

	it('take a press on the default to save where the form’s own already stands as the site’s does', async () => {
		// the form turned stocks off, which the site can't take today.
		const { root, bodies } = formOver({ own: heldOff('stock') });

		await press(box(root, 'Crypto'));
		await press(buttonReading(root, 'Org default'));
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.get('giving_choice')).toBe('site');
	});

	it('bring the reader to a box they can change when a save is refused for them, and let the refusal go once they do', async () => {
		const why = 'A form with a benefit needs one-time gifts by Card or PayPal';
		const { root } = formOver(
			{ own: chosen(['crypto']) },
			true,
			refused('form-edit-settings', { ways_to_give: [why] }, record(false).editor?.settingsBoxes)
		);

		expect(root.textContent).toContain(why);
		expect(document.activeElement).toBe(box(root, 'Card'));

		await press(box(root, 'Card'));
		expect(root.textContent).not.toContain(why);
	});

	it('post the place of a method not drawn', async () => {
		const { root, bodies } = formOver({ own: chosen(['paypal', 'ach', 'card']) });

		await press(box(root, 'Crypto'));
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.getAll('ways_to_give_order').slice(0, 3)).toEqual(['paypal', 'ach', 'card']);
		expect(bodies[0]?.getAll('ways_to_give_shown')).not.toContain('ach:one_time');
	});

	it('hold what a benefit rules out unticked, say why on a press, and bring it back with the benefit off', async () => {
		const { root } = formOver({}, true);

		expect(box(root, 'Card').checked).toBe(true);
		for (const [method, often, why] of [
			['Card', 'Monthly', 'Gifts with a benefit are one-time only'],
			['Crypto', 'One-time', 'Gifts with a benefit can’t be made with crypto']
		] as const) {
			const held = box(root, method, often);
			expect(held.checked).toBe(false);
			await press(held);
			expect(root.textContent).toContain(why);
			expect(held.checked).toBe(false);
		}
		expect(onDefault(root)).toBe(true);

		type(root, 'benefit_description', '');
		type(root, 'benefit_value_minor', '');
		expect(box(root, 'Card', 'Monthly').checked).toBe(true);
		expect(box(root, 'Crypto').checked).toBe(true);
		expect(root.textContent).not.toContain('can’t be made with crypto');
		expect(onDefault(root)).toBe(true);

		type(root, 'benefit_description', 'two gala tickets');
		type(root, 'benefit_value_minor', '30');
		expect(box(root, 'Crypto').checked).toBe(false);
		expect(root.textContent).not.toContain('can’t be made with crypto');
	});

	it('stop saying why a box can’t change once Save is pressed, and not before on Add an amount', async () => {
		const { root, bodies } = formOver({}, true);

		await press(box(root, 'Card'));
		await press(box(root, 'PayPal', 'Monthly'));
		expect(root.textContent).toContain('Gifts with a benefit are one-time only');
		await press(buttonReading(root, 'Add an amount'));
		expect(root.textContent).toContain('Gifts with a benefit are one-time only');

		await press(saveIn(root, 'settings'));
		expect(bodies).toHaveLength(1);
		expect(root.textContent).not.toContain('Gifts with a benefit are one-time only');
	});

	it('lock an empty benefit once the last tick that can carry one is off, and open it with the first', async () => {
		const { root } = formOver({ own: chosen(['card', 'crypto'], ['one_time']) });
		const outOfReach = () =>
			root.querySelector('[name="benefit_description"]')?.closest('[inert]') !== null;
		expect(outOfReach()).toBe(false);

		await press(box(root, 'Card'));
		expect(outOfReach()).toBe(true);

		await press(box(root, 'PayPal'));
		expect(outOfReach()).toBe(false);

		type(root, 'benefit_description', 'two gala tickets');
		await press(box(root, 'PayPal'));
		expect(outOfReach()).toBe(false);
	});

	it('keep the focus on a benefit erased to nothing, where no tick can carry one', async () => {
		const { root } = formOver({ own: chosen(['card', 'crypto'], ['one_time']) });
		type(root, 'benefit_description', 'two gala tickets');
		await press(box(root, 'Card'));
		const benefit = root.querySelector<HTMLInputElement>('[name="benefit_description"]');
		await act(async () => benefit?.focus());

		type(root, 'benefit_description', '');

		expect(document.activeElement).toBe(benefit);
		expect(benefit?.isConnected).toBe(true);
		expect(benefit?.closest('[inert]')).toBeNull();
	});

	it('save with the benefit locked and empty', async () => {
		const { root, bodies } = formOver({ own: chosen(['card', 'crypto'], ['one_time']) });

		await press(box(root, 'Card'));
		const benefit = root.querySelector<HTMLInputElement>('[name="benefit_description"]');
		expect(benefit?.closest('[inert]')).not.toBeNull();
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.getAll('ways_to_give')).toEqual(['crypto:one_time']);
		expect(bodies[0]?.get('benefit_description')).toBe('');
	});

	it.each([
		['a benefit', chosen(['card', 'paypal', 'crypto'], ['one_time']), true],
		// the form turned stocks off, which the site can't take today.
		['a method gone today', heldOff('stock'), false]
	] as const)(
		'keep the form’s own through a save of something else, where %s hides how it differs',
		async (_, own, benefit) => {
			const { root, bodies } = formOver({ own }, benefit);
			expect(onDefault(root)).toBe(true);

			await press(buttonReading(root, 'Org default'));
			type(root, 'name', 'Gala 2026');
			await press(saveIn(root, 'settings'));

			expect(bodies[0]?.get('giving_choice')).toBe('kept');
		}
	);

	it('keep the form’s own through a save made while nothing here can take a gift', async () => {
		const { root, bodies } = formOver({ offered: [], own: chosen(['paypal']) });
		expect(root.textContent).not.toContain('Ways to give');

		type(root, 'name', 'Spring appeal 2026');
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.get('giving_choice')).toBe('kept');
		expect(bodies[0]?.has('ways_to_give')).toBe(false);
	});

	it('save the name of a form none of whose own methods can be taken today', async () => {
		const { root, bodies } = formOver({ own: chosen(['stock']) });
		expect(box(root, 'Card').checked).toBe(false);

		type(root, 'name', 'Shares only');
		await press(saveIn(root, 'settings'));

		expect(bodies[0]?.get('name')).toBe('Shares only');
		expect(bodies[0]?.get('giving_choice')).toBe('kept');
	});
});
