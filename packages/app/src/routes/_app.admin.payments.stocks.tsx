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
	PLEDGE_RAIL_FORMS,
	STOCK_RAIL_INPUT
} from '$lib/payments/pledge-rail-forms';
import { STAFF_USER_ID } from '$lib/server/auth';
import { readConfigEnv } from '$lib/server/config/env';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { refreshTickersIfStale } from '$lib/server/donations/ticker-refresh';
import { createEmailProvider } from '$lib/server/email/factory';
import {
	disablePledgeRail,
	enablePledgeRail,
	pledgeRailStanding,
	readPledgeRails
} from '$lib/server/payments/pledge-rails';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.payments.stocks';

// the Stocks page, opened from its card on ./_app.admin.payments._index.tsx.

const SCREEN_TITLE = 'Stocks';

const NOT_HERE = 'Only whoever set up this site can open Payments.';

const SAVE_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.stock, schema: STOCK_RAIL_INPUT });
const OFF_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.stockOff, schema: DISABLE_RAIL_INPUT });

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
	const { stock } = await readPledgeRails(context.get(database));
	// keyed by the boxes the form names, so each seeds its box as it stands; a detail never saved
	// crosses as a blank box.
	return {
		standing: pledgeRailStanding(stock),
		details: {
			brokerage_name: stock.details.brokerageName ?? '',
			dtc_number: stock.details.dtcNumber ?? '',
			account_number: stock.details.accountNumber ?? '',
			account_name: stock.details.accountName ?? ''
		}
	};
}

/**
 * Enable and Save are one write: every box filled turns stock gifts on with those details, replacing
 * what was saved; any box blank or missing saves nothing and flags each such box at once. a
 * deployment with no ticker list, or one gone a day without a change, fetches it after the answer,
 * and a failure there is the operator's alert, never this press's. Disable keeps the details, and
 * leaves waiting pledges on Donations.
 */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const db = context.get(database);
	const body = await request.formData();

	if (submittedForm(body, [SAVE_FORM.id, OFF_FORM.id]) === OFF_FORM.id) {
		const submission = parseForm(body, OFF_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		await disablePledgeRail(db, 'stock');
		return { outcome: 'disabled' as const };
	}

	const submission = parseForm(body, SAVE_FORM);
	if (!submission.ok) return invalid(400, submission.reject());
	const { brokerage_name, dtc_number, account_number, account_name } = submission.value;
	await enablePledgeRail(db, {
		rail: 'stock',
		details: {
			brokerageName: brokerage_name,
			dtcNumber: dtc_number,
			accountNumber: account_number,
			accountName: account_name
		}
	});
	const { env, deferred } = context.get(platform);
	deferred.waitUntil(
		refreshTickersIfStale(
			{
				db,
				fetch,
				email: createEmailProvider(env),
				mailFrom: readConfigEnv(env).MAIL_FROM ?? null
			},
			new Date()
		)
	);
	return { outcome: 'saved' as const };
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function Stocks({ loaderData }: Route.ComponentProps) {
	const save = useFetcher<PledgeRailAnswer>();
	const [form, fields] = useAdminForm(SAVE_FORM, save.data, { defaultValue: loaderData.details });
	return (
		<PledgeRailPage
			title={SCREEN_TITLE}
			intro="Donors give shares by ticker and see where to send them."
			live="You mark each gift received when the shares arrive."
			enable="Enable stocks"
			disable="Disable stocks"
			offForm={OFF_FORM}
			standing={loaderData.standing}
			save={save}
			form={getFormProps(form)}
			refusal={form.errors?.[0]}
		>
			<div className="adm-pair adm-pair--side">
				<Field label="Brokerage name" aria-required {...boxProps(fields.brokerage_name)} />
				<Field label="DTC number" aria-required {...boxProps(fields.dtc_number)} />
			</div>
			<div className="adm-pair adm-pair--side">
				<Field label="Account number" aria-required {...boxProps(fields.account_number)} />
				<Field label="Account name" aria-required {...boxProps(fields.account_name)} />
			</div>
		</PledgeRailPage>
	);
}
