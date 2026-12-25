import { Field, type FieldProps } from '@better-giving/operator/components/forms/Field';
import { BRAND_COLOUR } from '@better-giving/operator/console/org-rules';
import { type ChangeEvent, useEffect, useState } from 'react';

export type BrandColourFieldProps = Pick<
	FieldProps,
	| 'name'
	| 'label'
	| 'optional'
	| 'hint'
	| 'placeholder'
	| 'error'
	| 'aria-describedby'
	| 'aria-invalid'
> & {
	/** the well's accessible name, such as "Pick the brand color". */
	readonly wellLabel: string;
	/** the box's id, which the well writes a picked colour into. */
	readonly id: string;
	/** what the box is drawn with: the stored colour, or empty. */
	readonly defaultValue: string;
};

/** what the well holds while the box has no colour: a shade off black, so black is free to pick. */
const NONE = '#000001';

/**
 * a brand colour's box, the organisation's or one form's, with its well beside it, each following the
 * other: a hex typed in the box shows in the well, and a colour picked in the well is written into the
 * box the way typing it would be, so the form counts it and validates it as typed. the box is what
 * posts; the well has no name and belongs to no form (`form=""`), because conform puts the keyboard on
 * the first nameless control of a form whose save was refused as a whole.
 *
 * a colour input always holds a colour, and picking the one it already holds sends no event, so an
 * empty well holds `NONE`. chrome's picker sends that back when a pick is backed out of with Escape,
 * and the box is emptied again. an empty well draws no fill
 * (`.adm-swatch--well[data-empty]` in packages/operator/src/styles/adm.css) and is described as
 * empty in words the screen does not draw.
 */
export function BrandColourField({ defaultValue, wellLabel, ...box }: BrandColourFieldProps) {
	const [typed, setTyped] = useState(defaultValue);
	// a new seed — the save landed, the form was put back on it — is what the box holds again.
	const [seed, setSeed] = useState(defaultValue);
	if (seed !== defaultValue) {
		setSeed(defaultValue);
		setTyped(defaultValue);
	}
	// a reset puts the box back on its seed with no `input` event, and where only another box's seed
	// moved, this one's is unchanged and the check above does not run.
	useEffect(() => {
		const field = document.getElementById(box.id);
		const form = field instanceof HTMLInputElement ? field.form : null;
		const back = () => setTyped(defaultValue);
		form?.addEventListener('reset', back);
		return () => form?.removeEventListener('reset', back);
	}, [box.id, defaultValue]);
	// the rule reads the box trimmed, so the well does
	const colour = typed.trim();
	const hex = BRAND_COLOUR.test(colour);
	const emptyId = `${box.id}-colour-empty`;

	const picked = (event: ChangeEvent<HTMLInputElement>) => {
		const field = event.currentTarget.ownerDocument.getElementById(box.id);
		if (!(field instanceof HTMLInputElement)) return;
		const sent = event.currentTarget.value;
		field.value = sent === NONE ? '' : sent;
		field.dispatchEvent(new Event('input', { bubbles: true }));
	};

	return (
		<Field
			{...box}
			defaultValue={defaultValue}
			spellCheck={false}
			onInput={(event) => setTyped(event.currentTarget.value)}
			beside={
				<>
					{/* the label carries the well's target (`.adm-wellwrap` in
					    packages/operator/src/styles/adm.css); the well's name is its own `aria-label`. */}
					<label className="adm-wellwrap">
						<input
							type="color"
							form=""
							className="adm-swatch adm-swatch--well"
							aria-label={wellLabel}
							aria-describedby={hex ? undefined : emptyId}
							value={hex ? colour.toLowerCase() : NONE}
							data-empty={hex ? undefined : true}
							onChange={picked}
						/>
					</label>
					{hex ? null : (
						<span id={emptyId} className="adm-vh">
							No color set
						</span>
					)}
				</>
			}
		/>
	);
}
