import {
	type SortableCheck,
	SortableChecks
} from '@better-giving/operator/components/forms/SortableChecks';
import { ToastProvider } from '@better-giving/operator/components/status/Toasts';
import { useState } from 'react';

/*
 * rows ticked in columns and put in order, live: a grip drags, and the arrow keys move the row it is
 * on. a row with no box ticked is off, its grip too, and a cell with no box is a choice that row does
 * not have. the first row's Yearly can't change, and a press on it says why. the second list has one
 * column. on a narrow screen both lists are cards.
 */
const COLUMNS = [
	{ value: 'one_time', label: 'One-time' },
	{ value: 'monthly', label: 'Monthly' },
	{ value: 'yearly', label: 'Yearly' }
];

const ROWS: readonly SortableCheck[] = [
	{
		value: 'card',
		label: 'Card',
		ticks: {
			one_time: { checked: true },
			monthly: { checked: true },
			yearly: { checked: true, held: 'This is all the Spring gala form takes.' }
		}
	},
	{
		value: 'daf',
		label: 'Donor-advised fund',
		ticks: { one_time: { checked: true } }
	},
	{
		value: 'paypal',
		label: 'PayPal',
		ticks: {
			one_time: { checked: false },
			monthly: { checked: false },
			yearly: { checked: false }
		}
	}
];

function Live({ id, columns }: { id: string; columns: typeof COLUMNS }) {
	const [rows, setRows] = useState(ROWS);
	return (
		<SortableChecks
			id={id}
			labelledBy={`${id}-name`}
			columns={columns}
			rows={rows}
			onCheck={(value, column, checked) =>
				setRows((now) =>
					now.map((row) =>
						row.value === value ? { ...row, ticks: { ...row.ticks, [column]: { checked } } } : row
					)
				)
			}
			onMove={(from, to) =>
				setRows((now) => {
					const next = [...now];
					next.splice(to, 0, ...next.splice(from, 1));
					return next;
				})
			}
		/>
	);
}

export default function FormsSortableChecksPreview() {
	return (
		<ToastProvider>
			<div className="adm-stack">
				<div className="adm-named">
					<h3 id="forms-sortable-name">Ways to give</h3>
					<Live id="forms-sortable" columns={COLUMNS} />
				</div>
				<div className="adm-named">
					<h3 id="forms-sortable-once-name">One column</h3>
					<Live id="forms-sortable-once" columns={COLUMNS.slice(0, 1)} />
				</div>
			</div>
		</ToastProvider>
	);
}
