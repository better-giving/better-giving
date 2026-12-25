import { formatMinor } from '../../donations/money';
import { FORM_CURRENCY } from '../../forms/amounts';
import { PROGRAM_MODE_LABELS } from '../../forms/program-modes';
import type { Db } from '../db/client';
import type { KeysetCursor } from '../db/keyset-cursor';
import { readGiftsThroughForms } from '../ledger/queries';
import { readFormFilter } from './list-filters';
import { type FormOnList, listForms } from './queries';

/** the forms list's batch past `after` under `search`'s filter, its gifts counted in one read. */
export async function readListedForms(
	db: Db,
	search: URLSearchParams,
	after: KeysetCursor | null = null
) {
	const { forms, next } = await listForms(db, readFormFilter(search), after);
	const gifts = new Map(
		(
			await readGiftsThroughForms(
				db,
				forms.map(({ id }) => id)
			)
		).map((row) => [row.formId, row])
	);
	return {
		rows: forms.map((form) => {
			const { raisedMinor, gifts: donations } = gifts.get(form.id) ?? { raisedMinor: 0, gifts: 0 };
			return {
				id: form.id,
				name: form.name,
				status: form.status,
				program: programOf(form),
				raised: formatMinor(raisedMinor, FORM_CURRENCY),
				goal: form.goalMinor === null ? null : formatMinor(form.goalMinor, FORM_CURRENCY),
				donations,
				createdAt: form.createdAt.toISOString()
			};
		}),
		next
	};
}

const programOf = ({ programMode, programName }: FormOnList): string | null =>
	programMode === 'choice' ? PROGRAM_MODE_LABELS.choice : programName;
