import { useState } from 'react';
import { FieldMessage } from './FieldMessage.jsx';

/**
 * @import { ReactNode } from 'react'
 */

/**
 * @typedef {object} GroupRefusalProps
 * @property {string} id
 * @property {ReactNode} [error]
 * @property {string | number | undefined} [revision] whatever changes once per answered submission
 *   (./CheckboxGroups.jsx).
 */

/* the refusal of a question its boxes answer together, drawn under the question's name and over the
   choices (`ds-check-group` in ../../registry/styles/checkbox-css.usage.md).

   ticking a box clears the words, and the line they stood on stays, empty to the eye and to a
   reader, until the form is sent again: without it every box would jump up under the pointer. the
   cleared words are what holds it, so a sentence that wrapped keeps both its lines. */
/** @param {GroupRefusalProps} props */
export function GroupRefusal({ id, error, revision }) {
	const [last, setLast] = useState({ error, revision });
	if (last.revision !== revision || (error && last.error !== error)) setLast({ error, revision });

	if (error)
		return (
			<FieldMessage key={revision} id={id}>
				{error}
			</FieldMessage>
		);
	return last.error ? (
		<p key="held" className="ds-field-err adm-field__error adm-field__error--held">
			{last.error}
		</p>
	) : null;
}
