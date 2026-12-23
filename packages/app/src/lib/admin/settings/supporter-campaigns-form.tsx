import { getFormProps } from '@conform-to/react';
import { Form } from 'react-router';
import { FormRefusal, SaveRow, useSubmitting } from '$lib/admin/settings/settings-card';
import { type AdminActionData, useAdminForm, whichForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import { SUPPORTER_SETTING_FORM_ID, SUPPORTER_SETTING_INPUT } from '$lib/supporters/input';

// the Supporter campaigns tab of Settings: whether people may start campaigns for the organisation.

const SUPPORTER_SETTING_FORM = defineForm({
	id: SUPPORTER_SETTING_FORM_ID,
	schema: SUPPORTER_SETTING_INPUT
});

export function SupporterCampaignsForm({
	enabled,
	actionData
}: {
	readonly enabled: boolean;
	readonly actionData: AdminActionData;
}) {
	const [form, fields] = useAdminForm(SUPPORTER_SETTING_FORM, actionData, {
		defaultValue: { enabled }
	});
	const hintId = `${form.id}-hint`;

	return (
		<div className="ds-card">
			<Form method="post" className="ds-card-body adm-setbody adm-setform" {...getFormProps(form)}>
				<input {...whichForm(SUPPORTER_SETTING_FORM.id)} />
				<div>
					<label className="adm-optin">
						<input
							type="checkbox"
							className="ds-checkbox"
							name={fields.enabled.name}
							defaultChecked={enabled}
							aria-describedby={hintId}
						/>
						<span>Allow campaigns to be created on behalf of your nonprofit</span>
					</label>
					<p className="adm-hint" id={hintId}>
						By opting in, people will be able to create campaigns on your behalf. Turning it off
						stops new campaigns. Ones already live stay live.
					</p>
				</div>
				<FormRefusal errors={form.errors} />
				<SaveRow form={form} pending={useSubmitting(SUPPORTER_SETTING_FORM)} />
			</Form>
		</div>
	);
}
