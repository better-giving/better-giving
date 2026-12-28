import { useEffect, useRef, useState } from 'react';
import { Mark } from '../status/Mark.jsx';

/**
 * @import { FocusEvent, ReactNode, Ref } from 'react'
 */

/**
 * what a section waits on, and the way to it.
 *
 * @typedef {object} SectionLock
 * @property {ReactNode} need the sentence that says what it waits on.
 * @property {readonly { readonly key: string, readonly mark: ReactNode, readonly label: string }[]} [options]
 *   what the need is a choice of, each mark hidden from a screen reader.
 * @property {ReactNode} answer the press that leads there, with `LOCK_ACTION_CLASS`, or a `LockNote`
 *   for a reader who has none.
 */

/**
 * @typedef {object} LockedSectionProps
 * @property {SectionLock} lock
 * @property {string} [className] the classes the section's body wears unlocked.
 * @property {boolean} [framed] whether the pane draws its own edge, where no card does.
 * @property {SectionFocus} [focus] from `useSectionLock`, where no element around the section takes it.
 * @property {ReactNode} children the section's body, seen through the pane and out of reach.
 */

/**
 * the props for the element that holds the section's fields: how the hook finds the first field, and
 * hears the focus come and go.
 *
 * @typedef {object} SectionFocus
 * @property {Ref<any>} ref
 * @property {() => void} onFocus
 * @property {(event: FocusEvent<HTMLElement>) => void} onBlur
 */

/** the class the press on a locked section wears. */
export const LOCK_ACTION_CLASS = 'ds-locked-action';

/**
 * the lock to draw, so that a section locking or unlocking never drops the reader's focus. one that
 * would lock while the focus is in its fields stays open until what it waits on changes again, since
 * the reader is still typing there. one that unlocks under the focus on its press hands it to the
 * first field.
 *
 * @param {SectionLock | undefined} lock
 * @returns {[SectionLock | undefined, SectionFocus]}
 */
export function useSectionLock(lock) {
	const section = useRef(/** @type {HTMLElement | null} */ (null));
	const [focused, setFocused] = useState(false);
	const waits = lock !== undefined;
	const [waited, setWaited] = useState(waits);
	const [kept, setKept] = useState(false);
	if (waits !== waited) {
		setWaited(waits);
		setKept(waits && focused);
	}
	const drawn = kept ? undefined : lock;
	const open = drawn === undefined;
	const wasOpen = useRef(open);
	// react hears no blur from a press it takes away itself, so `focused` outlives it. it hears a
	// calendar drawn outside the section as inside it, so only a section that just opened moves the focus.
	useEffect(() => {
		const opened = open && !wasOpen.current;
		wasOpen.current = open;
		if (!opened || !focused || section.current?.contains(document.activeElement)) return;
		/** @type {HTMLElement | null | undefined} */
		const field = section.current?.querySelector('input:not([type="hidden"]), textarea, select');
		field?.focus();
	}, [open, focused]);
	return [
		drawn,
		{
			ref: section,
			onFocus: () => setFocused(true),
			onBlur: (event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
			}
		}
	];
}

/* a section that can't be used yet, drawn with locked-section-css
   (packages/operator/src/registry/styles/locked-section-css.usage.md). the section's heading stands
   outside it, so a reader still meets what is locked. */
/** @param {LockedSectionProps} props */
export function LockedSection({ lock, className = '', framed = false, focus, children }) {
	return (
		<div className="ds-locked" {...focus}>
			<div className={`${className} ds-locked-body`} inert>
				{children}
			</div>
			<div className={framed ? 'ds-locked-pane ds-locked-pane-framed' : 'ds-locked-pane'}>
				<Mark name="lock" className="ds-locked-icon" />
				<p className="ds-locked-need">{lock.need}</p>
				{lock.options === undefined ? null : (
					// biome-ignore lint/a11y/noRedundantRoles: safari drops the role of a list drawn with no markers.
					<ul className="ds-locked-list" role="list">
						{lock.options.map(({ key, mark, label }) => (
							<li key={key} className="ds-locked-item">
								{mark}
								{label}
							</li>
						))}
					</ul>
				)}
				{lock.answer}
			</div>
		</div>
	);
}

/** @param {{ readonly children: ReactNode }} props */
export function LockNote({ children }) {
	return <p className="ds-locked-note">{children}</p>;
}
