import { useId } from 'react';

// The Campaigns tab keeps the last saved setting while the switch shows the requested value.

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
				Allow supporter campaigns
			</span>
			<input
				type="checkbox"
				// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its own checked state (switch-css.usage.md).
				role="switch"
				className="ds-switch"
				aria-labelledby={`${id}-label`}
				aria-describedby={`${id}-hint`}
				aria-busy={saving || undefined}
				aria-disabled={saving || undefined}
				checked={pendingEnabled ?? enabled}
				onChange={(event) => {
					if (!saving) onChange(event.currentTarget.checked);
				}}
			/>
			<span className="ds-switch-hint" id={`${id}-hint`}>
				Turning this off stops new campaigns. Live campaigns stay live.
			</span>
			<span role="status" className="ds-sr-only">
				{saving ? 'Saving…' : ''}
			</span>
		</label>
	);
}
