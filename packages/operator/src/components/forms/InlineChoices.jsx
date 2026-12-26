/**
 * @typedef {object} InlineChoice
 * @property {string} value
 * @property {string} label
 * @property {boolean} checked
 * @property {boolean | undefined} [invalid] whether this is one of the boxes a refusal names.
 */

/**
 * @typedef {object} InlineChoicesProps
 * @property {'checkbox' | 'radio'} type
 * @property {string} labelledBy the id of the heading or label that names the group.
 * @property {string | undefined} [name] the name the taken ones submit under.
 * @property {string | undefined} [errorId] the id of a refusal of this group, which describes the
 *   invalid boxes, or every box where it names none.
 * @property {readonly InlineChoice[]} items
 * @property {(value: string, checked: boolean) => void} onCheck
 */

/* a few short choices on one line, each box beside its word, drawn with checkbox-css and radio-css.
   ./CheckboxGroup.jsx is the list down the page, for choices with a second line or a long name. */
/** @param {InlineChoicesProps} props */
export function InlineChoices({ type, labelledBy, name, errorId, items, onCheck }) {
	const named = items.some((item) => item.invalid);

	return (
		<fieldset className="adm-inlinechoices" aria-labelledby={labelledBy}>
			{items.map(({ value, label, checked, invalid }) => (
				<label
					key={value}
					className={`adm-inlinechoices__item${type === 'radio' ? ' ds-radio' : ''}`}
				>
					<input
						type={type}
						className={type === 'checkbox' ? 'ds-checkbox' : undefined}
						name={name}
						value={value}
						autoComplete="off"
						checked={checked}
						onChange={(event) => onCheck(value, event.currentTarget.checked)}
						aria-describedby={invalid || !named ? errorId : undefined}
						aria-invalid={invalid ? 'true' : undefined}
					/>
					{label}
				</label>
			))}
		</fieldset>
	);
}
