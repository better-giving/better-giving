import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, ScrollRestoration } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import { withToasts } from '$lib/admin/toasts.testing';
import { configurationDocUrl } from '$lib/deployment-wording';
import type { HeldReason } from '$lib/server/accounting/backlog';
import type { RefusalWords } from '$lib/server/accounting/provider';
import type { QuickbooksScreen } from '$lib/server/accounting/quickbooks-screen';
import QuickBooks from './_app.admin.integrations.quickbooks';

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

/** a refusal with every part it can have. */
const CLOSED = {
	problem: 'The books are closed for this period.',
	fix: 'Change the closing date in QuickBooks.',
	said: [{ code: '6210', message: 'Account Period Closed' }]
} satisfies HeldReason['reason'];

/** a second one, with no code or message of QuickBooks' own. */
const EURO = {
	problem: 'QuickBooks is set to USD only.',
	fix: 'Turn on multicurrency in QuickBooks.',
	said: []
} satisfies HeldReason['reason'];

/** an account nobody has picked, which entries wait on. */
const UNPICKED = {
	problem: 'No account is chosen for Stripe balance.',
	fix: 'Choose one under Accounts.',
	said: []
} satisfies HeldReason['reason'];

/** a refusal a later run may clear, so there is nothing to do about it. */
const BUSY = {
	problem: 'QuickBooks had a problem on its side.',
	fix: null,
	message: null,
	code: null
} satisfies RefusalWords;

/** a refusal that stops every gift. */
const ENDED = {
	problem: 'The QuickBooks subscription has ended.',
	fix: 'Resubscribe in QuickBooks.',
	message: 'Invalid Company Status',
	code: '6190'
} satisfies RefusalWords;

/** QuickBooks refusing the connection itself, which a sign-in answers. */
const LAPSED = {
	state: 'unreadable',
	recourse: 'reconnect',
	why: {
		problem: 'QuickBooks turned this connection down.',
		fix: null,
		message: 'Token expired',
		code: '3200'
	}
} satisfies QuickbooksScreen['chart'];

/** a deployment holding Intuit's keys and no company. */
const UNCONNECTED: QuickbooksScreen = {
	unsetKeys: [],
	appKeysSet: true,
	shared: false,
	callback: CALLBACK,
	company: null,
	chart: null,
	stopped: null,
	holdings: ['undepositedFunds'],
	backlog: null,
	unpicked: [],
	retried: 0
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
	stopped: null,
	backlog: { failed: 2, reasons: [{ reason: CLOSED, entries: 2, held: null }] },
	unpicked: [],
	retried: 0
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
 * gives each body; by default it never settles, which holds the press in flight. `beside` is
 * drawn after the screen, on the same router.
 */
function screen(
	quickbooks: LoaderData['quickbooks'],
	answer: (body: FormData) => unknown = () => new Promise<never>(() => {}),
	beside: ReactNode = null
): { root: HTMLElement; posted: FormData[] } {
	const posted: FormData[] = [];
	const loaderData: LoaderData = { quickbooks };
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: () =>
				createElement(
					Fragment,
					null,
					createElement(QuickBooks as never, { loaderData, params: {}, matches: [] }),
					beside
				),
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
	const found = [...within.querySelectorAll('button')].find((b) => named(b) === label);
	if (found === undefined) throw new Error(`no button reads "${label}"`);
	return found;
}

/** what a control is called: its label, or the words on it. */
const named = (control: Element): string | null =>
	control.getAttribute('aria-label') ?? control.textContent;

/** the words a control points at as its description. */
const described = (control: Element): string | null | undefined =>
	document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent;

async function press(control: HTMLElement): Promise<void> {
	await act(async () => {
		control.click();
	});
}

function expectNoSync(root: HTMLElement) {
	expect(root.querySelector('input[name="start_on"]')).toBeNull();
	expect(root.textContent).not.toContain('Try these again');
}

/** the way to the accounts inside a reason that waits on one. */
function accountsLink(root: HTMLElement): HTMLAnchorElement {
	const link = step(root, 'Sync').querySelector<HTMLAnchorElement>('li a');
	if (link === null) throw new Error('no reason links anywhere');
	return link;
}

/** the rows under the warning in Sync, each a reason's words and the entries it holds. */
function reasons(root: HTMLElement): (string | null)[][] {
	return [...step(root, 'Sync').querySelectorAll('li summary')].map((row) =>
		[...row.querySelectorAll('span')].map((part) => part.textContent)
	);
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

it('says so when the connection cannot be read', () => {
	const { root } = screen('unreadable');
	expect(root.textContent).toContain('Couldn’t load QuickBooks settings. Reload the page.');
});

it('gives a deployment without Intuit’s keys the setup guide link and the address to register', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_CLIENT_ID', 'QUICKBOOKS_CLIENT_SECRET', 'QUICKBOOKS_API_URL'],
		appKeysSet: false
	});
	const setup = step(root, 'Setup');

	expect(root.querySelector('h1')?.textContent).toBe('QuickBooks');
	expect(setup.textContent).toContain('Needs an Intuit app’s keys on the server');
	expect(setup.textContent).toContain('Follow the QuickBooks setup guide');
	expect(
		[...setup.querySelectorAll('a')].some(
			(link) => link.getAttribute('href') === configurationDocUrl('quickbooks-app-credentials')
		)
	).toBe(true);
	expect(setup.textContent).toContain('Callback URL for QuickBooks setup');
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
	expect(setup.querySelector('a')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-shared-return-address')
	);
	expect(setup.textContent).not.toContain('Intuit Developer');
	expect(setup.textContent).not.toContain('Callback URL');
});

it('tells a server holding every Intuit key to fix its shared return values, not to create an app', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_REDIRECT_URI', 'QUICKBOOKS_SITE_LABEL'],
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('Check the shared Intuit settings on the server');
	expect(setup.querySelector('a')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-shared-return-address')
	);
	expect(setup.textContent).not.toContain('Intuit Developer');
});

it('asks for the missing API address without sending the deployer to create an Intuit app', () => {
	const { root } = screen({ ...UNCONNECTED, unsetKeys: ['QUICKBOOKS_API_URL'], appKeysSet: false });
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('QuickBooks API address');
	expect(setup.textContent).not.toContain('Intuit Developer');
	expect(setup.querySelector('a')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-app-credentials')
	);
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
	expect(setup.querySelector('a')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-shared-return-address')
	);
	expect(setup.textContent).not.toContain('Intuit Developer');
});

it('says on each locked step what comes first', () => {
	const unset = screen({ ...UNCONNECTED, unsetKeys: ['QUICKBOOKS_CLIENT_ID'], appKeysSet: false });
	expect(step(unset.root, 'Connect').textContent).toContain('Finish Setup first.');
	expect(step(unset.root, 'Accounts').textContent).toContain('Connect a company first.');

	const ready = screen(UNCONNECTED);
	expect(step(ready.root, 'Connect').textContent).not.toContain('Finish Setup first.');
	expect(step(ready.root, 'Accounts').textContent).toContain('Connect a company first.');
});

it('says the keys are on the server, and stands nothing else in Setup’s place', () => {
	const { root } = screen(UNCONNECTED);

	expect(step(root, 'Setup').textContent).toContain('Your Intuit app’s keys are on the server.');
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
	expect(setup.querySelector('a')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-shared-return-address')
	);
});

it('links to the QuickBooks credentials guide without a redirect URI when the shared address is unusable', () => {
	const { root } = screen({
		...UNCONNECTED,
		unsetKeys: ['QUICKBOOKS_CLIENT_SECRET', 'QUICKBOOKS_REDIRECT_URI'],
		appKeysSet: false,
		callback: null
	});
	const setup = step(root, 'Setup');

	expect(setup.textContent).toContain('Needs an Intuit app’s keys on the server');
	expect(setup.textContent).toContain('Follow the QuickBooks setup guide');
	expect(
		[...setup.querySelectorAll('a')].some(
			(link) => link.getAttribute('href') === configurationDocUrl('quickbooks-app-credentials')
		)
	).toBe(true);
	expect(setup.textContent).not.toContain('Callback URL');
});

it('sends the connect press as the form it is', async () => {
	const { root, posted } = screen(UNCONNECTED);

	await press(button(step(root, 'Connect'), 'Choose a company'));

	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-connect']);
});

it('offers sign-in again when QuickBooks rejects the connection', async () => {
	const { root, posted } = screen({
		...SYNCING,
		chart: LAPSED
	});
	expect(root.querySelector('[role="alert"]')?.textContent).toBe(LAPSED.why.problem);
	expect(root.textContent).toContain('Token expired');
	expect(root.textContent).toContain('3200');
	expect(root.textContent).toContain('Riverbank Trust');
	expect(root.textContent).not.toContain('Connected to');
	await press(button(root, 'Sign in again'));
	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-connect']);
});

it('gives the next step a refused connection names, beside the sign-in', () => {
	const { root } = screen({
		...SYNCING,
		chart: { ...LAPSED, why: { ...LAPSED.why, fix: 'Give them permission in QuickBooks.' } }
	});

	const connect = step(root, 'Connect');
	expect(connect.querySelector('[role="alert"]')?.textContent).toContain(
		'Give them permission in QuickBooks.'
	);
	button(connect, 'Sign in again');
});

it('shows how to restore a missing key before a connected company can sync', () => {
	const { root } = screen({
		...SYNCING,
		unsetKeys: ['QUICKBOOKS_CLIENT_SECRET'],
		appKeysSet: false,
		chart: { state: 'unreadable', recourse: null, why: BUSY }
	});

	const setup = step(root, 'Setup');
	expect(setup.textContent).toContain('Follow the QuickBooks setup guide');
	expect(
		[...setup.querySelectorAll('a')].some(
			(link) => link.getAttribute('href') === configurationDocUrl('quickbooks-app-credentials')
		)
	).toBe(true);
	// a reload can't bring the accounts back before the key is set.
	expect(root.textContent).not.toContain('Reload the page');
	expect(root.textContent).not.toContain('Connected to');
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
	const company = button(root, 'More actions');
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
	const company = button(root, 'More actions');
	expect(described(company)).toBe('Connected to Riverbank Trust');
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
	expect(described(company)).toBe('Disconnecting…');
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

it('gives one reason as one closed row, holding what to do and the error QuickBooks’ support asks for', async () => {
	const { root, posted } = screen(SYNCING);
	const sync = step(root, 'Sync');

	expect(sync.querySelector('h3')?.textContent).toBe('2 entries need your help to sync');
	// the count over it is this row's own.
	expect(reasons(root)).toEqual([[CLOSED.problem]]);
	const row = sync.querySelector('li details');
	expect(row?.hasAttribute('open')).toBe(false);
	expect(row?.textContent).toContain(CLOSED.fix);
	expect(row?.textContent).toContain('QuickBooks error 6210');
	expect(row?.textContent).toContain('Account Period Closed');

	await press(button(sync, 'Try these again'));
	expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-retry']);
});

it('says which adjustments wait on the gifts behind a reason, on that reason’s own row', () => {
	const { root } = screen({
		...SYNCING,
		backlog: {
			failed: 3,
			reasons: [
				{ reason: CLOSED, entries: 2, held: { refunds: 2, gifts: 1 } },
				{ reason: EURO, entries: 1, held: null }
			]
		}
	});

	const [closed, euro] = step(root, 'Sync').querySelectorAll('li');
	expect(closed?.textContent).toContain('2 adjustments are waiting on a gift that didn’t sync.');
	expect(closed?.textContent).toContain('any related refunds or dispute adjustments');
	expect(euro?.textContent).not.toContain('waiting on a gift');
});

it('counts the entries of each reason, and offers a retry for those given up on alone', () => {
	const { root } = screen({
		...SYNCING,
		backlog: {
			failed: 3,
			reasons: [
				{ reason: CLOSED, entries: 2, held: null },
				{ reason: EURO, entries: 1, held: null }
			]
		},
		unpicked: [{ reason: UNPICKED, entries: 2 }],
		retried: 1
	});
	const sync = step(root, 'Sync');

	expect(sync.querySelector('h3')?.textContent).toBe('5 entries need your help to sync');
	expect(reasons(root)).toEqual([
		[CLOSED.problem, '2 entries'],
		[EURO.problem, '1 entry'],
		[UNPICKED.problem, '2 entries']
	]);
	button(sync, 'Try 3 entries again');
	expect(sync.textContent).toContain(
		'1 more entry will be sent again automatically within an hour.'
	);
});

it('asks for an account alone with a way to the accounts, and no retry to press', () => {
	const { root } = screen({
		...SYNCING,
		backlog: null,
		unpicked: [{ reason: UNPICKED, entries: 1 }]
	});
	const sync = step(root, 'Sync');

	expect(sync.querySelector('h3')?.textContent).toBe('1 entry needs your help to sync');
	expect(sync.querySelector('li')?.textContent).toContain('Choose one under Accounts.');
	expect(sync.querySelector('li')?.textContent).toContain(
		'The entry is then sent again automatically within an hour.'
	);
	expect(root.querySelector(accountsLink(root).hash)?.textContent).toBe('Accounts');
	expect([...sync.querySelectorAll('button')].map(named)).toEqual(['Save']);
});

it('goes to the Accounts heading on every press of a reason’s link, and takes focus with it', async () => {
	const scrolledTo: (string | null)[] = [];
	const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
		this: Element
	) {
		scrolledTo.push(this.textContent);
	});
	onTestFinished(() => scroll.mockRestore());
	const { root } = screen(
		{ ...SYNCING, backlog: null, unpicked: [{ reason: UNPICKED, entries: 1 }] },
		undefined,
		createElement(ScrollRestoration)
	);

	for (const pressed of [1, 2]) {
		const link = accountsLink(root);
		act(() => link.focus());
		await press(link);
		expect(scrolledTo).toEqual(Array(pressed).fill('Accounts'));
		expect(document.activeElement?.id).toBe('quickbooks-accounts');
		// what lets a browser focus a heading.
		expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
	}
});

it('lists every answer QuickBooks gave for one reason inside its one row', () => {
	const { root } = screen({
		...SYNCING,
		backlog: {
			failed: 3,
			reasons: [
				{
					reason: {
						...CLOSED,
						said: [...CLOSED.said, { code: '6240', message: 'Duplicate Name' }]
					},
					entries: 3,
					held: null
				}
			]
		}
	});

	const rows = step(root, 'Sync').querySelectorAll('li');
	expect(rows).toHaveLength(1);
	for (const part of ['6210', 'Account Period Closed', '6240', 'Duplicate Name'])
		expect(rows[0]?.textContent).toContain(part);
});

it('gives QuickBooks’ message without a code where it gave none', () => {
	const { root } = screen({
		...SYNCING,
		backlog: {
			failed: 1,
			reasons: [
				{
					reason: { ...CLOSED, said: [{ code: null, message: 'Account Period Closed' }] },
					entries: 1,
					held: null
				}
			]
		}
	});
	const sync = step(root, 'Sync');

	expect(sync.textContent).toContain('QuickBooks error');
	expect(sync.textContent).not.toMatch(/QuickBooks error\s*\d/);
	expect(sync.textContent).toContain('Account Period Closed');
	expect(sync.querySelector('h3')?.textContent).toBe('1 entry needs your help to sync');
	expect(reasons(root)).toEqual([[CLOSED.problem]]);
	button(sync, 'Try 1 entry again');
});

it('says entries will be sent again with no press to make', () => {
	const { root } = screen({ ...SYNCING, backlog: null, retried: 1 });
	const sync = step(root, 'Sync');

	expect(sync.textContent).toContain('1 entry will be sent again automatically within an hour');
	expect(sync.textContent).not.toContain('need');
	expect([...sync.querySelectorAll('button')].map(named)).toEqual(['Save']);
});

it('says nothing is being sent, and why, without offering a sign-in that would not fix it', () => {
	const { root } = screen({ ...SYNCING, backlog: null, stopped: ENDED });

	expect(root.textContent).toContain('Nothing is being sent to QuickBooks');
	expect(root.textContent).toContain(ENDED.problem);
	expect(root.textContent).toContain(ENDED.fix);
	expect(root.textContent).toContain(ENDED.code);
	expect(root.textContent).toContain(ENDED.message);
	expect(root.textContent).not.toContain('Sign in again');
	// the notice is read before the company it is about.
	const said = root.textContent ?? '';
	expect(said.indexOf('Nothing is being sent')).toBeLessThan(said.indexOf('Connected to'));
});

it.each([
	{ refused: 'every gift is stopped', on: { stopped: ENDED } },
	{ refused: 'the connection has lapsed', on: { chart: LAPSED } }
])(
	'folds away the entries given up on while $refused, and warns of nothing else',
	async ({ on }) => {
		const { root, posted } = screen(
			{
				...SYNCING,
				...on,
				backlog: {
					failed: 3,
					reasons: [
						{ reason: CLOSED, entries: 2, held: null },
						{ reason: EURO, entries: 1, held: null }
					]
				}
			},
			() => ({ retried: 3 })
		);
		const sync = step(root, 'Sync');

		expect(sync.textContent).not.toContain('your help to sync');
		const fold = sync.querySelector('details');
		expect(fold?.hasAttribute('open')).toBe(false);
		expect(fold?.querySelector('summary')?.textContent).toBe('3 entries didn’t sync');
		expect([...(fold?.querySelectorAll('li') ?? [])].map((line) => line.textContent)).toEqual([
			expect.stringContaining(`${CLOSED.problem}2 entries${CLOSED.fix}`),
			expect.stringContaining(`${EURO.problem}1 entry${EURO.fix}`)
		]);

		await press(button(sync, 'Try these again'));
		expect(posted.map((body) => body.get('__form_id__'))).toEqual(['quickbooks-retry']);
		const answer = sync.querySelector('[role="status"]');
		expect(answer?.textContent).toBe('3 queued to sync again.');
		// a fold closed after the press would hide it.
		expect(answer?.closest('details')).toBeNull();
	}
);

it('moves focus to the Sync heading once a retry leaves nothing to press, and says what was queued', async () => {
	const root = reloading(SYNCING, {
		next: { ...SYNCING, backlog: null },
		data: { retried: 2 }
	});
	const announcer = step(root, 'Sync').querySelector('[role="status"]');
	const retry = button(step(root, 'Sync'), 'Try these again');
	act(() => retry.focus());
	await press(retry);

	expect(document.activeElement?.textContent).toBe('Sync');
	// what lets a browser focus a heading.
	expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
	// the line that was there before the press, so the words arriving in it are announced.
	expect(step(root, 'Sync').querySelector('[role="status"]')).toBe(announcer);
	expect(announcer?.textContent).toBe('2 queued to sync again.');
});

it.each([
	{ label: 'Choose a company', where: 'Connect', id: 'quickbooks-connect', on: UNCONNECTED },
	{
		label: 'Save accounts',
		where: 'Accounts',
		id: 'quickbooks-accounts',
		on: {
			...SYNCING,
			company: {
				name: 'Riverbank Trust',
				awaitingAccounts: false,
				startOn: '2026-01-01',
				picks: NOTHING_PICKED
			}
		}
	},
	{ label: 'Try these again', where: 'Sync', id: 'quickbooks-retry', on: SYNCING },
	{ label: 'Save', where: 'Sync', id: 'quickbooks-start-date-preview', on: SYNCING }
])('describes $label by why it was refused', async ({ label, where, id, on }) => {
	const { root } = screen(on, () => ({
		form: { id, result: { status: 'error', error: { '': ['That failed. Try again.'] } } }
	}));
	if (id === 'quickbooks-accounts') await chooseAccount(root, 'Income', 'Contributions');
	if (id === 'quickbooks-start-date-preview') await pickStart(root, '2025-11-01');
	await press(button(step(root, where), label));

	expect(described(button(step(root, where), label))).toBe('That failed. Try again.');
});

it('leaves focus on the retry while there is still something to press it for', async () => {
	const root = reloading(SYNCING, { next: SYNCING, data: { retried: 1 } });
	const retry = button(step(root, 'Sync'), 'Try these again');
	act(() => retry.focus());
	await press(retry);

	expect(document.activeElement).toBe(retry);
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

it('renders a clickable QuickBooks setup guide link when saving accounts fails on missing server config', async () => {
	const { root } = screen(
		{
			...SYNCING,
			company: {
				name: 'Riverbank Trust',
				awaitingAccounts: false,
				startOn: '2026-01-01',
				picks: NOTHING_PICKED
			}
		},
		() => ({
			form: {
				id: 'quickbooks-accounts',
				result: {
					status: 'error',
					error: {
						'': [
							'This site can’t reach QuickBooks because the Intuit app settings aren’t configured on the server. Finish QuickBooks setup on the server and try again.'
						]
					}
				}
			},
			refusalDocSection: 'quickbooks-app-credentials' as const
		})
	);
	await chooseAccount(root, 'Income', 'Contributions');
	await press(button(step(root, 'Accounts'), 'Save accounts'));

	const accounts = step(root, 'Accounts');
	expect(accounts.textContent).toContain('Intuit app settings aren’t configured on the server');
	const guide = accounts.querySelector<HTMLAnchorElement>('a[href]');
	expect(guide?.getAttribute('href')).toBe(configurationDocUrl('quickbooks-app-credentials'));
	expect(guide?.textContent).toContain('QuickBooks setup guide');
});

it('renders a clickable anchored QuickBooks guide link in the stopped banner when docSection is present', () => {
	const { root } = screen({
		...SYNCING,
		stopped: {
			problem:
				'This site can’t connect to QuickBooks because the shared return settings aren’t valid.',
			fix: 'Fix the shared return settings on the server and try again.',
			message: null,
			code: null,
			docSection: 'quickbooks-shared-return-address'
		}
	});

	const banner = root.querySelector('.adm-banner');
	expect(banner?.textContent).toContain(
		'Fix the shared return settings on the server and try again.'
	);
	const link = banner?.querySelector('a');
	expect(link?.getAttribute('href')).toBe(configurationDocUrl('quickbooks-shared-return-address'));
	expect(link?.textContent).toContain('QuickBooks shared return address guide');
});

it('renders a clickable QuickBooks setup guide link on turned-down Connect and backlog Remedy refusals', () => {
	const { root: lapsedRoot } = screen({
		...SYNCING,
		chart: {
			state: 'unreadable',
			recourse: 'reconnect',
			why: {
				problem: 'The Intuit app settings aren’t accepted by QuickBooks.',
				fix: null,
				message: null,
				code: null,
				docSection: 'quickbooks-app-credentials'
			}
		}
	});
	const connectStep = step(lapsedRoot, 'Connect');
	expect(connectStep.querySelector<HTMLAnchorElement>('a[href]')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-app-credentials')
	);

	const { root: backlogRoot } = screen({
		...SYNCING,
		backlog: {
			failed: 1,
			reasons: [
				{
					reason: {
						problem: 'Intuit app settings aren’t configured on the server.',
						fix: 'Finish QuickBooks setup on the server and try again.',
						docSection: 'quickbooks-app-credentials',
						said: []
					},
					entries: 1,
					held: null
				}
			]
		}
	});
	const syncStep = step(backlogRoot, 'Sync');
	expect(syncStep.querySelector<HTMLAnchorElement>('a[href]')?.getAttribute('href')).toBe(
		configurationDocUrl('quickbooks-app-credentials')
	);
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
