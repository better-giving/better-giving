import { Field } from '@better-giving/operator/components/forms/Field';
import { getFormProps } from '@conform-to/react';
import { href, useFetcher } from 'react-router';
import type { CrumbHandle } from '$lib/admin/crumbs';
import { type PledgeRailAnswer, PledgeRailPage } from '$lib/admin/payments/pledge-rail-page';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import { boxProps, useAdminForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import {
	DISABLE_RAIL_INPUT,
	IRA_QCD_RAIL_INPUT,
	PLEDGE_RAIL_FORMS
} from '$lib/payments/pledge-rail-forms';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import {
	disablePledgeRail,
	enablePledgeRail,
	pledgeRailStanding,
	readPledgeRails
} from '$lib/server/payments/pledge-rails';
import { database, staff } from '../context';
import type { Route } from './+types/_app.admin.payments.ira';

// the IRA (QCD) page, opened from its card on ./_app.admin.payments._index.tsx. its presses are the
// Stocks page's (./_app.admin.payments.stocks.tsx), on its own details.

const SCREEN_TITLE = 'IRA (QCD)';

const NOT_HERE = 'Only whoever set up this site can open Payments.';

const SAVE_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.iraQcd, schema: IRA_QCD_RAIL_INPUT });
const OFF_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.iraQcdOff, schema: DISABLE_RAIL_INPUT });

export const handle = {
	crumbs: ({ pathname }) => [
		{ href: href('/admin/payments'), label: 'Payments' },
		{ href: pathname, label: SCREEN_TITLE }
	]
} satisfies CrumbHandle;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const { ira_qcd } = await readPledgeRails(context.get(database));
	return {
		standing: pledgeRailStanding(ira_qcd),
		details: {
			payee_name: ira_qcd.details.payeeName ?? '',
			mailing_address: ira_qcd.details.mailingAddress ?? ''
		}
	};
}

export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const db = context.get(database);
	const body = await request.formData();

	if (submittedForm(body, [SAVE_FORM.id, OFF_FORM.id]) === OFF_FORM.id) {
		const submission = parseForm(body, OFF_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		await disablePledgeRail(db, 'ira_qcd');
		return { outcome: 'disabled' as const };
	}

	const submission = parseForm(body, SAVE_FORM);
	if (!submission.ok) return invalid(400, submission.reject());
	const { payee_name, mailing_address } = submission.value;
	await enablePledgeRail(db, {
		rail: 'ira_qcd',
		details: { payeeName: payee_name, mailingAddress: mailing_address }
	});
	return { outcome: 'saved' as const };
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function IraQcd({ loaderData }: Route.ComponentProps) {
	const save = useFetcher<PledgeRailAnswer>();
	const [form, fields] = useAdminForm(SAVE_FORM, save.data, { defaultValue: loaderData.details });
	return (
		<PledgeRailPage
			title={SCREEN_TITLE}
			intro="Donors pledge a gift from their IRA and are shown who to make the check out to."
			live="You mark each gift received when the check arrives."
			closing="Only public charities can receive a QCD, not private foundations or supporting organizations."
			enable="Enable IRA (QCD)"
			disable="Disable IRA (QCD)"
			offForm={OFF_FORM}
			standing={loaderData.standing}
			save={save}
			form={getFormProps(form)}
			refusal={form.errors?.[0]}
		>
			<div className="adm-pair adm-pair--side">
				<Field label="Payee name" aria-required {...boxProps(fields.payee_name)} />
				<Field
					label="Mailing address"
					as="textarea"
					rows={3}
					aria-required
					{...boxProps(fields.mailing_address)}
				/>
			</div>
		</PledgeRailPage>
	);
}
