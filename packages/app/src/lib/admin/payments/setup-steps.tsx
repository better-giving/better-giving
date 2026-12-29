import { CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { Steps } from '@better-giving/operator/components/shell/Layout';
import {
	type DeployValueName,
	RECREATE_APP,
	setupWebhookCommand
} from '@better-giving/operator/deploy-split';
import type { ReactNode } from 'react';
import { href, Link } from 'react-router';
import type { ProcessorName } from '$lib/server/payments/provider';
import { ExtLink } from '../ext-link';

// what whoever runs the server does to set one processor up, on that processor's page while it is
// not (../../../routes/_app.admin.payments.$processor.tsx). docs/configuration.md → Payments says
// each step at length.

const CHARIOT_REVIEW =
	'https://github.com/better-giving/better-giving/blob/main/docs/configuration.md#chariot';

const ENV = <InlineCode>.env</InlineCode>;

/** what each processor's own dashboard is asked for, down to the values that go in `.env`. */
const BEFORE: Record<ProcessorName, ReactNode> = {
	stripe: (
		<>
			<Step>
				Get both keys from the API keys page, under Developers in{' '}
				<ExtLink href="https://dashboard.stripe.com/apikeys">Stripe’s dashboard</ExtLink>.
			</Step>
			<Step values={['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY']}>Add them to {ENV}:</Step>
		</>
	),
	paypal: (
		<>
			<Step>
				Create an app in{' '}
				<ExtLink href="https://developer.paypal.com/dashboard/applications/live">
					PayPal’s developer dashboard
				</ExtLink>
				, with Customer disputes switched on.
			</Step>
			<Step values={['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET']}>
				Add the app’s ID and secret to {ENV}:
			</Step>
		</>
	),
	chariot: (
		<>
			<Step>
				Get live keys from Chariot at{' '}
				<a href="mailto:integrations@givechariot.com">integrations@givechariot.com</a>. It reviews a
				test form first. <ExtLink href={CHARIOT_REVIEW}>What to send</ExtLink>
			</Step>
			<Step>
				Save your EIN in <Link to={href('/admin/settings/organisation')}>Organization</Link>.
			</Step>
			<Step values={['CHARIOT_API_KEY']}>
				Add this to {ENV}, and check that <InlineCode>MAIL_FROM</InlineCode> is set there:
			</Step>
		</>
	),
	nowpayments: (
		<>
			<Step>
				In <ExtLink href="https://account.nowpayments.io">NOWPayments’ dashboard</ExtLink>, set one
				outcome wallet, switch on at least one coin, and generate an API key.
			</Step>
			<Step>
				Under Instant Payment Notifications, set Timeout and Number of recurrent notifications as
				high as the dashboard allows, and generate an IPN secret. The secret is shown once.
			</Step>
			<Step
				values={['NOWPAYMENTS_API_KEY', 'NOWPAYMENTS_IPN_SECRET', 'NOWPAYMENTS_OUTCOME_CURRENCY']}
			>
				Add these to {ENV}. The currency is the outcome wallet’s coin code in lowercase, such as{' '}
				<InlineCode>usdttrc20</InlineCode>:
			</Step>
		</>
	)
};

/** how many lines the notices command prints. NOWPayments has no command: its IPN secret is above. */
const PRINTS: Record<Exclude<ProcessorName, 'nowpayments'>, string> = {
	stripe: 'the line',
	paypal: 'the line',
	chariot: 'the two lines'
};

export function SetupSteps({ processor }: { readonly processor: ProcessorName }) {
	return (
		<section className="adm-named adm-named--sub" aria-labelledby="setup-heading">
			<h2 id="setup-heading">For whoever runs the server</h2>
			<Steps>
				{BEFORE[processor]}
				{processor === 'nowpayments' ? null : (
					<Step
						command={setupWebhookCommand(processor)}
						copyLabel="Copy the payment notices command"
					>
						Turn on payment notices with this command, and add {PRINTS[processor]} it prints to{' '}
						{ENV}:
					</Step>
				)}
				<Step command={RECREATE_APP} copyLabel="Copy the recreate command">
					Recreate the app:
				</Step>
			</Steps>
		</section>
	);
}

/** one step, with the lines `.env` takes or the command to run, ready to copy. */
function Step({
	values,
	command,
	copyLabel,
	children
}: {
	readonly values?: readonly DeployValueName[];
	readonly command?: string;
	readonly copyLabel?: string;
	readonly children: ReactNode;
}) {
	return (
		<li>
			<p>{children}</p>
			{/* the name with nothing after the `=`, where the value is typed. */}
			{values?.map((name) => (
				<CodeSlab key={name} oneline content={`${name}=`} copyable copyLabel={`Copy ${name}`} />
			))}
			{command === undefined ? null : (
				<CodeSlab oneline content={command} copyable copyLabel={copyLabel} />
			)}
		</li>
	);
}
