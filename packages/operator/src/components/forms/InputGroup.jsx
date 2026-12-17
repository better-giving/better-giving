/**
 * @import { FieldsetHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
 */

/**
 * @typedef {'address' | 'pair'} InputGroupVariant
 */

/**
 * @typedef {'text' | 'email' | 'password' | 'search' | 'tel' | 'url' | 'number'} FloatingFieldType
 */

/**
 * @typedef {object} InputGroupOwnProps
 * @property {ReactNode} [legend] absent where the group is already named by where it sits (then
 *   name the fieldset with `aria-label` or `aria-labelledby`). no legend is rendered when omitted,
 *   because an empty one is a name a reader is read out as nothing.
 * @property {InputGroupVariant | undefined} [variant] `address` breaks into two columns at 36rem;
 *   `pair` holds two columns down to 20rem.
 * @property {ReactNode} [children]
 */

/**
 * @typedef {InputGroupOwnProps
 *   & Omit<FieldsetHTMLAttributes<HTMLFieldSetElement>, keyof InputGroupOwnProps>} InputGroupProps
 */

/* a named group of separate 56px inset-floating-label boxes in an 8px grid
   (../../registry/styles/input-group-css.css). the fieldset keeps `display: block` and
   `container-type: inline-size` so the legend's margin holds and the grid responds to the group's
   own width rather than the viewport. */
/** @param {InputGroupProps} props */
export function InputGroup({ legend, variant = 'address', className, children, ...rest }) {
	const fieldsetClass = ['ds-input-group-fieldset', className].filter(Boolean).join(' ');
	return (
		<fieldset {...rest} className={fieldsetClass}>
			{legend ? <legend className="ds-input-group-legend">{legend}</legend> : null}
			<div className={variant === 'pair' ? 'ds-input-group ds-input-group-pair' : 'ds-input-group'}>
				{children}
			</div>
		</fieldset>
	);
}

/**
 * `id` carries no default, for ./Field.jsx's reason: the label and the per-box refusal are named
 * from it, so a field without one hands the browser a description nothing points at.
 *
 * @typedef {object} FloatingFieldOwnProps
 * @property {string} id
 * @property {ReactNode} label
 * @property {boolean | undefined} [optional]
 * @property {1 | 2 | undefined} [span] `2` spans both columns of an `address` group from 36rem up.
 * @property {ReactNode} [error]
 * @property {FloatingFieldType | undefined} [type]
 */

/**
 * `placeholder` is withheld: the registry's inset floating label reads `:placeholder-shown` off a
 * single space (`placeholder=" "`), and a visible placeholder would collide with the resting label
 * (../../registry/styles/input-group-css.usage.md).
 *
 * `className`, `aria-invalid`, `aria-describedby`, `aria-errormessage` and `aria-required` are
 * taken in rather than replaced, for ./Field.jsx's reason: `className` appends to the registry and
 * operator classes, `aria-invalid` marks the box refused alongside any per-box error,
 * `aria-describedby` joins the field's own refusal id when an error is shown, `aria-errormessage`
 * points at the per-box refusal (or a caller's group refusal when `aria-invalid` is set without a
 * local error), and `aria-required` defaults to `"true"` on non-optional fields without native
 * `required` (per input-group-css.usage.md, because custom validation omits native `required` and
 * required fields carry no visual marker).
 *
 * @typedef {FloatingFieldOwnProps
 *   & Omit<InputHTMLAttributes<HTMLInputElement>, keyof FloatingFieldOwnProps | 'placeholder'>} FloatingFieldProps
 */

/* one 56px inset-floating-label text box inside an `InputGroup` (or standalone).
   `data-manual-invalid=""` keeps the browser's `:user-invalid` out of the way so conform and the
   caller's `error` / `aria-invalid` own the refused state. the `<p role="alert">` error row is
   omitted when valid so no empty alert (or inner `<span>` defeating `.ds-field-err:empty`) mounts
   under a valid box. */
/** @param {FloatingFieldProps} props */
export function FloatingField({
	id,
	label,
	optional,
	span,
	error,
	className,
	'aria-invalid': stated,
	'aria-describedby': describedByStated,
	'aria-errormessage': errorMessageStated,
	'aria-required': requiredStated,
	type = 'text',
	...rest
}) {
	const refused = Boolean(error) || stated === true || stated === 'true';
	const describedBy =
		[
			...new Set(
				[error ? `${id}-err` : null, ...(describedByStated?.split(/\s+/) ?? [])].filter(Boolean)
			)
		].join(' ') || undefined;
	const errorMessage = error ? `${id}-err` : refused ? errorMessageStated : undefined;
	const ariaRequired = requiredStated ?? (optional || rest.required ? undefined : 'true');
	const cls = ['ds-float-input', 'adm-float-input', className].filter(Boolean).join(' ');

	return (
		<div className={span === 2 ? 'ds-group-item ds-group-span-2' : 'ds-group-item'}>
			<div className="ds-float-box">
				<input
					{...rest}
					id={id}
					type={type}
					className={cls}
					placeholder=" "
					data-manual-invalid=""
					aria-required={ariaRequired}
					aria-invalid={refused ? 'true' : undefined}
					aria-describedby={describedBy}
					aria-errormessage={errorMessage}
				/>
				<label
					htmlFor={id}
					className="ds-float-label"
					data-required={optional ? 'false' : undefined}
				>
					{label}
				</label>
			</div>
			{error ? (
				<p className="ds-field-err" id={`${id}-err`} role="alert">
					<span>{error}</span>
				</p>
			) : null}
		</div>
	);
}
