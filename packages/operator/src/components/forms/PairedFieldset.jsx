import { FieldMessage } from './FieldMessage.jsx';
import { LockedSection, useSectionLock } from './LockedSection.jsx';

/**
 * @import { ReactNode } from 'react'
 * @import { SectionLock } from './LockedSection.jsx'
 */

/**
 * `id` carries no default, for ./Field.jsx's reason: the pair's message is named from it, and a
 * message with no name is one neither box can be pointed at.
 *
 * @typedef {object} PairedFieldsetProps
 * @property {string} id
 * @property {ReactNode} [legend] absent where the pair is already named by where it sits. no
 *   legend is rendered then, because an empty one is a name a reader is read out as nothing.
 * @property {ReactNode} [hint]
 * @property {ReactNode} [error] the pair's, and it sits after both boxes.
 * @property {boolean | undefined} [side]
 * @property {SectionLock | undefined} [lock] what the pair waits on, drawn over all of it but its legend.
 * @property {ReactNode} [children]
 */

/* two boxes that are one decision. the error belongs to the pair and sits AFTER both boxes, with
   both marked — never under one of them.

   the message is named `${id}-err` the way ./Field.jsx names its own, because that is the name each
   box has to point at: a box marked refused from out here draws the border and says nothing, and
   the sentence it is refused by is the one down here. */
/** @param {PairedFieldsetProps} props */
export function PairedFieldset({ id, legend, hint, error, side = false, lock, children }) {
	const [locked, focus] = useSectionLock(lock);
	const body = (
		<>
			{hint ? (
				<p className="adm-hint" id={`${id}-hint`}>
					{hint}
				</p>
			) : null}
			<div className={`adm-pair${side ? ' adm-pair--side' : ''}`}>{children}</div>
			{/* the one live region on the pair, for ./FieldMessage.jsx's reason: a refusal is what a
			    press answered with. */}
			{error ? <FieldMessage id={`${id}-err`}>{error}</FieldMessage> : null}
		</>
	);
	return (
		<fieldset className="adm-fieldset" {...focus}>
			{legend ? <legend className="adm-fieldset__legend">{legend}</legend> : null}
			{locked === undefined ? (
				body
			) : (
				<LockedSection lock={locked} className="adm-fieldset" framed>
					{body}
				</LockedSection>
			)}
		</fieldset>
	);
}
