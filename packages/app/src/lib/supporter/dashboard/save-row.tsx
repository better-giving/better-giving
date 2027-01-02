import { Mark } from '@better-giving/operator/components/status/Mark';
import { type FocusEvent, useEffect, useId, useRef, useState } from 'react';
import { heldFor } from '$lib/admin/held-press';
import { SETTLE_MS } from '$lib/donate/sections/share';
import type { Refusal } from '../area/copy';
import { INTENT, INTENTS } from '../area/forms';

// a form's last row (form-section-css's `ds-form-section-actions`): the primary press on the start
// edge, with Reset changes beside it only while the form holds unsaved edits. a save that landed
// reads Saved in its press for `SETTLE_MS`, with Reset changes out of the row, and one that did not
// says so over the row. a form states one save, so Enter in a box presses it.

const SAVE_CHANGES = 'Save changes';

/**
 * moves focus to the primary button when a focused Reset changes leaves the row, without pulling
 * focus away from another control the supporter moved to first.
 */
export function useResetFocus(showReset: boolean) {
	const primary = useRef<HTMLButtonElement>(null);
	const reset = useRef<HTMLButtonElement>(null);
	const lastFocused = useRef<'reset' | 'primary' | null>(null);
	useEffect(() => {
		if (showReset) return;
		const lost = document.activeElement === null || document.activeElement === document.body;
		if (lost && lastFocused.current === 'reset') {
			lastFocused.current = 'primary';
			primary.current?.focus();
		}
	}, [showReset]);
	return {
		primary,
		reset,
		moveIfResetFocused() {
			if (document.activeElement === reset.current) {
				lastFocused.current = 'primary';
				primary.current?.focus();
			}
		},
		primaryFocus: {
			onFocus() {
				lastFocused.current = 'primary';
			}
		},
		resetFocus: {
			onFocus() {
				lastFocused.current = 'reset';
			},
			onBlur(event: FocusEvent<HTMLButtonElement>) {
				if (event.relatedTarget !== null) lastFocused.current = null;
			}
		}
	};
}

export function SaveRow({
	dirty,
	savedAt,
	saving,
	held = null,
	refused,
	refusedId
}: {
	/** whether any box differs from what was saved last; controls Reset changes. */
	readonly dirty: boolean;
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
	const heldId = useId();
	const [shownFor, setShownFor] = useState<number | null>(null);
	const saved = shownFor !== null && shownFor === savedAt && !saving;
	const showReset = dirty && !saved;
	const focus = useResetFocus(showReset);
	useEffect(() => {
		if (savedAt === null) return;
		// Reset changes leaves the row, and focus on it would fall to the page.
		focus.moveIfResetFocused();
		setShownFor(savedAt);
		const gone = setTimeout(() => setShownFor(null), SETTLE_MS);
		return () => clearTimeout(gone);
	}, [savedAt]);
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
				<button
					ref={focus.primary}
					type={held ? 'button' : 'submit'}
					name={held ? undefined : INTENT}
					value={held ? undefined : INTENTS.save}
					className="ds-btn ds-btn-primary adm-btn"
					aria-busy={saving || undefined}
					{...(held ? heldFor(heldId) : {})}
					aria-describedby={describedBy || undefined}
					data-done={saved}
					{...focus.primaryFocus}
				>
					<span className="adm-ownsave__face" data-measure={SAVE_CHANGES}>
						<span className="adm-ownsave__label">
							{saving ? (
								'Saving…'
							) : saved ? (
								<>
									<Mark name="check" />
									Saved
								</>
							) : (
								SAVE_CHANGES
							)}
						</span>
					</span>
				</button>
				{showReset ? (
					<button
						ref={focus.reset}
						type="reset"
						className="ds-btn ds-btn-secondary adm-btn"
						disabled={saving}
						{...focus.resetFocus}
					>
						Reset changes
					</button>
				) : null}
			</div>
			<p className="ds-sr-only" role="status">
				{saving ? 'Saving…' : saved ? 'Saved.' : null}
			</p>
		</div>
	);
}
