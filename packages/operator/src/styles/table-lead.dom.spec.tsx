import { expect, it } from 'vitest';
import { DataTable, type Filtering } from '../components/data/DataTable.jsx';
import { render } from '../components/render.testing';
import { rulesIn, sheet } from './sheet-rule.testing';

// from 48rem ds.css hides each toolbar trigger over a table, and ./adm.css takes away the line they
// stood on where it holds nothing else, so no gap is left over the plane. the rule is found in the
// sheet and matched against tables the component drew, as ./cards-in-a-column.dom.spec.tsx does.

const hides = rulesIn(sheet('adm.css'))
	.filter(({ stated }) => stated.get('display') === 'none')
	.map(({ selector }) => selector)
	.filter((selector) => selector.includes('.adm-tablelead'));

const FILTERS: Filtering = {
	filters: [
		{
			param: 'status',
			column: 'status',
			label: 'Status',
			allLabel: 'All statuses',
			options: [{ value: 'a', label: 'A' }],
			selected: [],
			active: false,
			name: 'Status filter: All statuses',
			all: true,
			onToggle: () => {},
			onAll: () => {},
			onRemove: () => {}
		}
	],
	chips: [],
	onClear: () => {}
};

const CHIP = { group: 'status', value: 'a', label: 'A', prefix: 'Status:', name: 'A' };

it('states one rule taking the line away', () => {
	expect(hides).toHaveLength(1);
});

// on a phone the triggers are the only filters: the heads there hold no funnels.
it('takes the line away from 48rem only', () => {
	expect(sheet('adm.css')).toMatch(
		/@media \(min-width: 48rem\) \{\s*\.adm-tablefilters,\s*\.adm-tablelead[^{]*\{\s*display: none;/
	);
});

it.each([
	['the triggers alone', {}, true],
	['a drawn caption', { captionHidden: false }, false],
	['a press', { press: <button type="button">Add</button> }, false],
	['a chip', { filtering: { ...FILTERS, chips: [CHIP] } }, false]
])('takes the line over a table away where it holds %s', (_, over, gone) => {
	const root = render(DataTable, {
		caption: '1 gift.',
		captionHidden: true,
		columns: [
			{ key: 'donor', label: 'Donor' },
			{ key: 'status', label: 'Status' }
		],
		rows: [{ id: 'gift-ada', cells: { donor: 'Ada Lovelace', status: 'Completed' } }],
		filtering: FILTERS,
		...over
	});

	expect(root.querySelector('.adm-tablelead')?.matches(hides[0] ?? '')).toBe(gone);
});
