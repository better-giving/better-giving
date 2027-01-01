import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createRoutesStub, data, redirect, useActionData, useLoaderData } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import type { Connection } from '$lib/admin/connector/connections';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { browserIn } from '$lib/admin/viewer-time.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import Connector, { clientAction } from './_app.admin.integrations.connector';

// what the AI page draws of the live connections, the question a Revoke asks, and what a revoke
// says and leaves the focus on. the server half is ./_app.admin.integrations.connector.db.spec.ts.
// the list is drawn twice, as a table and as blocks, and only the stylesheet picks one; a case reads
// the table unless it says otherwise.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `appendChild` for the reason ./_app.admin.members.dom.spec.tsx gives. */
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

const SCREEN = '/admin/integrations/connector';

const CLAUDE: Connection = {
	id: 'c1',
	app: 'claude',
	name: 'Claude',
	key: 'bgc_7Qm2…a1b2',
	allowedBy: 'Ada Okafor',
	// late on 21 Oct UTC, which is already 22 Oct in Manila.
	createdAt: '2026-10-21T16:23:00.000Z',
	lastUsedAt: '2026-10-25T16:00:00.000Z'
};

const SECOND: Connection = { ...CLAUDE, id: 'c2', key: 'bgc_9Lr4…c3d4', allowedBy: 'Ben Ito' };

const REVOKE_CLAUDE = 'Revoke Claude, allowed by Ada Okafor, connected 22 Oct 2026, 00:23';

/** what a press on the question comes back as. */
type Answer = 'lands' | 'fails' | 'offline';

/** the page over `connections`, at `at`, with each revoke's id kept and answered as `answer`. */
function page(connections: Connection[], { at = SCREEN, answer = 'lands' as Answer } = {}) {
	const sent: (string | null)[] = [];
	const answers = { next: answer, held: Promise.resolve() };
	let live = connections;
	let revoked = false;
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: () =>
				createElement(Connector as never, {
					loaderData: useLoaderData(),
					actionData: useActionData(),
					params: {},
					matches: []
				}),
			loader: () => {
				const loaded = { connections: live, revoked };
				revoked = false;
				return loaded;
			},
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						if (answers.next === 'offline') throw new TypeError('Failed to fetch');
						const body = await args.request.formData();
						const id = body.get('connection_id') as string | null;
						sent.push(id);
						await answers.held;
						if (answers.next === 'fails') {
							const result = { status: 'error', error: { '': ['not revoked'] } };
							return data({ form: { id: body.get(WHICH_FORM), result } }, { status: 500 });
						}
						live = live.filter((connection) => connection.id !== id);
						revoked = true;
						throw redirect(SCREEN);
					}
				} as never)
		}
	]);
	const hydrationData = { loaderData: { '0': { connections, revoked: false } } };
	return { sent, answers, tree: createElement(Stub, { initialEntries: [at], hydrationData }) };
}

/** lets the stub's loader and action run and the router commit what they answered. */
async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	}
}

const table = (root: Element) => root.querySelector('table');
const question = (root: Element) => root.querySelector<HTMLElement>('[role="alertdialog"]');

/** the table's rows, each cell by the column's own head. */
function rows(root: Element): Record<string, string | null>[] {
	const heads = [...(table(root)?.querySelectorAll('thead th') ?? [])].map((th) => th.textContent);
	return [...(table(root)?.querySelectorAll('tbody tr') ?? [])].map((tr) =>
		Object.fromEntries([...tr.children].map((cell, i) => [heads[i], cell.textContent]))
	);
}

function named(root: Element | null, name: string): HTMLElement {
	const found = [...(root?.querySelectorAll<HTMLElement>('button, a') ?? [])].find(
		(control) => (control.getAttribute('aria-label') ?? control.textContent?.trim()) === name
	);
	if (!found) throw new Error(`nothing named ${name} to press`);
	return found;
}

async function press(control: HTMLElement): Promise<void> {
	control.focus();
	await act(async () => control.click());
	await settle();
}

/** Escape as a browser says it to an open dialog. */
async function pressEscape(root: Element): Promise<void> {
	await act(async () => question(root)?.dispatchEvent(new Event('cancel', { cancelable: true })));
	await settle();
}

it('lists each assistant with who allowed it and its times in the viewer’s zone', () => {
	browserIn('Asia/Manila');
	const root = mount(page([CLAUDE]).tree);

	expect(rows(root)).toEqual([
		{
			Assistant: 'Claude',
			'Allowed by': 'Ada Okafor',
			'Last used': '26 Oct 2026, 00:00',
			Connected: '22 Oct 2026',
			Key: 'bgc_7Qm2…a1b2',
			Revoke: 'Revoke'
		}
	]);
	const block = root.querySelector('ul li');
	expect(block?.querySelector('p')?.textContent).toBe('Claude');
	expect(named(block, REVOKE_CLAUDE).getAttribute('href')).toBe(`${SCREEN}?confirm=c1`);
});

it('says so of an assistant with no name, one never used and one nobody is known to have allowed', () => {
	const root = mount(
		page([{ ...CLAUDE, app: null, name: null, allowedBy: null, lastUsedAt: null }]).tree
	);

	expect(rows(root)).toMatchObject([
		{ Assistant: 'Unknown assistant', 'Allowed by': '—', 'Last used': 'Never' }
	]);
	expect([...root.querySelectorAll('ul dt')].map((dt) => dt.textContent)).toEqual([
		'Last used',
		'Connected',
		'Key'
	]);
});

it('says how to connect where nothing is connected', () => {
	const root = mount(page([]).tree);

	expect(root.textContent).toContain('No connections yet.');
	expect(table(root)).toBeNull();
});

it('names two connections of one assistant apart on their presses', () => {
	browserIn('Asia/Manila');
	const later = { ...CLAUDE, id: 'c3', createdAt: '2026-10-21T16:41:00.000Z' };
	const root = mount(page([CLAUDE, later, { ...SECOND, allowedBy: null }]).tree);

	expect(
		[...(table(root)?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('aria-label'))
	).toEqual([
		REVOKE_CLAUDE,
		'Revoke Claude, allowed by Ada Okafor, connected 22 Oct 2026, 00:41',
		'Revoke Claude, connected 22 Oct 2026, 00:23'
	]);
});

it('leaves a connection’s times out of the server’s markup until the viewer’s zone is known', () => {
	// no `admin_zone` cookie, so no ViewerZoneProvider names a zone above the screen.
	const held = document.createElement('div');
	held.innerHTML = renderToString(withToasts(page([CLAUDE]).tree));

	expect(rows(held)).toMatchObject([{ 'Last used': '', Connected: '' }]);
	expect(table(held)?.querySelector('a')?.getAttribute('aria-label')).toBe(
		'Revoke Claude, allowed by Ada Okafor'
	);
});

it.each([
	['Cancel', (root: Element) => press(named(question(root), 'Cancel'))],
	['Escape', pressEscape]
])('asks before it revokes, and %s revokes nothing and goes back to the row', async (_, leave) => {
	browserIn('Asia/Manila');
	const { tree, sent } = page([CLAUDE, SECOND]);
	const root = mount(tree);
	const revoke = named(
		table(root),
		'Revoke Claude, allowed by Ben Ito, connected 22 Oct 2026, 00:23'
	);

	await press(revoke);
	expect(question(root)?.querySelector('h2')?.textContent).toBe('Revoke Claude?');
	expect(question(root)?.textContent).toContain('bgc_9Lr4…c3d4');
	expect(document.activeElement?.textContent).toBe('Cancel');

	await leave(root);
	expect(question(root)).toBeNull();
	expect(document.activeElement).toBe(revoke);
	expect(sent).toEqual([]);
});

it('revokes the connection asked about, says so and leaves the focus on the page’s heading', async () => {
	const { tree, sent } = page([CLAUDE, SECOND], { at: `${SCREEN}?confirm=c2` });
	const root = mount(tree);

	await press(named(question(root), 'Revoke access'));

	expect(sent).toEqual(['c2']);
	expect(question(root)).toBeNull();
	expect(rows(root).map((row) => row.Key)).toEqual(['bgc_7Qm2…a1b2']);
	expect(await toasts()).toEqual(['Connection revoked']);
	expect(document.activeElement?.textContent).toBe('AI');
});

it('sends one revoke however often it is pressed, and takes the last refusal back as it tries again', async () => {
	const { tree, sent, answers } = page([CLAUDE], { at: `${SCREEN}?confirm=c1`, answer: 'fails' });
	const root = mount(tree);
	await press(named(question(root), 'Revoke access'));

	let release = () => {};
	answers.held = new Promise((resolve) => {
		release = resolve;
	});
	answers.next = 'lands';
	const again = named(question(root), 'Try again');
	await press(again);
	await press(again);
	expect(question(root)?.querySelector('[role="alert"]')?.textContent).toBe('');

	release();
	await settle();
	expect(question(root)).toBeNull();
	expect(sent).toEqual(['c1', 'c1']);
});

it.each(['fails', 'offline'] as const)(
	'keeps the question up when a revoke %s, says so and offers it again',
	async (answer) => {
		const { tree, answers } = page([CLAUDE], { at: `${SCREEN}?confirm=c1`, answer });
		const root = mount(tree);

		await press(named(question(root), 'Revoke access'));
		expect(question(root)?.querySelector('[role="alert"]')?.textContent).toBe(
			'Couldn’t revoke Claude'
		);
		expect(rows(root)).toHaveLength(1);

		answers.next = 'lands';
		await press(named(question(root), 'Try again'));
		expect(question(root)).toBeNull();
		expect(await toasts()).toEqual(['Connection revoked']);
	}
);

it('asks about an assistant with no name without naming it, and asks nothing about one not listed', async () => {
	const nameless = { ...CLAUDE, app: null, name: null };
	const root = mount(page([nameless], { at: `${SCREEN}?confirm=c1`, answer: 'fails' }).tree);
	expect(question(root)?.querySelector('h2')?.textContent).toBe('Revoke this assistant?');

	await press(named(question(root), 'Revoke access'));
	expect(question(root)?.querySelector('[role="alert"]')?.textContent).toBe(
		'Couldn’t revoke this assistant'
	);

	expect(question(mount(page([CLAUDE], { at: `${SCREEN}?confirm=c9` }).tree))).toBeNull();
});
