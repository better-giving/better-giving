import { hostsOf } from '@better-giving/operator/origins';
import { publishedOrigin, readAuthEnv, readPin } from '../auth/env';
import type { Db } from '../db/client';
import { readFormSites } from '../forms/queries';

// which hostnames this deployment wants wallet buttons on.
//
// **the list is settled here and is never sent.** a hostname that travelled through a page would be
// a registration made on the operator's own Stripe account against whatever the page said — so it
// is the deployment's own address plus the sites its forms hold, and nothing else can name one.
// Stripe's page under Payments reads over it, and a form's sites save and the Register all sites
// press act over it (src/routes/_app.admin.payments.$processor.tsx, ./form-wallets.ts), which is why
// it is assembled once here: two derivations of "our hostnames" is a screen reporting one set and a
// press acting on another.
//
// the deployment's own address is first, read as `publishedOrigin` in ../auth/env.ts reads it, so
// the hostname registered is the one in a copied snippet and in a form's default site. it is on no
// form's stored list (`formInputValues` in ../forms/form-input.ts), and a form that holds
// it anyway is deduplicated by `walletHosts` below. the donation page a deployment serves is at its
// own address (AGENTS.md → Product surface), so it is a hostname a donor is shown a payment element
// on whether or not any form lists a site — and it is the one hostname no site removal
// can take away.
//
// hostnames and not origins. Stripe registers a hostname
// (https://docs.stripe.com/payments/payment-methods/pmd-registration), the sites are stored as
// origins, and `hostsOf` in `@better-giving/operator/origins` is the one reader that turns those
// into the other.
//
// nothing here reads the account or presses anything; that is ./wallet-domains.ts's.

/** the hostnames this deployment wants wallet buttons on, and which of them is its own address. */
export interface WalletHosts {
	/** the deployment's own hostname, where its donation page and campaigns are served. */
	readonly own: string;
	/**
	 * the own address first, then the host names of every form's sites without repeats, in the order
	 * `readFormSites` sorts their origins: by the whole origin, so an `http://` test address comes
	 * before the `https://` sites.
	 */
	readonly hosts: readonly string[];
}

/**
 * every hostname this deployment wants wallet buttons on, in the order a screen draws them.
 *
 * the own address is deduplicated rather than repeated: a form listing the address the
 * deployment answers on holds one hostname the account holds once, and a second line for it would
 * be a row a press could report as changed while nothing moved.
 */
export async function walletHosts(env: unknown, db: Db, requestUrl: string): Promise<WalletHosts> {
	const published = publishedOrigin(new URL(requestUrl), readPin(readAuthEnv(env)));
	const own = new URL(published).hostname;
	const listed = hostsOf(await readFormSites(db));
	return { own, hosts: [own, ...listed.filter((host) => host !== own)] };
}
