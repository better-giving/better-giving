import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import type { FormReadinessLine } from '$lib/forms/readiness';
import { FormsReadiness } from './readiness';

// what stands between a form and a donor giving through it, as each reader is told it: the bands drawn, the sentence for
// each unresolved line, and where a sentence sends the one reader who can act on it.
//
// in the dom pool because the links are react router's and need a router to render. nothing here
// asks how any of it looks — what is asserted is which band, which words and which addresses —
// which is what keeps it clear of AGENTS.md's ban on a browser spec over an /admin screen.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function block(lines: FormReadinessLine[] | null, options: { deployer: boolean }): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/forms/f1',
			Component: () =>
				createElement(FormsReadiness, {
					lines,
					deployer: options.deployer
				})
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/forms/f1'] }));
}

const ORGANISATION: FormReadinessLine = { job: 'organisation', severity: 'blocker' };
const PROCESSOR: FormReadinessLine = { job: 'processor', severity: 'blocker' };
const NOTICES: FormReadinessLine = { job: 'notices', severity: 'blocker' };
const NOTICES_SENTENCE = 'Payment notices aren’t set up, so a gift couldn’t be marked paid.';

/** each band's title and the sentences under it, in the order drawn. */
function bands(root: HTMLElement) {
	return [...root.querySelectorAll<HTMLElement>('[role="alert"], [role="status"]')].map((band) => ({
		role: band.getAttribute('role'),
		title: band.querySelector('.adm-banner__word')?.textContent,
		lines: [...band.querySelectorAll('li')].map((item) => item.textContent),
		text: band.querySelector('.adm-banner__text')?.textContent
	}));
}

/** every address a link in the block goes to. */
function links(root: HTMLElement): string[] {
	return [...root.querySelectorAll('a')].map((link) => link.getAttribute('href') ?? '');
}

it('tells the deployer what to fix and where, under one blocker band', () => {
	const root = block([ORGANISATION, PROCESSOR], { deployer: true });

	expect(bands(root)).toEqual([
		{
			role: 'alert',
			title: 'This form can’t take gifts yet',
			lines: [
				'Receipts need the organization’s EIN and registered name. Add them in Organization.',
				'No payment processor is set up. Payments shows how.'
			],
			text: undefined
		}
	]);
	expect(links(root)).toEqual(['/admin/settings/organisation', '/admin/payments']);
});

it('tells a member who to ask, and links nowhere', () => {
	const root = block([ORGANISATION, PROCESSOR], { deployer: false });

	expect(bands(root)[0]?.lines).toEqual([
		'Receipts need the organization’s EIN and registered name, which only the person who deployed this site can add. Ask them to add it in Organization.',
		'No payment processor is set up. Ask whoever set up this site to add one.'
	]);
	expect(links(root)).toEqual([]);
});

it('draws only the unresolved lines', () => {
	const root = block([{ job: 'organisation', severity: 'resolved' }, PROCESSOR], {
		deployer: true
	});

	expect(bands(root)[0]?.lines).toEqual(['No payment processor is set up. Payments shows how.']);
});

it('draws the notices sentence in the blocker band, and not the processor sentence', () => {
	const root = block([{ job: 'organisation', severity: 'resolved' }, PROCESSOR, NOTICES], {
		deployer: true
	});

	expect(bands(root)).toEqual([
		{
			role: 'alert',
			title: 'This form can’t take gifts yet',
			lines: [`${NOTICES_SENTENCE} Payments shows how.`],
			text: undefined
		}
	]);
	expect(links(root)).toEqual(['/admin/payments']);
});

it('words the notices blocker for a member, and links nowhere', () => {
	const root = block([PROCESSOR, NOTICES], { deployer: false });

	expect(bands(root)[0]?.lines).toEqual([
		`${NOTICES_SENTENCE} Ask whoever set up this site to add them.`
	]);
	expect(links(root)).toEqual([]);
});

it('keeps another blocker beside the notices sentence', () => {
	const root = block([ORGANISATION, PROCESSOR, NOTICES], { deployer: true });

	expect(bands(root).map((band) => band.title)).toEqual(['This form can’t take gifts yet']);
	expect(bands(root)[0]?.lines).toEqual([
		'Receipts need the organization’s EIN and registered name. Add them in Organization.',
		`${NOTICES_SENTENCE} Payments shows how.`
	]);
});

it('says one processor is left out, and not that the form takes no gifts, where another works', () => {
	const working: FormReadinessLine[] = [
		{ job: 'organisation', severity: 'resolved' },
		{ job: 'processor', severity: 'resolved' },
		NOTICES
	];
	const own = block(working, { deployer: true });
	expect(own.textContent).toContain('One payment processor isn’t ready');
	expect(own.textContent).toContain('so forms leave it out. Payments shows how.');
	expect(own.textContent).not.toContain('can’t take gifts');
	expect(links(own)).toEqual(['/admin/payments']);

	const member = block(working, { deployer: false });
	expect(member.textContent).toContain('Ask whoever set up this site to add them.');
	expect(links(member)).toEqual([]);
});

it('renders nothing for a deployment with nothing outstanding', () => {
	expect(block(null, { deployer: true }).textContent).toBe('');
});

it('says one processor is left out inside the blocker band, where another works', () => {
	const lines: FormReadinessLine[] = [
		ORGANISATION,
		{ job: 'processor', severity: 'resolved' },
		NOTICES
	];
	const left = 'One payment processor’s notices aren’t set up, so forms leave it out.';

	const own = bands(block(lines, { deployer: true }));
	expect(own.map((band) => band.title)).toEqual(['This form can’t take gifts yet']);
	expect(own[0]?.lines[1]).toBe(`${left} Payments shows how.`);

	const member = bands(block(lines, { deployer: false }));
	expect(member[0]?.lines[1]).toBe(`${left} Ask whoever set up this site to add them.`);
});
