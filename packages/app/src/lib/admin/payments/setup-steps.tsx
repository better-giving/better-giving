import type { ReactNode } from 'react';
import { href, Link } from 'react-router';
import { configurationDocUrl } from '$lib/deployment-wording';
import type { ProcessorName } from '$lib/server/payments/provider';
import { ExtLink } from '../ext-link';

// plain-language setup pointer on a payment processor's page while it is not configured
// (../../../routes/_app.admin.payments.$processor.tsx). server env vars and CLI commands live in
// docs/configuration.md, reached through `$lib/deployment-wording`'s per-flavor URL seam.

const SETUP_COPY: Record<ProcessorName, (docs: string) => ReactNode> = {
	stripe: (docs) => (
		<>
			Stripe keys and payment notices are configured on the server. Follow the{' '}
			<ExtLink href={docs}>Stripe setup guide</ExtLink> to turn it on.
		</>
	),
	paypal: (docs) => (
		<>
			PayPal credentials and payment notices are configured on the server. Follow the{' '}
			<ExtLink href={docs}>PayPal setup guide</ExtLink> to turn it on.
		</>
	),
	chariot: (docs) => (
		<>
			Save your EIN in <Link to={href('/admin/settings/organisation')}>Organization</Link> and
			follow the <ExtLink href={docs}>Chariot setup guide</ExtLink> to request live keys and finish
			setup on the server.
		</>
	),
	nowpayments: (docs) => (
		<>
			NOWPayments credentials and payout settings are configured on the server. Follow the{' '}
			<ExtLink href={docs}>NOWPayments setup guide</ExtLink> to turn it on.
		</>
	)
};

export function SetupSteps({ processor }: { readonly processor: ProcessorName }) {
	return (
		<p className="adm-prose adm-prose--full">
			{SETUP_COPY[processor](configurationDocUrl(processor))}
		</p>
	);
}
