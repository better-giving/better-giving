import { Mark } from '@better-giving/operator/components/status/Mark';
import { useEffect, useId, useRef, useState } from 'react';
import { heldFor } from '$lib/admin/held-press';
import { SETTLE_MS } from '$lib/donate/sections/share';
import type { Refusal } from '../area/copy';
import { INTENT, INTENTS } from '../area/forms';

// a form's last row (form-section-css's `ds-form-section-actions`): Reset changes, which puts every
// box back to what was saved last, then the press that sends it. a save that
// landed reads Saved in its press for `SETTLE_MS`, with Reset changes out of the row, and one that
// did not says so over the row. a form states one save, so Enter in a box presses it.

export function SaveRow({
	savedAt,
	saving,
	held = null,
	refused,
	refusedId
}: {
	/** when the last save landed, in ms since the epoch, or null. each new value reads as Saved. */
	readonly savedAt: number | null;
	/** the save is out, or waits for a photo on its way. */
	readonly saving: boolean;
	/** why saving is held right now, or null. */
	readonly held?: string | null;
	/** why the last press did not land; undefined for none. */
	readonly refused: Refusal | undefined;
	/** the id the refusal is said under, for a press it describes. */
	readonly refusedId: string;
}) {
	const reset = useRef<HTMLButtonElement>(null);
	const save = useRef<HTMLButtonElement>(null);
	const heldId = useId();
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
	const describedBy = [held ? heldId : null, refused === undefined ? null : refusedId]
		.filter(Boolean)
		.join(' ');
	return (
		<div className="adm-ownsave">
			{held && (
				<div className="adm-ownsave__note" id={heldId}>
					<p>{held}</p>
				</div>
			)}
			<div className="adm-ownsave__refused" id={refusedId} role="alert">
				{refused === undefined ? null : (
					<>
						<p className="ds-block-note ds-block-note-error">{refused.wrong}</p>
						{refused.fix === undefined ? null : <p className="ds-field-help">{refused.fix}</p>}
					</>
				)}
			</div>
			<div className="ds-form-section-actions">
				{saved ? null : (
					<button
						ref={reset}
						type="reset"
						className="ds-btn ds-btn-secondary adm-btn"
						disabled={saving}
					>
						Reset changes
					</button>
				)}
				<button
					ref={save}
					type={held ? 'button' : 'submit'}
					name={held ? undefined : INTENT}
					value={held ? undefined : INTENTS.save}
					className="ds-btn ds-btn-primary adm-btn"
					aria-busy={saving || undefined}
					{...(held ? heldFor(heldId) : {})}
					aria-describedby={describedBy || undefined}
					data-done={saved}
				>
					{saving ? (
						'Saving…'
					) : saved ? (
						<>
							<Mark name="check" />
							Saved
						</>
					) : (
						'Save changes'
					)}
				</button>
			</div>
			<p className="ds-sr-only" role="status">
				{saving ? 'Saving…' : saved ? 'Saved.' : null}
			</p>
		</div>
	);
}
