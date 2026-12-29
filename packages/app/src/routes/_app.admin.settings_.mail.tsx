import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';
import { Field } from '@better-giving/operator/components/forms/Field';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { SettingsLayout } from '@better-giving/operator/components/shell/SettingsLayout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { EMAIL, MAX_EMAIL, REQUIRED } from '@better-giving/operator/console/org-rules';
import type { TestSendReport } from '@better-giving/operator/console/test-send';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { getFormProps } from '@conform-to/react';
import { useFetcher } from 'react-router';
import { z } from 'zod';
import { screenTitle } from '$lib/admin/screen-title';
import { DonorAddressCard } from '$lib/admin/settings/donor-address-card';
import { marked } from '$lib/admin/settings/settings-card';
import { ScreenHeading } from '$lib/admin/crumbs';
import { formPress } from '$lib/admin/unreached';
import {
	type AdminActionData,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { defineForm, type FormRejection, WHICH_FORM } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { readConfigEnv } from '$lib/server/config/env';
import { readSetupState } from '$lib/server/config/setup-state';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import {
	readDonorAddressEnabled,
	setDonorAddressEnabled
} from '$lib/server/donations/donor-address-setting';
import { mailDelivers } from '$lib/server/email/delivers';
import { createEmailProvider } from '$lib/server/email/factory';
import { sendTestEmail } from '$lib/server/email/test-send';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.settings_.mail';

// site-wide Settings cards: the Donations card toggling `donor_address_setting` on change, and
// what this deployment sends with. **mail is the deployment's `.env` and nothing here writes it.**
// the screen states the sender and the host, never the username or the password. values present is
// the setup reading's `smtp` line ($lib/server/config/readiness.ts); whether anything is delivered
// is `mailDelivers` ($lib/server/email/delivers.ts), which is false for the placeholders
// `.env.example` ships. both cards answer through a fetcher (the switch saves on change, and the
// test send writes nothing), so the screen has no save row.
//
// **only the deployer's session reaches this page**, the predicate ./_app.admin.members.tsx reads —
// `context.get(staff).id === STAFF_USER_ID` — read by the loader and by the action alike. a
// member's GET and POST are answered with not-found, before the body is read.

const SCREEN_TITLE = 'Settings';

/** what a member who opens this page reads: the error page draws it ($lib/error-state.tsx). */
const NOT_HERE = 'Only whoever set up this site can open Settings.';

const TEST_EMAIL_FORM_ID = 'settings-test-email';
const DONOR_ADDRESS_FORM_ID = 'settings-donor-address';
const DONOR_ADDRESS_SAVE_FAILED = 'Couldn’t save the donor address setting. Try again.';

const DONOR_ADDRESS_FORM = defineForm({
	id: DONOR_ADDRESS_FORM_ID,
	schema: z.object({ enabled: z.enum(['true', 'false']) })
});

/** what a test destination that is not one address is told. */
const NOT_AN_ADDRESS = 'That is not an address this deployment can send to. Nothing was sent.';

/**
 * the test send's destination. the caller's own, so a mail host is checked against an inbox
 * somebody is watching ($lib/server/email/test-send.ts).
 */
const TEST_EMAIL_FORM = defineForm({
	id: TEST_EMAIL_FORM_ID,
	schema: z.object({
		to: z
			.string({ error: REQUIRED })
			.trim()
			.max(MAX_EMAIL, { error: NOT_AN_ADDRESS })
			.regex(EMAIL, { error: NOT_AN_ADDRESS })
	})
});

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const env = context.get(platform).env;
	const db = context.get(database);
	let state: Awaited<ReturnType<typeof readSetupState>>;
	let askDonorAddress: boolean;
	try {
		[state, askDonorAddress] = await Promise.all([
			readSetupState(db, env),
			readDonorAddressEnabled(db)
		]);
	} catch (error) {
		console.error('reading settings failed:', error);
		loadFailed('Settings');
	}
	if (state === null) loadFailed('Settings');

	const config = readConfigEnv(env);
	const mailSet = state.lines.find((line) => line.id === 'smtp')?.state === 'ready';
	return {
		askDonorAddress,
		mail: mailSet
			? { from: config.MAIL_FROM ?? '', host: config.SMTP_HOST ?? '', delivers: mailDelivers(env) }
			: null
	};
}

/**
 * toggles the donor address setting (writing `donor_address_setting`) or sends a test message over
 * this request's own transport (writing nothing; a failed send returns the form's refusal carrying
 * the port's sentence naming the value to set).
 * **the request body is read exactly once, here** — and not at all for a member.
 */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const body = await request.formData();
	const submitted = submittedForm(body, [TEST_EMAIL_FORM_ID, DONOR_ADDRESS_FORM_ID]);
	if (submitted === DONOR_ADDRESS_FORM_ID) {
		const submission = parseForm(body, DONOR_ADDRESS_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const enabled = submission.value.enabled === 'true';
		try {
			await setDonorAddressEnabled(context.get(database), enabled);
		} catch (error) {
			console.error('saving the donor address setting failed:', error);
			return invalid(500, submission.reject({ formErrors: [DONOR_ADDRESS_SAVE_FAILED] }));
		}
		return { donorAddress: { enabled } };
	}
	const submission = parseForm(body, TEST_EMAIL_FORM);
	if (!submission.ok) return invalid(400, submission.reject());

	const mail = createEmailProvider(context.get(platform).env);
	const testSend = await sendTestEmail({
		to: submission.value.to,
		send: (message) => mail.send(message)
	});
	if (testSend.outcome === 'sent') return { testSend };
	const formErrors = testSend.detail === null ? [] : [testSend.detail];
	return invalid(500, submission.reject({ formErrors }), { testSend });
}

/**
 * a press whose request never reached the server, answered in the browser as the form's refusal
 * rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function Mail({ loaderData }: Route.ComponentProps) {
	const { mail, askDonorAddress } = loaderData;
	return (
		<>
			<ScreenHeading title={SCREEN_TITLE} />
			<Column wide>
				<SettingsLayout>
					<DonorAddressSetting enabled={askDonorAddress} />
					<section className="ds-card" aria-labelledby="settings-mail-title">
						<div className="ds-card-body adm-stack">
							<h2 className="adm-cardtitle" id="settings-mail-title">
								Mail
							</h2>
							{!mail?.delivers && <MailSetup placeholders={mail !== null} />}
							{mail && <MailSet mail={mail} />}
						</div>
					</section>
				</SettingsLayout>
			</Column>
		</>
	);
}

type DonorAddressAnswer = AdminActionData & {
	readonly donorAddress?: { readonly enabled: boolean };
};

function DonorAddressSetting({ enabled }: { readonly enabled: boolean }) {
	const fetcher = useFetcher<DonorAddressAnswer>({ key: DONOR_ADDRESS_FORM_ID });
	const submitted = fetcher.formData?.get('enabled');
	const pendingEnabled =
		fetcher.state !== 'idle' && (submitted === 'true' || submitted === 'false')
			? submitted === 'true'
			: undefined;
	const refusal = resultFor(DONOR_ADDRESS_FORM, fetcher.data)?.error?.['']?.at(-1);

	function change(next: boolean) {
		const body = new FormData();
		body.set(WHICH_FORM, DONOR_ADDRESS_FORM.id);
		body.set('enabled', next ? 'true' : 'false');
		fetcher.submit(body, { method: 'post' });
	}

	return (
		<DonorAddressCard
			enabled={enabled}
			pendingEnabled={pendingEnabled}
			refusal={refusal}
			onChange={change}
		/>
	);
}

function MailSetup({ placeholders }: { readonly placeholders: boolean }) {
	return (
		<Banner
			tone="attention"
			word="Receipts and member alerts aren’t being sent"
			body={
				<>
					<p>
						<MarkedText
							text={
								placeholders
									? 'Replace the placeholders from `.env.example` in `.env`, then recreate the app.'
									: 'Add the mail settings to `.env` using the Mail section of `docs/configuration.md`, then recreate the app.'
							}
						/>
					</p>
					<CodeSlab
						oneline
						content="docker compose up -d --force-recreate app"
						copyable
						copyLabel="Copy the command"
					/>
				</>
			}
		/>
	);
}

/** what a test send's fetcher is answered with: the outcome, and the form's refusal where it failed. */
type TestAnswer = { readonly form?: FormRejection; readonly testSend?: TestSendReport };

type MailValues = NonNullable<Route.ComponentProps['loaderData']['mail']>;

function MailSet({ mail }: { readonly mail: MailValues }) {
	const fetcher = useFetcher<TestAnswer>();
	const [form, fields] = useAdminForm(TEST_EMAIL_FORM, fetcher.data, {
		defaultValue: { to: '' }
	});
	const sending = fetcher.state !== 'idle';
	const held = sending || !mail.delivers;
	const noteId = `${TEST_EMAIL_FORM.id}-note`;
	// the answer to the last press, and nothing while the next one is away: the outcome of the send,
	// or, for a press that never reached the server, the form's refusal saying so.
	const report = sending ? undefined : fetcher.data?.testSend;
	const unsent = sending || report !== undefined ? undefined : form.errors?.[0];

	return (
		<>
			<div className="adm-pair adm-pair--side">
				<StatedValue label="Sends from" value={mail.from} />
				<StatedValue label="Mail host" value={mail.host} />
			</div>
			{mail.delivers ? (
				<p className="adm-hint">
					Receipts to donors and notices to members go out from this address.
				</p>
			) : null}
			<fetcher.Form method="post" {...getFormProps(form)}>
				<input {...whichForm(TEST_EMAIL_FORM.id)} />
				<Field
					{...marked(fields.to)}
					label="Send a test email to"
					hint="Nothing is recorded and no donor hears about it."
					type="email"
					beside={
						// held with `aria-disabled` rather than `disabled`, so the focus stays on the press: one
						// press is one message, and none can go while the settings hold a placeholder.
						<Button
							type="submit"
							aria-busy={sending || undefined}
							aria-disabled={held || undefined}
							aria-describedby={mail.delivers ? undefined : noteId}
							onClick={(event) => {
								if (held) event.preventDefault();
							}}
						>
							Send test email
						</Button>
					}
				/>
			</fetcher.Form>
			{/* mounted in every state, so the sentence arriving in it is a change a reader is told. */}
			<p
				className={mail.delivers ? 'adm-hint adm-sendnote' : 'adm-hint adm-sendnote adm-held'}
				id={noteId}
				role="status"
			>
				{mail.delivers ? (
					report?.outcome === 'sent' ? (
						'Sent. Check that inbox for it.'
					) : null
				) : (
					<MarkedText text="Replace the placeholders in `.env` first." />
				)}
			</p>
			{report?.outcome === 'failed' ? (
				<>
					<Banner tone="blocker" word="Nothing was sent">
						This deployment could not hand the message to its mail host.
					</Banner>
					{report.detail === null ? null : (
						<p className="adm-prose">
							<MarkedText text={report.detail} />
						</p>
					)}
				</>
			) : unsent === undefined ? null : (
				<Banner tone="blocker" word="Nothing was sent">
					<MarkedText text={unsent} />
				</Banner>
			)}
		</>
	);
}
