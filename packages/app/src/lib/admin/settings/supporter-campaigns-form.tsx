import { useToast } from '@better-giving/operator/components/status/Toasts';
import { useEffect, useId } from 'react';
import { type AdminActionData, resultFor } from '$lib/admin/use-admin-form';
import { SUPPORTER_SETTING_FORM_ID } from '$lib/supporters/input';

// the Supporter campaigns tab of Settings: whether people may start campaigns for the organisation.

export function SupporterCampaignsForm({
	enabled,
	pendingEnabled,
	onChange,
	actionData
}: {
	readonly enabled: boolean;
	readonly pendingEnabled: boolean | undefined;
	readonly onChange: (enabled: boolean) => void;
	readonly actionData: AdminActionData;
}) {
	const id = useId();
	const saving = pendingEnabled !== undefined;
	const show = useToast();
	const refusal = resultFor({ id: SUPPORTER_SETTING_FORM_ID }, actionData);

	useEffect(() => {
		const message = refusal?.error?.['']?.at(-1);
		if (message) show(message, 'error');
	}, [refusal, show]);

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
