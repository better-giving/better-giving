import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { withToasts } from '$lib/admin/toasts.testing';
import type { QuickbooksScreen } from '$lib/server/accounting/quickbooks-screen';
import QuickBooks, { handle } from './_app.admin.integrations.quickbooks';

// the QuickBooks screen, drawn. ./_app.admin.integrations.quickbooks.db.spec.ts drives
// the loader and every press against a real database and renders nothing; this is the half that
// reads what the screen composes out of that: which step says what, what each press posts, and
// what is asked before a press that cannot be taken back.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = '/admin/integrations/quickbooks';

type LoaderData = Parameters<typeof QuickBooks>[0]['loaderData'];

const CALLBACK = 'https://give.example/quickbooks/callback';

const NOTHING_PICKED = {
	income: null,
	fee: null,
	stripeBalance: null,
	paypalBalance: null,
	chariotBalance: null,
	nowpaymentsBalance: null,
	undepositedFunds: null
};

/** a deployment holding Intuit's keys and no company. */
const UNCONNECTED: QuickbooksScreen = {
	unsetKeys: [],
	appKeysSet: true,
	shared: false,
	callback: CALLBACK,
	company: null,
	chart: null,
	holdings: ['undepositedFunds'],
	backlog: null
};

/** a company connected, its chart read, and every account it needs picked. */
const SYNCING: QuickbooksScreen = {
	unsetKeys: [],
	appKeysSet: true,
	shared: false,
	callback: CALLBACK,
	company: {
		name: 'Riverbank Trust',
		awaitingAccounts: false,
		startOn: '2026-01-01',
		picks: {
			...NOTHING_PICKED,
			income: { id: '79', name: 'Contributions' },
			fee: { id: '80', name: 'Merchant fees' },
			stripeBalance: { id: '140', name: 'Stripe balance' },
			undepositedFunds: { id: '4', name: 'Undeposited Funds' }
		}
	},
	chart: {
		state: 'read',
		accounts: [
			{ id: '79', label: 'Contributions', roles: ['income'] },
			{ id: '80', label: 'Merchant fees', roles: ['fee'] },
			{
				id: '140',
				label: 'Stripe balance',
				roles: [
					'stripeBalance',
					'paypalBalance',
					'chariotBalance',
					'nowpaymentsBalance',
					'undepositedFunds'
				]
			},
			{ id: '4', label: 'Undeposited Funds', roles: ['undepositedFunds'] }
		]
	},
	holdings: ['stripeBalance', 'undepositedFunds'],
	backlog: { failed: 2, behind: '3 days', held: null }
};

function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(withToasts(tree)));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/**
 * the screen holding `quickbooks`, and every body a press posted. `answer` is what the action
 * gives each body; by default it never settles, which holds the press in flight.
 */
function screen(
	quickbooks: LoaderData['quickbooks'],
	answer: (body: FormData) => unknown = () => new Promise<never>(() => {})
): { root: HTMLElement; posted: FormData[] } {
	const posted: FormData[] = [];
	const loaderData: LoaderData = { quickbooks };
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			handle,
			Component: () => createElement(QuickBooks as never, { loaderData, params: {}, matches: [] }),
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				return answer(body);
			}
		}
	]);
	return { root: mount(createElement(Stub, { initialEntries: [SCREEN] })), posted };
}

/** the screen over a loader, so a press is followed by the read it causes. */
function reloading(
	first: QuickbooksScreen,
	answered: { next: QuickbooksScreen; data: unknown }
): HTMLElement {
	let quickbooks = first;
	const Stub = createRoutesStub([
		{
			id: 'quickbooks',
			path: SCREEN,
			handle,
			Component: QuickBooks as never,
			loader: () => ({ quickbooks }),
			action: () => {
				quickbooks = answered.next;
				return answered.data;
			}
		}
	]);
	return mount(
		createElement(
			'main',
			null,
			createElement(Stub, {
				initialEntries: [SCREEN],
				hydrationData: { loaderData: { quickbooks: { quickbooks } } }
			})
		)
	);
}

/** the setup step or connected section that owns these controls. */
function step(root: HTMLElement, label: string): HTMLElement {
	const heading = [...root.querySelectorAll('h2')].find((h) => h.textContent?.includes(label));
	const line = heading?.closest('details, li, .adm-status, section[aria-labelledby]');
	if (line == null) throw new Error(`no step reads "${label}"`);
	return line as HTMLElement;
}

function button(within: HTMLElement, label: string): HTMLButtonElement {
	const found = [...within.querySelectorAll('button')].find((b) => b.textContent === label);
	if (found === undefined) throw new Error(`no button reads "${label}"`);
	return found;
}

async function press(control: HTMLButtonElement): Promise<void> {
	await act(async () => {
		control.click();
	});
}

function expectNoSync(root: HTMLElement) {
	expect(root.querySelector('input[name="start_on"]')).toBeNull();
	expect(root.textContent).not.toContain('Try these again');
}

async function chooseAccount(root: HTMLElement, label: string, name: string) {
	const field = [...step(root, 'Accounts').querySelectorAll('label')].find(
		(item) => item.textContent === label
	);
	const picker = field && document.getElementById(field.htmlFor);
	if (!picker) throw new Error(`no picker for ${label}`);
	expect(picker.textContent).toBe('Choose an account');
	await act(async () => picker.click());
	const option = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find(
		(item) => item.textContent === name
	);
	if (!option) throw new Error(`no account named ${name}`);
	await act(async () => option.click());
	expect(picker.textContent).toBe(name);
}

it('points back to Integrations even when the connection cannot be read', () => {
	const { root } = screen('unreadable');
	expect(root.querySelector('a')?.getAttribute('href')).toBe('/admin/integrations');
	expect(root.textContent).toContain('Couldn’t load QuickBooks settings. Reload the page.');
});

it('gives a deployment without Intuit’s keys the server steps and the address to register', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_CLIENT_ID', 'QUICKBOOKS_CLIENT_SECRET', 'QUICKBOOKS_API_URL'],
		appKeysSet: false
	});
	const setup = step(root, 'Setup');

	expect(root.querySelector('h1')?.textContent).toBe('QuickBooks');
	expect(setup.textContent).toContain('Needs an Intuit app’s keys on the server');
	expect(setup.textContent).toContain('docker compose up -d --force-recreate app');
	expect(setup.textContent).toContain('Add this to your Intuit app’s redirect URIs');
	expect(setup.textContent).toContain(CALLBACK);
	expect(root.textContent).toContain('Not connected');
});

it('asks for the shared app’s keys behind a shared return address, and names no address to register', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_CLIENT_SECRET'],
		appKeysSet: false,
		shared: true,
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('Needs the shared Intuit app’s keys on the server');
	expect(setup.textContent).toContain('Use the shared Intuit app’s keys, from whoever runs it');
	expect(setup.textContent).toContain('Set this line in .env');
	expect(setup.textContent).not.toContain('Intuit Developer');
	expect(setup.textContent).toContain('QUICKBOOKS_CLIENT_SECRET=<value>');
	expect(setup.textContent).not.toContain('redirect URIs');
});

it('tells a server holding every Intuit key to fix its shared return values, not to create an app', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_REDIRECT_URI', 'QUICKBOOKS_SITE_LABEL'],
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('Check the shared Intuit settings on the server');
	expect(setup.textContent).toContain('Set these lines in .env');
	expect(setup.textContent).toContain('QUICKBOOKS_REDIRECT_URI=<value>');
	expect(setup.textContent).toContain('QUICKBOOKS_SITE_LABEL=<value>');
	expect(setup.textContent).not.toContain('Intuit Developer');
});

it('asks for the missing API address without sending the deployer to create an Intuit app', () => {
	const { root } = screen({ ...UNCONNECTED, unsetKeys: ['QUICKBOOKS_API_URL'], appKeysSet: false });
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('QuickBooks API address');
	expect(setup.textContent).not.toContain('Intuit Developer');
	expect(setup.textContent).toContain('QUICKBOOKS_API_URL=<value>');
	expect(setup.textContent).not.toContain('QUICKBOOKS_CLIENT_ID');
	expect(setup.textContent).not.toContain('QUICKBOOKS_CLIENT_SECRET');
	expect(setup.textContent).toContain('docker compose up -d --force-recreate app');
});

it('points to the shared app’s operator when only its API address is missing', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_API_URL'],
		appKeysSet: false,
		shared: true,
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('whoever runs the shared Intuit app');
	expect(setup.textContent).toContain('QuickBooks API address');
	expect(setup.textContent).not.toContain('Intuit Developer');
});

it('says the keys are on the server, and stands nothing else in Setup’s place', () => {
	const { root } = screen(UNCONNECTED);

	expect(step(root, 'Setup').textContent).toContain('Your Intuit app’s keys are on the server.');
	expect(step(root, 'Setup').textContent).not.toContain('.env');
	expect(step(root, 'Setup').matches('details')).toBe(true);
});

// a fold with nothing beneath it would draw a caret that opens onto nothing.
it('draws no fold for a finished Setup behind a shared return address', () => {
	const { root } = screen({ ...UNCONNECTED, shared: true, callback: null });

	expect(step(root, 'Setup').textContent).toContain(
		'The shared Intuit app’s keys are on the server.'
	);
	expect(step(root, 'Setup').textContent).not.toContain('Your Intuit app’s keys');
	expect(step(root, 'Setup').matches('details')).toBe(false);
});

// the address alone decides whose keys they are: a label still to fix does not make them a new app's.
it('asks for the shared app’s keys behind a usable shared address whose label needs fixing', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_CLIENT_SECRET', 'QUICKBOOKS_SITE_LABEL'],
		appKeysSet: false,
		shared: true,
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('Needs the shared Intuit app’s keys on the server');
	expect(setup.textContent).not.toContain('Intuit Developer');
	expect(setup.textContent).toContain('Set these lines in .env');
	expect(setup.textContent).toContain('QUICKBOOKS_SITE_LABEL=<value>');
});

it('points to Intuit Developer without a redirect URI when the shared address is unusable', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_CLIENT_SECRET', 'QUICKBOOKS_REDIRECT_URI'],
		appKeysSet: false,
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('Needs an Intuit app’s keys on the server');
	expect(setup.textContent).toContain('Intuit Developer');
	expect(setup.textContent).toContain('Set these lines in .env');
	expect(setup.textContent).not.toContain('redirect URIs');
});

it('sends the connect press as the form it is', async () => {
	const { root, posted } = screen(UNCONNECTED);

	await press(button(step(root, 'Connect'), 'Choose a company'));

	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-connect']);
});

it('offers sign-in again when QuickBooks rejects the connection', async () => {
	const { root, posted } = screen({
		...SYNCING,
		chart: { state: 'unreadable', recourse: 'reconnect', detail: 'Expired' }
	});
	expect(root.textContent).not.toContain('Connected to Riverbank Trust');
	await press(button(root, 'Sign in again'));
	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-connect']);
});

it('shows how to restore a missing key before a connected company can sync', () => {
	const { root } = screen({
		...SYNCING,
		unsetKeys: ['QUICKBOOKS_CLIENT_SECRET'],
		appKeysSet: false,
		chart: { state: 'unreadable', recourse: null, detail: 'Missing client secret' }
	});

	const setup = step(root, 'Setup');
	expect(setup.textContent).toContain('Open your existing app at Intuit Developer');
	expect(setup.textContent).toContain('Create one only if you don’t have one');
	expect(setup.textContent).toContain('matching client ID and secret');
	expect(setup.textContent).toContain('QUICKBOOKS_CLIENT_SECRET=<value>');
	expect(setup.textContent).not.toContain('QUICKBOOKS_CLIENT_ID');
	expectNoSync(root);
});

it.each([
	{
		missing: 'Income',
		guidance: 'Save an account for Income to start syncing gifts.',
		choice: 'General revenue',
		income: null,
		fee: { id: '80', name: 'Merchant fees' }
	},
	{
		missing: 'Processing fees',
		guidance: 'Save an account for Processing fees. Gifts without fees may have already synced.',
		choice: 'Bank costs',
		income: { id: '79', name: 'Contributions' },
		fee: null
	}
])(
	'explains what can sync until $missing is saved and keeps the selected holding on save',
	async ({ missing, guidance, choice, income, fee }) => {
		const { root, posted } = screen({
			...UNCONNECTED,
			company: {
				name: 'Riverbank Trust',
				awaitingAccounts: false,
				startOn: '2026-01-01',
				picks: {
					...NOTHING_PICKED,
					income,
					fee,
					undepositedFunds: { id: '4', name: 'Undeposited Funds' }
				}
			},
			chart: {
				state: 'read',
				accounts: [
					{ id: '79', label: income?.name ?? choice, roles: ['income'] },
					{ id: '80', label: fee?.name ?? choice, roles: ['fee'] },
					{ id: '4', label: 'Undeposited Funds', roles: ['undepositedFunds'] }
				]
			}
		});

		expect(step(root, 'Accounts').textContent).toContain(guidance);
		expectNoSync(root);
		await chooseAccount(root, missing, choice);
		expect(step(root, 'Accounts').textContent).toContain(guidance);
		expectNoSync(root);
		await press(button(step(root, 'Accounts'), 'Save accounts'));
		expect(posted[0]?.get('income')).toBe('79');
		expect(posted[0]?.get('fee')).toBe('80');
		expect(posted[0]?.get('undepositedFunds')).toBe('4');
	}
);

it('opens directly on account choices and sync settings for a connected company', () => {
	const { root } = screen(SYNCING);
	expect(root.textContent).not.toContain(CALLBACK);
	const headings = [...root.querySelectorAll('h2')].map((h) => h.textContent);
	expect(headings).not.toContain('Setup');
	expect(headings).not.toContain('Connect');
	expect(button(step(root, 'Accounts'), 'Save accounts').closest('details')).toBeNull();
	expect(button(step(root, 'Sync'), 'Try these again').closest('details')).toBeNull();
});

async function keyDown(key: string) {
	await act(async () => {
		document.activeElement?.dispatchEvent(
			new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
		);
	});
}

/** the company menu's one item, chosen from the keyboard, and the question it asks. */
async function askDisconnect(root: HTMLElement): Promise<HTMLDialogElement> {
	const company = button(root, 'Connected to Riverbank Trust');
	act(() => company.focus());
	await keyDown('ArrowDown');
	expect(company.getAttribute('aria-expanded')).toBe('true');
	expect(root.querySelector('[role="menuitem"]')?.textContent).toBe('Disconnect');
	await keyDown('Enter');
	const dialog = root.querySelector<HTMLDialogElement>('dialog[open]');
	if (!dialog) throw new Error('Missing disconnect confirmation');
	return dialog;
}

it('asks before disconnecting from the company menu and posts only on confirmation', async () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const { root, posted } = screen(SYNCING, async () => {
		await promise;
		return {
			form: {
				id: 'quickbooks-disconnect',
				result: { status: 'error', error: { '': ['Could not disconnect. Try again.'] } }
			}
		};
	});
	expect(root.textContent?.match(/Riverbank Trust/g)).toEqual(['Riverbank Trust']);
	const company = button(root, 'Connected to Riverbank Trust');
	const dialog = await askDisconnect(root);
	expect(posted).toHaveLength(0);
	expect(dialog.textContent).toContain('Disconnect Riverbank Trust?');
	expect(dialog.textContent).toContain('Gifts won’t sync');
	expect(dialog.textContent).toContain('sync start date');
	await press(button(dialog, 'Cancel'));
	expect(root.querySelector('dialog[open]')).toBeNull();
	expect(document.activeElement).toBe(company);
	expect(posted).toHaveLength(0);

	const disconnect = button(await askDisconnect(root), 'Disconnect');
	act(() => disconnect.focus());
	await press(disconnect);
	expect(root.querySelector('dialog[open]')).toBeNull();
	expect(document.activeElement).toBe(company);
	for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
		await keyDown(key);
		expect(company.getAttribute('aria-expanded')).toBe('false');
	}
	await press(company);
	expect(company.getAttribute('aria-expanded')).toBe('false');
	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-disconnect']);

	await act(async () => resolve());
	expect(root.textContent).toContain('Could not disconnect. Try again.');
	await press(company);
	expect(company.getAttribute('aria-expanded')).toBe('true');
});

// a missing key locks the Connect step shut, so nothing drawn inside it can be read.
it.each([
	{ server: 'holds Intuit’s keys', next: UNCONNECTED },
	{
		server: 'is missing one',
		next: {
			...UNCONNECTED,
			unsetKeys: ['QUICKBOOKS_CLIENT_SECRET'],
			appKeysSet: false
		} satisfies QuickbooksScreen
	}
])('shows Intuit’s unconfirmed disconnect while the server $server', async ({ next }) => {
	const root = reloading(SYNCING, {
		next,
		data: { disconnected: { revoked: false } }
	});
	await press(button(await askDisconnect(root), 'Disconnect'));

	expect(root.textContent).toContain('Not connected');
	const warning = [...root.querySelectorAll('p')].find((line) =>
		line.textContent?.includes('Intuit didn’t confirm the disconnect.')
	);
	expect(warning).toBeDefined();
	expect(warning?.closest('details:not([open])')).toBeNull();
	expect(document.activeElement).toBe(root.querySelector('h1'));
});

it('shows the sync date once both accounts are saved, keeping focus on the button', async () => {
	const company = SYNCING.company;
	if (company === null) throw new Error('the fixture holds a company');
	const root = reloading(
		{ ...SYNCING, company: { ...company, picks: { ...company.picks, income: null, fee: null } } },
		{ next: SYNCING, data: { saved: true } }
	);
	const ask = 'Save accounts for Income and Processing fees to start syncing gifts.';
	expect(step(root, 'Accounts').textContent).toContain(ask);
	expectNoSync(root);
	await chooseAccount(root, 'Income', 'Contributions');
	await chooseAccount(root, 'Processing fees', 'Merchant fees');
	expectNoSync(root);
	const save = button(step(root, 'Accounts'), 'Save accounts');
	act(() => save.focus());
	await press(save);

	expect(save.textContent).toContain('Saved');
	expect(root.textContent).not.toContain(ask);
	const date = step(root, 'Sync').querySelector<HTMLInputElement>('input[name="start_on"]');
	expect(date?.value).toBe('2026-01-01');
	expect(document.activeElement).toBe(save);
});

it('keeps sync on hold until the new company’s accounts are saved', async () => {
	const company = SYNCING.company;
	if (company === null) throw new Error('the fixture holds a company');
	const { root, posted } = screen({
		...SYNCING,
		company: { ...company, awaitingAccounts: true, picks: NOTHING_PICKED }
	});

	const hold = 'The company changed. Sync is paused until you save accounts.';
	expect(step(root, 'Accounts').textContent).toContain(hold);
	expectNoSync(root);

	await chooseAccount(root, 'Income', 'Contributions');
	await chooseAccount(root, 'Processing fees', 'Merchant fees');
	expectNoSync(root);
	await press(button(step(root, 'Accounts'), 'Save accounts'));

	expect(step(root, 'Accounts').textContent).toContain(hold);
	expectNoSync(root);
	expect(posted).toHaveLength(1);
	expect(Object.fromEntries(posted[0] as FormData)).toEqual({
		__form_id__: 'quickbooks-accounts',
		income: '79',
		fee: '80',
		stripeBalance: '',
		paypalBalance: '',
		chariotBalance: '',
		nowpaymentsBalance: '',
		undepositedFunds: ''
	});
});

it('distinguishes failed entries from adjustments waiting on a gift and retries the failures', async () => {
	const { root, posted } = screen({
		...SYNCING,
		backlog: { failed: 2, behind: '3 days', held: { refunds: 1, gifts: 1 } }
	});
	const sync = step(root, 'Sync');

	expect(sync.textContent).toContain('2 entries didn’t sync. QuickBooks is 3 days behind.');
	expect(sync.textContent).toContain('1 adjustment is waiting on a gift that didn’t sync.');
	expect(sync.textContent).toContain('any related refunds or dispute adjustments');
	await press(button(sync, 'Try these again'));

	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-retry']);
});

/** the start-date box, typed into the way a keystroke does. */
async function pickStart(root: HTMLElement, day: string): Promise<void> {
	const box = step(root, 'Sync').querySelector<HTMLInputElement>('input[name="start_on"]');
	if (box === null) throw new Error('no start-date box');
	const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
	await act(async () => {
		set?.call(box, day);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

const SEND_PAST = {
	title: 'Send past gifts?',
	press: 'Send gifts',
	rank: 'exit',
	lines: ['Gifts: 2', 'Company: Riverbank Trust']
};

it('previews a move earlier, asks before sending past gifts, and moves once answered', async () => {
	const { root, posted } = screen(SYNCING, (body) =>
		body.get('__form_id__') === 'quickbooks-start-date-preview'
			? { preview: { startOn: body.get('start_on'), ask: SEND_PAST } }
			: { moved: body.get('start_on') }
	);

	await pickStart(root, '2025-11-01');
	await press(button(step(root, 'Sync'), 'Save'));

	const dialog = root.querySelector('dialog');
	expect(dialog?.textContent).toContain('Send past gifts?');
	expect(dialog?.textContent).toContain('Gifts: 2');
	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-start-date-preview']);

	await press(button(dialog as HTMLElement, 'Send gifts'));

	expect(posted.map((body) => [body.get('__form_id__'), body.get('start_on')])).toEqual([
		['quickbooks-start-date-preview', '2025-11-01'],
		['quickbooks-start-date', '2025-11-01']
	]);
});

it('can change the sync date with no failed gifts and no confirmation needed', async () => {
	const { root, posted } = screen({ ...SYNCING, backlog: null }, (body) =>
		body.get('__form_id__') === 'quickbooks-start-date-preview'
			? { preview: { startOn: body.get('start_on'), ask: null } }
			: { moved: body.get('start_on') }
	);

	await pickStart(root, '2026-03-01');
	await press(button(step(root, 'Sync'), 'Save'));

	expect(root.querySelector('dialog')).toBeNull();
	expect(posted.map((body) => [body.get('__form_id__'), body.get('start_on')])).toEqual([
		['quickbooks-start-date-preview', '2026-03-01'],
		['quickbooks-start-date', '2026-03-01']
	]);
});
