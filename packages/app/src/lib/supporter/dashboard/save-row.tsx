import { Mark } from '@better-giving/operator/components/status/Mark';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SETTLE_MS } from '$lib/donate/sections/share';
import type { Refusal } from '../area/copy';
import { INTENT, INTENTS } from '../area/forms';

// a form's last row (form-section-css's `ds-form-section-actions`): Reset changes, which puts every
// box back to what was saved last, then the presses that send it, the main one last. a save that
// landed reads Saved in its press for `SETTLE_MS`, with Reset changes out of the row, and one that
// did not says so over the row. a form states one save, so Enter in a box presses it: it is the first
// submit in the row.

export function SaveRow({
	savedAt,
	saving,
	refused,
	refusedId,
	label = 'Save changes',
	main = true,
	note,
	children
}: {
	/** when the last save landed, in ms since the epoch, or null. each new value reads as Saved. */
	readonly savedAt: number | null;
	/** the save is out, or waits for a photo on its way. */
	readonly saving: boolean;
	/** why the last press did not land; undefined for none. */
	readonly refused: Refusal | undefined;
	/** the id the refusal is said under, for a press it describes. */
	readonly refusedId: string;
	readonly label?: string | undefined;
	/** whether saving is the row's main press; false beside one that is. */
	readonly main?: boolean | undefined;
	/** a line over the presses, on what they do. */
	readonly note?: ReactNode;
	/** the presses after the save. */
	readonly children?: ReactNode;
}) {
	const reset = useRef<HTMLButtonElement>(null);
	const save = useRef<HTMLButtonElement>(null);
	const [shownFor, setShownFor] = useState<number | null>(null);
	useEffect(() => {
		if (savedAt === null) return;
		// Reset changes leaves the row, and focus on it would fall to the page.
		if (document.activeElement === reset.current) save.current?.focus();
		setShownFor(savedAt);
		const gone = setTimeout(() => setShownFor(null), SETTLE_MS);
		return () => clearTimeout(gone);
	}, [savedAt]);
	const saved = shownFor !== null && shownFor === savedAt && !saving;
	return (
		<div className="adm-ownsave">
			{note === undefined ? null : <p className="adm-ownsave__note">{note}</p>}
			{refused === undefined ? null : (
				<div className="adm-ownsave__refused" id={refusedId} role="alert">
					<p className="ds-block-note ds-block-note-error">{refused.wrong}</p>
					{refused.fix === undefined ? null : <p className="ds-field-help">{refused.fix}</p>}
				</div>
			)}
			<div
				className={
					children ? 'ds-form-section-actions adm-ownsave__three' : 'ds-form-section-actions'
				}
			>
				{saved ? null : (
					<button ref={reset} type="reset" className="ds-btn ds-btn-secondary adm-btn">
						Reset changes
					</button>
				)}
				<button
					ref={save}
					type="submit"
					name={INTENT}
					value={INTENTS.save}
					className={`ds-btn ${main ? 'ds-btn-primary' : 'ds-btn-secondary'} adm-btn`}
					aria-busy={saving || undefined}
					aria-describedby={refused === undefined ? undefined : refusedId}
					data-done={saved}
				>
					{saved ? (
						<>
							<Mark name="check" />
							Saved
						</>
					) : (
						label
					)}
				</button>
				{children}
			</div>
			<p className="ds-sr-only" role="status">
				{saved ? 'Saved.' : null}
			</p>
		</div>
	);
}
