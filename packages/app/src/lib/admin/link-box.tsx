/** an address in a read-only box that selects itself on focus, shown where a copy was blocked. */
export function LinkBox({ url, label }: { readonly url: string; readonly label: string }) {
	return (
		<input
			type="text"
			readOnly
			value={url}
			aria-label={label}
			className="ds-field-input adm-field__box adm-dash__link"
			onFocus={(event) => event.currentTarget.select()}
		/>
	);
}
