import { useId } from 'react';
import { Refusal } from '$lib/admin/refusal';

export type DonorAddressCardProps = {
	readonly enabled: boolean;
	readonly pendingEnabled: boolean | undefined;
	/** why the last change did not land. */
	readonly refusal: string | undefined;
	readonly onChange: (enabled: boolean) => void;
};

/**
 * donations card on Settings toggling whether every donation form asks donors for a postal
 * address. saves immediately through `onChange` rather than a card-level submit button.
 */
export function DonorAddressCard({
	enabled,
	pendingEnabled,
	refusal,
	onChange
}: DonorAddressCardProps) {
	const id = useId();
	const saving = pendingEnabled !== undefined;
	const showRefusal = !saving && Boolean(refusal);
	const describedBy = showRefusal ? `${id}-hint ${id}-refusal` : `${id}-hint`;

	return (
		<section className="ds-card" aria-labelledby={`${id}-title`}>
			<div className="ds-card-body adm-stack">
				<h2 className="adm-cardtitle" id={`${id}-title`}>
					Donations
				</h2>
				<div>
					<label className="ds-switch-field ds-switch-field-inline">
						<span className="ds-switch-label" id={`${id}-label`}>
							Ask donors for their postal address
						</span>
						<input
							type="checkbox"
							// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its own checked state (switch-css.usage.md).
							role="switch"
							className="ds-switch"
							aria-labelledby={`${id}-label`}
							aria-describedby={describedBy}
							aria-busy={saving || undefined}
							aria-disabled={saving || undefined}
							checked={pendingEnabled ?? enabled}
							onChange={(event) => {
								if (!saving) onChange(event.currentTarget.checked);
							}}
						/>
						<span className="ds-switch-hint" id={`${id}-hint`}>
							Adds five address fields to every donation form.
						</span>
					</label>
					<span role="status" className="ds-sr-only">
						{saving ? 'Saving…' : ''}
					</span>
					<Refusal className="adm-under" id={`${id}-refusal`}>
						{saving ? null : refusal}
					</Refusal>
				</div>
			</div>
		</section>
	);
}
