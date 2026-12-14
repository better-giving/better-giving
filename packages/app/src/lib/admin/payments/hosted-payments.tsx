import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { SettingsSave } from '@better-giving/operator/components/shell/SettingsLayout';
import { useSaveState } from '@better-giving/operator/save-state.react';
import { getFormProps } from '@conform-to/react';
import { Form } from 'react-router';
import { FormRefusal, useSettingsSave, useSubmitting } from '$lib/admin/settings/settings-card';
import { type AdminActionData, useAdminForm, whichForm } from '$lib/admin/use-admin-form';
import { defineForm } from '$lib/forms/definition';
import {
	HOSTED_PAYMENTS_FORM_ID,
	HOSTED_PAYMENTS_INPUT,
	type HostedFrequency,
	type HostedPaymentMethod
} from '$lib/payments/hosted-payments-form';

// the body of /admin/payments on a hosted site: which payment methods and which cadences a donor
// may pick, each a switch, saved together. the "at least one stays on" rule is the schema's and is
// told only on a refused save, under the list it is about; conform's report puts focus on the
// first switch of that list, its `name` being the error's key (`useAdminForm`'s header).

/** the press's statement, read by this screen and by the route's action. */
export const HOSTED_PAYMENTS_FORM = defineForm({
	id: HOSTED_PAYMENTS_FORM_ID,
	schema: HOSTED_PAYMENTS_INPUT
});

export type HostedPaymentsProps = {
	/** the rows to draw, in order: a method the sponsor does not offer is not given. */
	readonly paymentMethods: readonly { method: HostedPaymentMethod; on: boolean }[];
	readonly frequencies: readonly { frequency: HostedFrequency; on: boolean }[];
	/** a save just redirected here. */
	readonly landed: boolean;
	readonly actionData: AdminActionData;
};

const METHOD_ROWS: Record<HostedPaymentMethod, { title: string; hint: string }> = {
	// hedged on purpose: a wallet is drawn only on a hostname registered for it on the account that
	// takes the gift ($lib/server/payments/wallet-domains.ts), and on a hosted site that account is
	// the sponsor's, so this screen can promise neither wallet nor name a setting that adds one.
	card: { title: 'Card', hint: 'Apple Pay and Google Pay show up for some donors too.' },
	ach: { title: 'Bank transfer', hint: 'From a US bank account.' },
	paypal: { title: 'PayPal', hint: 'Donors sign in to PayPal to pay.' },
	venmo: { title: 'Venmo', hint: 'One-time gifts only.' },
	daf: {
		title: 'Donor-advised fund',
		hint: 'Donors recommend a grant from their fund. One-time gifts only.'
	},
	crypto: { title: 'Crypto', hint: 'Donors choose a coin to send. One-time gifts only.' }
};

const FREQUENCY_TITLES: Record<HostedFrequency, string> = {
	one_time: 'One-time',
	monthly: 'Monthly',
	yearly: 'Yearly'
};

type Row = { readonly value: string; readonly title: string; readonly hint?: string };

/** conform hands a checkbox group's seed back as one string where one box is ticked. */
function ticked(initial: unknown): readonly unknown[] {
	if (Array.isArray(initial)) return initial;
	return initial === undefined ? [] : [initial];
}

export function HostedPayments({
	paymentMethods,
	frequencies,
	landed,
	actionData
}: HostedPaymentsProps) {
	const [form, fields] = useAdminForm(HOSTED_PAYMENTS_FORM, actionData, {
		defaultValue: {
			payment_methods: paymentMethods.filter((row) => row.on).map((row) => row.method),
			frequencies: frequencies.filter((row) => row.on).map((row) => row.frequency)
		}
	});
	const save = useSettingsSave(
		useSaveState({
			// `!actionData`: a refused save answers in place, under a marker the last landing left.
			landed: landed && !actionData,
			changed: form.dirty,
			pending: useSubmitting(HOSTED_PAYMENTS_FORM)
		})
	);

	return (
		<Form method="post" className="adm-hostedpayments" {...getFormProps(form)}>
			<input {...whichForm(HOSTED_PAYMENTS_FORM.id)} />
			<SwitchSection
				id={`${form.id}-methods`}
				heading="Payment methods"
				name={fields.payment_methods.name}
				rows={paymentMethods.map(({ method }) => ({ value: method, ...METHOD_ROWS[method] }))}
				checked={ticked(fields.payment_methods.initialValue)}
				error={fields.payment_methods.errors?.[0]}
			/>
			<SwitchSection
				id={`${form.id}-frequencies`}
				heading="How often"
				name={fields.frequencies.name}
				rows={frequencies.map(({ frequency }) => ({
					value: frequency,
					title: FREQUENCY_TITLES[frequency]
				}))}
				checked={ticked(fields.frequencies.initialValue)}
				error={fields.frequencies.errors?.[0]}
			/>
			<FormRefusal errors={form.errors} />
			<footer>
				<SettingsSave state={save} form={form.id} saveLabel="Save" onDiscard={() => form.reset()} />
			</footer>
		</Form>
	);
}

function SwitchSection({
	id,
	heading,
	name,
	rows,
	checked,
	error
}: {
	readonly id: string;
	readonly heading: string;
	readonly name: string;
	readonly rows: readonly Row[];
	readonly checked: readonly unknown[];
	readonly error: string | undefined;
}) {
	const errorId = `${id}-err`;
	return (
		<section>
			<h2 id={`${id}-heading`}>{heading}</h2>
			{/* biome-ignore lint/a11y/useSemanticElements: the group is named by the section's h2, which a `<fieldset>` would take out of the outline as its `<legend>`. */}
			<div
				className="adm-switchrows"
				role="group"
				aria-labelledby={`${id}-heading`}
				aria-describedby={error === undefined ? undefined : errorId}
			>
				{rows.map((row) => {
					const titleId = `${id}-${row.value}`;
					const hintId = `${titleId}-hint`;
					return (
						<label key={row.value} className="adm-switchrow">
							<input
								type="checkbox"
								// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its checked state itself, and the registry's switch writes no `aria-checked` (switch-css.usage.md).
								role="switch"
								className="ds-switch ds-switch-xs"
								name={name}
								value={row.value}
								defaultChecked={checked.includes(row.value)}
								aria-labelledby={titleId}
								aria-describedby={row.hint === undefined ? undefined : hintId}
							/>
							<span className="ds-switch-label" id={titleId}>
								{row.title}
							</span>
							{row.hint === undefined ? null : (
								<span className="ds-switch-hint" id={hintId}>
									{row.hint}
								</span>
							)}
						</label>
					);
				})}
			</div>
			{error === undefined ? null : <FieldMessage id={errorId}>{error}</FieldMessage>}
		</section>
	);
}
