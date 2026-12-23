import { ColumnFilter } from '@better-giving/operator/components/data/ColumnFilter';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLocation, useNavigate } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { FilterDef } from '$lib/table-filters';
import { useTableFilters } from './table-filters';

// `useTableFilters` mounted under a router whose loader the case holds open: what a press shows, and
// what the next one builds on, before the rows have answered. ./table-filters.spec.ts covers the
// pure `tableFiltering` it hands the address to.

const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
// react refuses to flush work inside `act` without this, and says so rather than hanging.
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

const STATUS: FilterDef<'pending' | 'paid' | 'failed'> = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: [
		{ value: 'pending', label: 'Pending' },
		{ value: 'paid', label: 'Paid' },
		{ value: 'failed', label: 'Failed' }
	],
	defaultSel: []
};

const METHOD: FilterDef<'card' | 'cash' | 'check'> = {
	param: 'method',
	column: 'paidWith',
	label: 'Paid with',
	allLabel: 'All payment methods',
	options: [
		{ value: 'card', label: 'Card' },
		{ value: 'cash', label: 'Cash' },
		{ value: 'check', label: 'Check' }
	],
	defaultSel: []
};

/**
 * the list screen, reached from the dashboard, its first rows in and every later loader run held
 * until `answer`, or answered on the spot when `atOnce`.
 */
async function open({ atOnce = false } = {}) {
	let answer = () => {};
	const load = () => (atOnce ? null : new Promise<null>((done) => (answer = () => done(null))));
	function Screen() {
		const { filters } = useTableFilters([STATUS, METHOD]);
		const navigate = useNavigate();
		return (
			<>
				<output>{useLocation().search}</output>
				<button type="button" id="paid-link" onClick={() => navigate('?status=paid')} />
				<button type="button" id="back" onClick={() => navigate(-1)} />
				{filters.flatMap((f) =>
					f.options.map(({ value }) => (
						<button
							key={value}
							type="button"
							id={value}
							aria-pressed={f.selected.includes(value)}
							onClick={() => f.onToggle(value, !f.selected.includes(value))}
						/>
					))
				)}
				{filters.map((f) => (
					<ColumnFilter key={f.param} filter={f} placement="head" />
				))}
			</>
		);
	}
	const Stub = createRoutesStub([
		{ path: '/admin', Component: () => <h1>Dashboard</h1> },
		{ path: '/admin/donations', Component: Screen, loader: load }
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	await act(async () => {
		mounted.render(createElement(Stub, { initialEntries: ['/admin', '/admin/donations'] }));
	});
	await act(async () => answer());
	const button = (id: string) => root.querySelector(`#${id}`) as HTMLButtonElement;
	return {
		press: (id: string) => button(id).click(),
		ticked: () => [...root.querySelectorAll('[aria-pressed="true"]')].map((b) => b.id),
		trigger: (param: string) =>
			root.querySelector(`[data-filter-trigger="${param}"]`) as HTMLButtonElement,
		heading: () => root.querySelector('h1')?.textContent,
		/** the box's state at each change of it from here on. */
		watch: (id: string) => {
			const seen: (string | null)[] = [];
			const box = button(id);
			const watcher = new MutationObserver((changes) => {
				for (const _ of changes) seen.push(box.getAttribute('aria-pressed'));
			});
			watcher.observe(box, { attributeFilter: ['aria-pressed'] });
			onTestFinished(() => watcher.disconnect());
			return seen;
		},
		address: () => root.querySelector('output')?.textContent,
		answer: () => act(async () => answer())
	};
}

it('shows a tick, and builds the next on it, before the router has drawn the first', async () => {
	const screen = await open();
	// outside `act`, which would draw the router's transition before the next line runs. a press is
	// drawn in the microtask after it, and a transition no sooner than the next task.
	actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
	onTestFinished(() => {
		actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
	});
	const drawn: string[][] = [];
	for (const id of ['failed', 'card', 'pending']) {
		screen.press(id);
		await Promise.resolve();
		drawn.push(screen.ticked());
	}
	expect(drawn).toEqual([['failed'], ['failed', 'card'], ['pending', 'failed', 'card']]);
	actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

	await screen.answer();
	expect(screen.address()).toBe('?status=pending%2Cfailed&method=card');
	expect(screen.ticked()).toEqual(['pending', 'failed', 'card']);
});

it('opens a filter’s list while rows load', async () => {
	const screen = await open();
	await act(async () => screen.press('failed'));
	expect(screen.address()).toBe('');

	const method = screen.trigger('method');
	act(() => method.focus());
	await act(async () => {
		method.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
	});
	expect(method.getAttribute('aria-expanded')).toBe('true');
});

it('goes back to the address when another navigation takes over from a tick', async () => {
	const screen = await open();
	await act(async () => screen.press('failed'));
	await act(async () => screen.press('paid-link'));
	expect(screen.ticked()).toEqual(['paid']);
	await screen.answer();
	expect(screen.address()).toBe('?status=paid');
	expect(screen.ticked()).toEqual(['paid']);
});

it('keeps a tick drawn as its rows arrive', async () => {
	const screen = await open({ atOnce: true });
	const drawn = screen.watch('failed');
	actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
	onTestFinished(() => {
		actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
	});
	screen.press('failed');
	await vi.waitFor(() => expect(screen.address()).toBe('?status=failed'));
	expect(drawn).toEqual(['true']);
});

it('leaves the list on one Back, however many ticks were made', async () => {
	const screen = await open();
	for (const id of ['failed', 'card']) {
		await act(async () => screen.press(id));
		await screen.answer();
	}
	await act(async () => screen.press('back'));
	expect(screen.heading()).toBe('Dashboard');
});
