import {
	type SortableCheck,
	SortableChecks
} from '@better-giving/operator/components/forms/SortableChecks';
import { useState } from 'react';

/*
 * a list ticked and put in order, live: a grip drags, and the arrow keys move the row it is on. the
 * first row carries a note, which is beside its name and no part of it. an unticked row's grip is
 * off. the second list is refused, with the edge on one box and the sentence under it.
 */
const METHODS: readonly SortableCheck[] = [
	{ value: 'card', label: 'Card', note: 'with Apple Pay and Google Pay', checked: true },
	{ value: 'ach', label: 'Bank account', checked: true },
	{ value: 'paypal', label: 'PayPal', checked: true },
	{ value: 'venmo', label: 'Venmo', checked: false }
];

function Live({ id, rows: seed }: { id: string; rows: readonly SortableCheck[] }) {
	const [rows, setRows] = useState(seed);
	return (
		<SortableChecks
			id={id}
			labelledBy={`${id}-name`}
			errorId={seed.some((row) => row.invalid) ? `${id}-err` : undefined}
			rows={rows}
			onCheck={(value, checked) =>
				setRows((now) => now.map((row) => (row.value === value ? { ...row, checked } : row)))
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
		<div className="adm-stack">
			<div className="adm-named">
				<h3 id="forms-sortable-name">Payment methods</h3>
				<Live id="forms-sortable" rows={METHODS} />
			</div>
			<div className="adm-named">
				<h3 id="forms-sortable-refused-name">Refused</h3>
				<Live
					id="forms-sortable-refused"
					rows={METHODS.map((row) => ({ ...row, invalid: row.value === 'venmo' }))}
				/>
				<div className="adm-refusal" id="forms-sortable-refused-err">
					<p className="adm-refusal__what">This leaves no way to give on Spring gala</p>
				</div>
			</div>
		</div>
	);
}
