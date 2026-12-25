import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { BRAND_COLOUR } from '@better-giving/operator/console/org-rules';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ColourPicker } from '../colour-picker';

/** what a colour nobody set is drawn in. */
export type ColourFallback = {
	readonly colour: string;
	/** what the control reads as while it shows it. */
	readonly words: string;
	/** the words on the press that goes back to it. */
	readonly back: string;
};

/**
 * the design registry's own accent, `--accent-9` in its default theme: what a page or a form is drawn in
 * where no colour is set.
 */
export const REGISTRY_COLOUR: ColourFallback = {
	colour: '#1e6dab',
	words: 'Default color',
	back: 'Use default color'
};

export type BrandColourFieldProps = {
	readonly id: string;
	readonly name: string;
	readonly label: string;
	/** the stored colour, or empty. */
	readonly defaultValue: string;
	/** what the field shows while it holds no colour of its own. */
	readonly fallback: ColourFallback;
	readonly error?: ReactNode;
};

/**
 * a brand colour, the organisation's or one form's, which may be left unset: it then shows what stands
 * in for it, and once it holds its own, one press goes back.
 *
 * what posts is a text box nobody sees rather than the picker's own hidden one, which always holds a
 * colour. a pick is written into it the way typing it would be, so the form counts it and a reset puts
 * it back. a browser going back to the page would fill the box with a colour the control does not show,
 * so it is told not to.
 */
export function BrandColourField({
	id,
	name,
	label,
	defaultValue,
	fallback,
	error
}: BrandColourFieldProps) {
	const box = useRef<HTMLInputElement>(null);
	const [own, setOwn] = useState(defaultValue);
	// a new seed — the save landed, the form was put back on it — is what the box holds again.
	const [seed, setSeed] = useState(defaultValue);
	if (seed !== defaultValue) {
		setSeed(defaultValue);
		setOwn(defaultValue);
	}
	// a reset puts the box back on its seed with no `input` event, and where only another box's seed
	// moved, this one's is unchanged and the check above does not run.
	useEffect(() => {
		const form = box.current?.form;
		const back = () => setOwn(defaultValue);
		form?.addEventListener('reset', back);
		return () => form?.removeEventListener('reset', back);
	}, [defaultValue]);

	const write = (colour: string) => {
		setOwn(colour);
		if (box.current === null) return;
		box.current.value = colour;
		box.current.dispatchEvent(new Event('input', { bubbles: true }));
	};

	const set = BRAND_COLOUR.test(own);
	const labelId = `${id}-label`;
	const errorId = `${id}-err`;

	return (
		<div className="adm-field">
			<div className="adm-colour__head">
				<label className="ds-label" id={labelId} htmlFor={id}>
					{label}
				</label>
				{/* hidden and not taken out: the open picker reads a tap once it is over, and passes over one
				    on a press that is no longer on the page. */}
				<button
					type="button"
					className="ds-text-btn ds-text-btn-primary ds-text-btn-sm"
					hidden={!set}
					onClick={() => {
						write('');
						// the press goes away with the colour it cleared.
						document.getElementById(id)?.focus();
					}}
				>
					{fallback.back}
				</button>
			</div>
			<ColourPicker
				id={id}
				labelId={labelId}
				label={label}
				colour={set ? own.toLowerCase() : fallback.colour}
				words={set ? undefined : fallback.words}
				onPick={write}
				describedBy={error ? errorId : undefined}
				refused={Boolean(error)}
			/>
			<input
				ref={box}
				type="text"
				hidden
				name={name}
				defaultValue={defaultValue}
				autoComplete="off"
			/>
			{error ? <FieldMessage id={errorId}>{error}</FieldMessage> : null}
		</div>
	);
}
