import { act, createElement, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import StartRoute from './fundraise._index';

// the spam check the start route draws into the start form: the donation form's own widget, started
// on the config the loader hands over, its answer posted in the `challenge` box, and a fresh one
// asked for after every answer the action gives, since a payload clears one post. the
// widget itself is packages/form's, stubbed here to the three calls the route makes of it.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const widget = vi.hoisted(() => ({
	configs: [] as unknown[],
	resets: 0,
	stops: 0,
	hand: null as null | ((token: string) => void),
	unavailable: null as null | (() => void)
}));

vi.mock('@better-giving/form/embed/challenge', () => ({
	createChallenge: (
		config: unknown,
		_mount: unknown,
		onToken: (token: string) => void,
		onUnavailable: () => void
	) => {
		widget.configs.push(config);
		widget.hand = onToken;
		widget.unavailable = onUnavailable;
		return {
			reset: () => {
				widget.resets += 1;
			},
			stop: () => {
				widget.stops += 1;
			}
		};
	}
}));

beforeEach(() => {
	widget.configs.length = 0;
	widget.resets = 0;
	widget.stops = 0;
	widget.hand = null;
	widget.unavailable = null;
});

const ORG = {
	name: 'Harbor Light',
	logo: null,
	brandColour: null,
	footer: {
		legalName: 'Harbor Light',
		ein: null,
		addressLines: [],
		website: null,
		email: null,
		socialLinks: []
	}
};
const CHALLENGE = { altchaChallengeUrl: '/api/v1/forms/frm_donationpage/challenge' };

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

function mountScreen(
	actionData: unknown,
	challenge: typeof CHALLENGE | null = CHALLENGE,
	off = false
) {
	let update:
		| ((
				fn: (prev: { actionData: unknown; challenge: typeof CHALLENGE | null; off: boolean }) => {
					actionData: unknown;
					challenge: typeof CHALLENGE | null;
					off: boolean;
				}
		  ) => void)
		| null = null;
	const Stub = createRoutesStub([
		{
			path: '/fundraise',
			Component: function Harness() {
				const [state, setState] = useState({ actionData, challenge, off });
				update = setState;
				return createElement(StartRoute as never, {
					loaderData: {
						org: ORG,
						open: state.challenge !== null,
						off: state.off,
						challenge: state.challenge
					},
					actionData: state.actionData,
					params: {},
					matches: []
				});
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: ['/fundraise'] }));
	return {
		root,
		rerender: (next: {
			actionData?: unknown;
			challenge?: typeof CHALLENGE | null;
			off?: boolean;
		}) => {
			act(() => {
				update?.((prev) => ({ ...prev, ...next }));
			});
		}
	};
}

function screen(actionData: unknown, challenge: typeof CHALLENGE | null = CHALLENGE, off = false) {
	return mountScreen(actionData, challenge, off).root;
}

const box = (root: HTMLElement) =>
	root.querySelector<HTMLInputElement>('input[type="hidden"][name="challenge"]');

it('starts the widget on the loader’s config and posts its answer in the challenge box', () => {
	widget.configs.length = 0;
	const root = screen(undefined);
	expect(widget.configs).toEqual([CHALLENGE]);
	expect(box(root)?.value).toBe('');
	act(() => widget.hand?.('solved-payload'));
	expect(box(root)?.value).toBe('solved-payload');
});

it('keeps the active widget when re-rendered with a fresh config for the same challenge address', () => {
	const { root, rerender } = mountScreen(undefined);
	expect(widget.configs).toEqual([CHALLENGE]);
	expect(widget.stops).toBe(0);
	act(() => widget.hand?.('solved-payload'));
	expect(box(root)?.value).toBe('solved-payload');

	// loader revalidation hands over a fresh config object for the same URL
	rerender({ challenge: { altchaChallengeUrl: CHALLENGE.altchaChallengeUrl } });
	expect(widget.configs).toEqual([CHALLENGE]);
	expect(widget.stops).toBe(0);
	expect(box(root)?.value).toBe('solved-payload');

	// a failed submit resets the active widget without stopping or restarting it
	rerender({
		actionData: { refused: 'challenge_failed', form: { id: 'supporter-start', result: {} } },
		challenge: { altchaChallengeUrl: CHALLENGE.altchaChallengeUrl }
	});
	expect(widget.resets).toBe(1);
	expect(widget.stops).toBe(0);
	expect(widget.configs).toEqual([CHALLENGE]);
	expect(box(root)?.value).toBe('');

	// changing the challenge address stops the previous widget and starts a new one
	const next = { altchaChallengeUrl: '/api/v1/forms/frm_other/challenge' };
	rerender({ challenge: next });
	expect(widget.stops).toBe(1);
	expect(widget.configs).toEqual([CHALLENGE, next]);
});

it('clears an existing token when the challenge reports unavailable', () => {
	const root = screen(undefined);
	act(() => widget.hand?.('solved-payload'));
	expect(box(root)?.value).toBe('solved-payload');

	act(() => widget.unavailable?.());
	expect(box(root)?.value).toBe('');
});

it('names ALTCHA as the check’s provider in the slot', () => {
	const root = screen(undefined, CHALLENGE);
	const line = root.querySelector('.ds-spam-slot > .ds-spam-check-by');
	expect(line?.textContent).toBe('Protected by ALTCHA');
	expect(line?.querySelector('a')?.getAttribute('href')).toBe('https://altcha.org/');
});

it('asks the widget for a fresh answer once the action has answered', () => {
	widget.resets = 0;
	const root = screen({ refused: 'challenge_failed', form: { id: 'supporter-start', result: {} } });
	expect(widget.resets).toBe(1);
	expect(box(root)?.value).toBe('');
});

it('draws no widget where no campaign can start', () => {
	widget.configs.length = 0;
	const root = screen(undefined, null);
	expect(widget.configs).toEqual([]);
	expect(box(root)).toBeNull();
});

it('says campaigns are off where the loader does', () => {
	expect(screen(undefined, null, true).querySelector('h1')?.textContent).toBe(
		'Harbor Light isn’t accepting new supporter campaigns'
	);
});
