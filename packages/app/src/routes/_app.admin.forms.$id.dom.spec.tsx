import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, Outlet, redirect, ScrollRestoration, useLoaderData } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { type FormReadinessLine, liveOffered } from '$lib/forms/readiness';
import DonationForm, { handle } from './_app.admin.forms.$id';

// a donation form's record, pressed through the redirect every write on it answers with.
//
// what it covers: the four group saves and the archive stay held for the whole navigation a press
// started, and not only its `submitting` half. every one of those writes redirects back onto this
// record, and the router spends the redirect's `loading` phase reading it again with the pressed
// control still on the screen. a press that re-armed there sends a second body carrying the version
// the first one moved past — refused as stale, and that refusal cuts off the landing's revalidation
// — or archives a form already archived. neither is visible to the db spec beside this file,
// which drives the action and renders nothing.
//
// mounted rather than rendered to a string, because the phase is the router's and exists only
// between a press and a landing. it is not the browser spec CLAUDE.md bans over a dashboard
// screen: nothing here reads a computed style or a class.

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

const FORM_ID = 'frm_redirectphase1';
const RECORD = `/admin/forms/${FORM_ID}`;

type Loaded = Parameters<typeof DonationForm>[0]['loaderData'];

/**
 * a form stored as `status` with nothing just landed, on a deployment ready to publish it — or,
 * `blocked`, on one with no organisation identity, which withholds Live from a draft.
 */
function record(
	confirmArchive: boolean,
	blocked = false,
	status: 'draft' | 'live' = 'draft',
	deployer = true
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
		status,
		currency: 'USD',
		archived: false,
		editor: {
			nameBoxes: { name: values.name, status },
			programBoxes: { program_mode: 'none', program_id: '' },
			givingBoxes: {
				min_minor: '5',
				max_minor: '100',
				suggested_amounts: ['25'],
				benefit_description: 'two gala tickets',
				benefit_value_minor: '4'
			},
			originsBoxes: { allowed_origins: ['https://example.org'], new_site: '' }
		},
		values,
		snippet: '<script src="https://example.org/embed.js"></script>',
		readiness,
		deployer,
		sites: [{ site: 'https://www.charity.org', forms: ['Gala'] }],
		ownSite: 'https://give.example.org',
		programs: [],
		retiredProgram: null,
		programMode: 'none',
		pinnedProgram: null,
		liveOffered: liveOffered(status, readiness),
		giftsBlocked: blocked,
		saved: null,
		archivedJustNow: false,
		confirmArchive,
		version: 1_790_000_000_000
	} as unknown as Loaded;
}

/** `loaded` on its default site alone, on a deployment where no other form lists a site either. */
function withoutSites(loaded: Loaded): Loaded {
	const { editor } = loaded;
	return {
		...loaded,
		editor: editor && { ...editor, originsBoxes: { allowed_origins: [], new_site: '' } },
		sites: []
	};
}

/**
 * the record under a router whose action answers every press with a redirect back onto it, and
 * whose loader for it never settles — the `loading` phase a real write spends reading the record
 * again, held open. hydrated, so the first render reaches no loader.
 *
 * `posted` is the form each body named, in the order the action received them.
 */
function screen({
	confirmArchive = false,
	blocked = false,
	status = 'draft' as 'draft' | 'live',
	deployer = true,
	fragment = '',
	noSites = false
} = {}): {
	root: HTMLElement;
	posted: string[];
	bodies: FormData[];
} {
	const posted: string[] = [];
	const bodies: FormData[] = [];
	const loaded = record(confirmArchive, blocked, status, deployer);
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			// the route's own trail, which makes the heading the nested shape the status is drawn in.
			handle,
			loader: () => new Promise<never>(() => {}),
			Component: () =>
				createElement(DonationForm as never, {
					loaderData: noSites ? withoutSites(loaded) : loaded,
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				}),
			action: async ({ request }) => {
				const body = await request.formData();
				bodies.push(body);
				posted.push(String(body.get(WHICH_FORM)));
				return redirect(RECORD);
			}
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

/** the button reading `label`, found the way an operator finds it. */
function buttonReading(root: HTMLElement, label: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((b) => b.textContent === label);
	if (found === undefined) throw new Error(`the screen drew no button reading "${label}"`);
	return found;
}

/**
 * types into a box the way a keystroke does, which is what makes its group's save pressable: a
 * group holding nothing to save draws its button closed.
 */
function type(root: HTMLElement, name: string, value: string): void {
	const box = root.querySelector<HTMLInputElement>(`input[name="${name}"]`);
	if (box === null) throw new Error(`the screen drew no box named "${name}"`);
	act(() => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** presses a control, then lets the router carry the press through its action and on. */
async function press(button: HTMLButtonElement): Promise<void> {
	await act(async () => button.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

it('holds the pressed save through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = screen();
	type(root, 'name', 'Spring appeal 2026');
	const save = buttonReading(root, 'Save name and status');

	await press(save);
	expect(posted).toEqual(['form-edit-name']);
	// the action has answered and the record is being read again: the press is still this one's.
	expect(save.getAttribute('aria-disabled')).toBe('true');

	await press(save);
	expect(posted).toEqual(['form-edit-name']);
});

it('holds every other group’s save through that loading too', async () => {
	const { root, posted } = screen();
	type(root, 'name', 'Spring appeal 2026');
	type(root, 'max_minor', '200');

	await press(buttonReading(root, 'Save name and status'));
	const giving = buttonReading(root, 'Save what a donor may give');
	expect(giving.getAttribute('aria-disabled')).toBe('true');

	// the body carries the version the name save has just moved past, so it is refused as stale.
	await press(giving);
	expect(posted).toEqual(['form-edit-name']);
});

it('posts the stored benefit with a changed amount', async () => {
	const { root, bodies } = screen();
	expect(root.querySelector<HTMLInputElement>('[name="benefit_description"]')?.value).toBe(
		'two gala tickets'
	);

	type(root, 'max_minor', '200');
	await press(buttonReading(root, 'Save what a donor may give'));

	expect(bodies).toHaveLength(1);
	expect(bodies[0]?.get('max_minor')).toBe('200');
	expect(bodies[0]?.get('benefit_description')).toBe('two gala tickets');
	expect(bodies[0]?.get('benefit_value_minor')).toBe('4');
});

it('shows what an archived form gave back, and what it was worth', () => {
	const loaded = record(false);
	const Stub = createRoutesStub([
		{
			path: '/admin/forms/:id',
			handle,
			Component: () =>
				createElement(DonationForm as never, {
					loaderData: { ...loaded, archived: true, editor: null, snippet: null },
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				})
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [RECORD] }));

	const rows = [...root.querySelectorAll('.adm-setting')].map((row) => [
		row.querySelector('dt')?.textContent,
		row.querySelector('dd')?.textContent
	]);
	expect(rows).toContainEqual(['Benefit', 'two gala tickets']);
	expect(rows).toContainEqual(['Fair market value', '$4.00']);
	// staff's own words: one long word breaks instead of running off a phone.
	const benefit = [...root.querySelectorAll('dd')].find(
		(dd) => dd.textContent === 'two gala tickets'
	);
	expect(benefit?.className).toContain('adm-setting__value--wrap');
});

it('holds the archive through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = screen({ confirmArchive: true });
	const archive = buttonReading(root, 'Yes, archive this form');

	await press(archive);
	expect(posted).toEqual(['form-archive']);
	expect(archive.getAttribute('aria-disabled')).toBe('true');

	// a second archive is refused as already archived, over a form still drawn as editable.
	await press(archive);
	expect(posted).toEqual(['form-archive']);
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

it('says under the heading why the form cannot go live, and at the status box why Live is missing', () => {
	const { root } = screen({ blocked: true });

	const band = root.querySelector('[role="alert"]');
	expect(band?.querySelector('.adm-banner__word')?.textContent).toBe('This form can’t go live yet');
	expect(band?.querySelector('a')?.getAttribute('href')).toBe('/admin/settings/organisation');

	// read through the box's own description, so the hint is the one a reader meets on the box.
	const status = document.getElementById(statusBoxId(root));
	const described = (status?.getAttribute('aria-describedby') ?? '').split(' ');
	const hint = document.getElementById(`${status?.id}-hint`);
	expect(described).toContain(hint?.id);
	expect(hint?.textContent).toBe('Live is unavailable until the items above are done.');
});

it('says a live form is not taking gifts while a blocker stands', () => {
	const { root } = screen({ blocked: true, status: 'live' });
	const word = root.querySelector('.ds-page-title-row .ds-badge');

	expect(word?.textContent).toBe('Not taking gifts');
	expect(word?.classList.contains('ds-badge-warning')).toBe(true);
	expect(root.querySelector('.ds-page-title-row .ds-badge-primary')).toBeNull();
});

it('keeps Live on a live form while nothing blocks', () => {
	const word = screen({ status: 'live' }).root.querySelector('.ds-page-title-row .ds-badge');

	expect(word?.textContent).toBe('Live');
	expect(word?.classList.contains('ds-badge-primary')).toBe(true);
});

it('draws the status on the title’s first line, the h1 being the trail’s current crumb', () => {
	const { root } = screen({ status: 'live' });
	const h1 = root.querySelector(
		'nav[aria-label="Breadcrumb"] li:last-child h1[aria-current="page"]'
	);

	// lead-css's row: the badge in a box one line tall beside the h1, so a title that wraps keeps
	// it level with its first line rather than its middle.
	const row = h1?.parentElement;
	expect(row?.classList.contains('ds-lead-row')).toBe(true);
	expect(row?.querySelector(':scope > .ds-lead-1lh .ds-badge')?.textContent).toBe('Live');
});

it('opens a live form under a blocker with Live chosen and its group holding nothing to save', () => {
	const { root } = screen({ blocked: true, status: 'live' });

	// what the box shows and what its group would post. the option stays `live`; the closed
	// control reads the same word as the badge.
	const status = document.getElementById(statusBoxId(root));
	expect(status?.textContent).toBe('Not taking gifts');
	expect(root.querySelector<HTMLSelectElement>('select[name="status"]')?.value).toBe('live');
	const described = (status?.getAttribute('aria-describedby') ?? '').split(' ');
	const hint = document.getElementById(`${status?.id}-hint`);
	expect(described).toContain(hint?.id);
	expect(hint?.textContent).toBe(
		'Saved as live. Donors cannot give through it until the items above are done.'
	);
	expect(root.textContent).not.toContain('Live is unavailable');
	// a box drawn holding something other than its seed arms the save, and the press posts it.
	expect(buttonReading(root, 'Save name and status').getAttribute('aria-disabled')).toBe('true');
});

it('shows Live in the status box of a live form while nothing blocks', () => {
	const { root } = screen({ status: 'live' });
	const status = document.getElementById(statusBoxId(root));

	expect(status?.textContent).toBe('Live');
	expect(root.querySelector<HTMLSelectElement>('select[name="status"]')?.value).toBe('live');
	expect(document.getElementById(`${status?.id}-hint`)).toBeNull();
	expect(root.textContent).not.toContain(
		'Saved as live. Donors cannot give through it until the items above are done.'
	);
});

it('draws no readiness band and no status note on a deployment ready to publish', () => {
	const { root } = screen();

	for (const alert of root.querySelectorAll('[role="alert"]')) {
		expect(alert.textContent).toBe('');
	}
	expect(root.textContent).not.toContain('Live is unavailable');
});

/** the id of the status box, which its label names. */
function statusBoxId(root: HTMLElement): string {
	const label = [...root.querySelectorAll('label')].find((it) => it.textContent === 'Status');
	const id = label?.getAttribute('for');
	if (!id) throw new Error('the screen drew no status box');
	return id;
}

/** lets the arrival's focus happen: the screen moves it one frame after it draws. */
async function arrive(): Promise<void> {
	await act(async () => {
		await new Promise((resolve) => requestAnimationFrame(resolve));
	});
}

it('puts focus on the site field when the address points at the sites', async () => {
	const { root } = screen({ fragment: '#form-edit-origins' });
	await arrive();
	const field = root.querySelector('#form-edit-origins input[role="combobox"]');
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
	const { root } = screen({ noSites: true, fragment: '#form-edit-origins' });
	await arrive();
	const field = root.querySelector('#form-edit-origins input[name="new_site"]');
	expect(field).not.toBeNull();
	expect(document.activeElement).toBe(field);
});

it('puts focus on the heading of the sites where a member has nothing to pick', async () => {
	const { root } = screen({ deployer: false, noSites: true, fragment: '#form-edit-origins' });
	await arrive();
	expect(document.activeElement).toBe(root.querySelector('#form-edit-origins h2'));
	expect(document.activeElement?.textContent).toBe('Sites');
});

it('leaves focus alone when the address points at nothing', async () => {
	screen();
	await arrive();
	expect(document.activeElement).toBe(document.body);
});

// the name save is the control: it does not keep the place, so its landing has to reach the spy, or
// the sites case would pass whatever that form asked.
it.each([
	{
		does: 'keeps the page where it is',
		save: 'Save sites',
		box: 'new_site',
		value: 'blog.example.org',
		scrolls: []
	},
	{
		does: 'goes back to the top',
		save: 'Save name and status',
		box: 'name',
		value: 'Spring appeal 2026',
		scrolls: [[0, 0]]
	}
])('$does when $save lands', async ({ save, box, value, scrolls }) => {
	let landings = 0;
	const Stub = createRoutesStub([
		{
			Component: () =>
				createElement(Fragment, null, createElement(ScrollRestoration), createElement(Outlet)),
			children: [
				{
					id: 'record',
					path: '/admin/forms/:id',
					handle,
					loader: () => {
						landings += 1;
						return null;
					},
					Component: () =>
						createElement(DonationForm as never, {
							loaderData: record(false),
							actionData: undefined,
							params: { id: FORM_ID },
							matches: []
						}),
					action: () => redirect(RECORD)
				}
			]
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [RECORD],
			hydrationData: { loaderData: { record: null } }
		})
	);
	const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
	onTestFinished(() => scrolled.mockRestore());

	type(root, box, value);
	await press(buttonReading(root, save));

	expect(landings).toBe(1);
	expect(scrolled.mock.calls).toEqual(scrolls);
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
	await press(buttonReading(root, 'Save sites'));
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
	await press(buttonReading(root, 'Save sites'));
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
	await press(buttonReading(root, 'Save sites'));

	expect(bodies).toHaveLength(0);
	expect(site()?.getAttribute('aria-invalid')).toBe('true');
	expect(site()?.value).toBe('Main website');
	expect(document.activeElement).toBe(site());
	expect(root.querySelector('button[aria-label*="blog.example.org"]')).not.toBeNull();

	type(root, 'new_site', 'www.example.org');
	await press(buttonReading(root, 'Save sites'));
	expect(bodies[0]?.getAll('allowed_origins')).toEqual([
		'https://example.org',
		'https://blog.example.org'
	]);
	expect(bodies[0]?.get('new_site')).toBe('www.example.org');
});

// the redirect puts the form back on the record it reads, and that reset must not leave the group
// holding a change nobody made: the sites save keeps the page where it is, so its button is the only
// thing that says it landed.
it.each([
	{ holds: 'the first site', before: [] },
	{ holds: 'a second site', before: ['https://example.org'] },
	{ holds: 'a third site', before: ['https://example.org', 'https://blog.example.org'] }
])('says Saved once $holds is typed and saved', async ({ before }) => {
	let stored = before;
	let saved: 'origins' | null = null;
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/forms/:id',
			handle,
			loader: () => ({ stored, saved }),
			Component: () => {
				const held = useLoaderData() as { stored: string[]; saved: 'origins' | null };
				const loaded = record(false);
				return createElement(DonationForm as never, {
					loaderData: {
						...loaded,
						editor: {
							...loaded.editor,
							originsBoxes: { allowed_origins: held.stored, new_site: '' }
						},
						saved: held.saved
					},
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				});
			},
			action: async ({ request }) => {
				const body = await request.formData();
				stored = [...body.getAll('allowed_origins').map(String), `https://${body.get('new_site')}`];
				saved = 'origins';
				return redirect(RECORD);
			}
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [RECORD],
			hydrationData: { loaderData: { record: { stored, saved } } }
		})
	);

	type(root, 'new_site', 'www.example.org');
	await press(buttonReading(root, 'Save sites'));

	expect(stored).toEqual([...before, 'https://www.example.org']);
	expect(buttonReading(root, 'Saved')).toBeDefined();
});

it('says in the sites card why the sites were not saved', () => {
	const Stub = createRoutesStub([
		{
			path: '/admin/forms/:id',
			handle,
			Component: () =>
				createElement(DonationForm as never, {
					loaderData: record(false),
					actionData: {
						form: {
							id: 'form-edit-origins',
							result: { status: 'error', error: { '': ['This form has changed.'] } }
						}
					},
					params: { id: FORM_ID },
					matches: []
				})
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [RECORD] }));

	expect(root.querySelector('#form-edit-origins')?.textContent).toContain('This form has changed.');
	expect(root.textContent?.split('This form has changed.')).toHaveLength(2);
});

it.each([
	['that listed none', [], ['Home page, default, https://give.example.org']],
	[
		'before the sites it listed',
		['https://acme.org', 'https://events.acme.org'],
		['Home page, default, https://give.example.org', 'acme.org', 'events.acme.org']
	]
])('names the default site on an archived form %s', (_name, listed, drawn) => {
	const loaded = record(false);
	const Stub = createRoutesStub([
		{
			path: '/admin/forms/:id',
			handle,
			Component: () =>
				createElement(DonationForm as never, {
					loaderData: {
						...loaded,
						status: 'archived',
						archived: true,
						editor: null,
						values: { ...loaded.values, status: 'archived', allowed_origins: listed }
					},
					actionData: undefined,
					params: { id: FORM_ID },
					matches: []
				})
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [RECORD] }));

	const sites = [...root.querySelectorAll('.adm-setting')].find(
		(row) => row.querySelector('dt')?.textContent === 'Sites'
	);
	expect([...(sites?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual(drawn);
});
