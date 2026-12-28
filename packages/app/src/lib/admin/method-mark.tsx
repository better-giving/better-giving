import type { GlyphName } from '@better-giving/form/glyph';
import teslaIcon from '@better-giving/form/tesla.ico';
import appleLogo from '@better-giving/operator/registry/styles/payment-logos/apple.svg';
import bitcoinLogo from '@better-giving/operator/registry/styles/payment-logos/bitcoin.svg';
import chariotLogo from '@better-giving/operator/registry/styles/payment-logos/chariot.svg';
import googleLogo from '@better-giving/operator/registry/styles/payment-logos/google.svg';
import paypalLogo from '@better-giving/operator/registry/styles/payment-logos/paypal.svg';
import venmoLogo from '@better-giving/operator/registry/styles/payment-logos/venmo.svg';
import { PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { Glyph } from '$lib/donate/sections/glyph';
import type { ChoosableMethod, Wallet } from '$lib/forms/giving-choice';

// each payment method's mark on a staff screen, the art a donor sees beside it in the donation form
// (packages/form/src/method-marks.ts, and packages/form/src/method-drawer.ts for Stocks).

const MARKS: Readonly<
	Record<ChoosableMethod, { readonly glyph: GlyphName } | { readonly file: string }>
> = {
	card: { glyph: 'card' },
	ach: { glyph: 'bank' },
	paypal: { file: paypalLogo },
	venmo: { file: venmoLogo },
	daf: { file: chariotLogo },
	crypto: { file: bitcoinLogo },
	stock: { file: teslaIcon },
	ira_qcd: { glyph: 'qcd' }
};

const WALLET_LOGOS: Readonly<Record<Wallet, string>> = {
	apple_pay: appleLogo,
	google_pay: googleLogo
};

/** decorative: the name beside it says which method it is. */
export function MethodMark({
	method,
	className
}: {
	readonly method: ChoosableMethod;
	readonly className?: string;
}) {
	const mark = MARKS[method];
	return 'glyph' in mark ? (
		<Glyph name={mark.glyph} className={className} />
	) : (
		<img className={className} src={mark.file} alt="" />
	);
}

const andList = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** the wallets a card gift can be made with, stacked, or nothing where there is none. */
export function WalletMarks({ wallets }: { readonly wallets: readonly Wallet[] }) {
	if (wallets.length === 0) return null;
	return (
		<span
			className="ds-avatar-group adm-wallets"
			role="img"
			aria-label={andList.format(wallets.map((wallet) => PAYMENT_METHOD_LABELS[wallet]))}
		>
			{wallets.map((wallet) => (
				<span key={wallet} className="ds-avatar ds-avatar-sm ds-avatar-logo" aria-hidden="true">
					<img className="adm-wallets__mark" src={WALLET_LOGOS[wallet]} alt="" />
				</span>
			))}
		</span>
	);
}
