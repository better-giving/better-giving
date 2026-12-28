import type { GlyphName } from '@better-giving/form/glyph';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import chariotLogo from '@better-giving/operator/registry/styles/payment-logos/chariot.svg';
import nowpaymentsLogo from '@better-giving/operator/registry/styles/payment-logos/nowpayments.png';
import paypalLogo from '@better-giving/operator/registry/styles/payment-logos/paypal.svg';
import stripeLogo from '@better-giving/operator/registry/styles/payment-logos/stripe.svg';
import { Link } from 'react-router';
import { Glyph } from '$lib/donate/sections/glyph';
import type { ProcessorName } from '$lib/server/payments/provider';

// one service's card on Payments (../../../routes/_app.admin.payments._index.tsx), the whole of it
// one link to that service's page.

type Service = ProcessorName | 'stocks' | 'ira';

const MARKS: Record<Service, { readonly file: string } | { readonly glyph: GlyphName }> = {
	stripe: { file: stripeLogo },
	paypal: { file: paypalLogo },
	chariot: { file: chariotLogo },
	nowpayments: { file: nowpaymentsLogo },
	stocks: { glyph: 'trending-up' },
	ira: { glyph: 'qcd' }
};

type ServiceCardProps = {
	readonly to: string;
	readonly service: Service;
	readonly name: string;
	/** what comes through it, in a fundraiser's words. */
	readonly takes: string;
	/** the word on a service not set up or turned off, whose logo is then drawn in gray. */
	readonly off?: string | undefined;
	/** the word on one that is set up and needs a person. */
	readonly needs?: string | undefined;
};

export function ServiceCard({ to, service, name, takes, off, needs }: ServiceCardProps) {
	const mark = MARKS[service];
	return (
		<Link to={to} prefetch="intent" className="ds-card ds-link-card">
			{'glyph' in mark ? (
				<Glyph name={mark.glyph} className="ds-link-card-glyph" />
			) : (
				<img
					className={
						off === undefined ? 'ds-link-card-mark' : 'ds-link-card-mark ds-link-card-mark-muted'
					}
					src={mark.file}
					alt=""
				/>
			)}
			<span className="ds-link-card-text">
				<span className="ds-link-card-head">
					<span className="ds-link-card-name">{name}</span>
					{off === undefined ? null : <StatusWord secondary>{off}</StatusWord>}
					{needs === undefined ? null : <StatusWord tone="attention">{needs}</StatusWord>}
				</span>
				<span className="ds-link-card-note">{takes}</span>
			</span>
			<Mark name="chevron-right" className="ds-link-card-chevron" />
		</Link>
	);
}
