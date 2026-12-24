import { useId } from 'react';

export type SupporterSetting = {
	readonly pendingEnabled: boolean | undefined;
	readonly onChange: (enabled: boolean) => void;
};

export function SupporterCampaignsForm({
	enabled,
	pendingEnabled,
	onChange
}: SupporterSetting & { readonly enabled: boolean }) {
	const id = useId();
	const saving = pendingEnabled !== undefined;

	return (
		<label className="ds-switch-field ds-switch-field-inline">
			<span className="ds-switch-label" id={`${id}-label`}>
				Let supporters create fundraisers on your behalf
			</span>
			<input
				type="checkbox"
				// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its own checked state (switch-css.usage.md).
				role="switch"
				className="ds-switch"
				aria-labelledby={`${id}-label`}
				aria-busy={saving || undefined}
				aria-disabled={saving || undefined}
				checked={pendingEnabled ?? enabled}
				onChange={(event) => {
					if (!saving) onChange(event.currentTarget.checked);
				}}
			/>
			<span role="status" className="ds-sr-only">
				{saving ? 'Saving…' : ''}
			</span>
		</label>
	);
}
