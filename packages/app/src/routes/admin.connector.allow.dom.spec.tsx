import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { Assistant } from '$lib/connector/assistants';
import ConnectorAllow from './admin.connector.allow';

// what the Allow screen draws from its reading: who is asking, the account it would act as, and the
// two answers. where each answer sends the browser is ./connector.v1.db.spec.ts.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = '/admin/connector/allow?state=st-123&client=claude';

type Reading = {
	blocked?: boolean;
	allowed?: boolean;
	org?: string | null;
	client?: Assistant | null;
};

function screen(over: Reading = {}, action?: (sent: FormData) => void) {
	const loaderData = {
		blocked: false,
		allowed: true,
		org: 'Riverbank Trust',
		client: 'claude',
		email: 'ada@riverbanktrust.org',
		...over
	};
	const Stub = createRoutesStub([
		{
			path: '/admin/connector/allow',
			action: async ({ request }) => {
				action?.(await request.formData());
				return null;
			},
			Component: () =>
				createElement(ConnectorAllow as never, { loaderData, params: {}, matches: [] })
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: [AT] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

const presses = (root: HTMLElement) =>
	[...root.querySelectorAll('button')].map((button) => button.textContent);

it.each([
	['claude', 'Claude wants to connect to Better Giving'],
	['chatgpt', 'ChatGPT wants to connect to Better Giving'],
	['gemini', 'Gemini wants to connect to Better Giving'],
	[null, 'An AI assistant wants to connect to Better Giving']
] as const)('names the chat asking: %s', (client, heading) => {
	expect(screen({ client }).querySelector('h1')?.textContent).toBe(heading);
});

it('switches accounts through a sign-out that returns to this request', () => {
	const root = screen();

	expect(root.textContent).toContain('ada@riverbanktrust.org');
	const form = [...root.querySelectorAll('form')].find((f) =>
		f.textContent?.includes('Switch account')
	);
	const action = new URL(form?.getAttribute('action') ?? '', 'https://give.example');
	expect(action.pathname).toBe('/admin/sign-out');
	expect(action.searchParams.get('next')).toBe(AT);
});

it.each([
	['Deny', 'deny'],
	['Allow', 'allow']
])('answers %s as intent=%s', async (name, intent) => {
	const sent: unknown[] = [];
	const root = screen({}, (body) => sent.push(body.get('intent')));
	const button = [...root.querySelectorAll('button')].find((b) => b.textContent === name);

	await act(async () => button?.click());
	await vi.waitFor(() => expect(sent).toEqual([intent]));
});

it('names the organization the connection would reach, and draws no label without one', () => {
	const named = screen().textContent;
	expect(named).toContain('OrganizationRiverbank Trust');
	expect(screen({ org: null }).textContent).not.toContain('Organization');
});

it('tells an account that is not the deployer’s why, with only the way to another account', () => {
	const root = screen({ allowed: false });

	expect(root.textContent).toContain("This account can't connect");
	expect(presses(root)).toEqual(['Switch account']);
});

it('offers Deny then Allow, and neither where the request cannot be answered', () => {
	expect(presses(screen())).toEqual(['Switch account', 'Deny', 'Allow']);

	const blocked = screen({ blocked: true });
	expect(presses(blocked)).toEqual(['Switch account']);
	expect(blocked.querySelector('[role="alert"]')?.textContent).toContain(
		'Start again from the chat.'
	);
});
