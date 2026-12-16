import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLocation } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import type { FilterDef } from '$lib/table-filters';
import { useTableFilters } from './table-filters';

// `useTableFilters` mounted under a router whose loader the case holds open: a second tick made
// while the first is still loading builds on the first. ./table-filters.spec.ts covers the pure
// `tableFiltering` it hands the address to.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

it('builds a tick made while the last one loads on that one, and shows it at once', async () => {
	// every loader run waits on the case's own release.
	let release = () => {};
	const held = () => new Promise<null>((done) => (release = () => done(null)));
	let toggle: (value: string) => void = () => {};
	let ticked: readonly string[] = [];
	let disabled: boolean | undefined;
	let search = '';
	function Screen() {
		const { filters } = useTableFilters([STATUS]);
		const [status] = filters;
		search = useLocation().search;
		ticked = status?.selected ?? [];
		disabled = status?.disabled;
		toggle = (value) => status?.onToggle(value, true);
		return null;
	}
	const Stub = createRoutesStub([{ path: '/admin/donations', Component: Screen, loader: held }]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	await act(async () => {
		mounted.render(createElement(Stub, { initialEntries: ['/admin/donations'] }));
	});
	await act(async () => release());

	await act(async () => toggle('failed'));
	expect(ticked).toEqual(['failed']);
	expect(disabled).toBe(true);
	await act(async () => toggle('pending'));
	expect(ticked).toEqual(['pending', 'failed']);
	await act(async () => release());

	expect(new URLSearchParams(search).get('status')).toBe('pending,failed');
	expect(disabled).toBe(false);
});
