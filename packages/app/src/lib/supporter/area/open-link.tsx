import { useRef } from 'react';
import { Form } from 'react-router';

import { StateCard } from './cards';
import { longDay } from './copy';
import { INTENT, INTENTS } from './forms';
import { SupporterShell, type SupporterOrg } from './shell';

export type OpenLinkProps = {
	readonly org: SupporterOrg;
	/** what the link does: `confirm` submits a page, `sign_in` signs in. */
	readonly purpose: 'confirm' | 'sign_in';
	/** the link's token, posted back with the press. */
	readonly token: string;
	/** while the press is out. */
	readonly opening: boolean;
	/** the page a confirm link submits; null for a sign-in link or a page no longer waiting. */
	readonly page?: PublishedPage | null | undefined;
};

/** what a confirm link's page shows before it is sent. */
export type PublishedPage = { readonly title: string; readonly photo: string | null };

export function OpenLink({ org, purpose, token, opening, page = null }: OpenLinkProps) {
	const confirm = purpose === 'confirm';
	// the press posts its token once: a second post finds the token spent and is answered with the
	// expired screen. `opening` arrives a render late, so the press remembers the token it sent.
	const sent = useRef<string | null>(null);
	const press = (
		<Form
			method="post"
			onSubmit={(event) => {
				if (opening || sent.current === token) event.preventDefault();
				else sent.current = token;
			}}
		>
			<input type="hidden" name={INTENT} value={INTENTS.open} />
			<input type="hidden" name="token" value={token} />
			<button type="submit" className="ds-btn ds-btn-primary" aria-busy={opening || undefined}>
				{confirm ? 'Confirm and send for approval' : 'Continue'}
			</button>
		</Form>
	);
	return (
		<SupporterShell org={org}>
			{confirm ? (
				<section className="sa-narrow sa-confirm">
					<div>
						<h1 className="sa-h1-sm">Confirm your email</h1>
						<p>
							Confirm your email to send your campaign to {org.name} for approval. It stays hidden
							until they approve it.
						</p>
					</div>
					{page?.photo ? <img className="sa-photo-frame" src={page.photo} alt="" /> : null}
					{page ? <h2>{page.title}</h2> : null}
					{press}
					<p>You’ll be signed in and can see your status any time. No password needed.</p>
				</section>
			) : (
				<div className="sa-narrow">
					<StateCard heading="h1" title="Sign in" action={press}>
						Continue to see your gifts and campaigns.
					</StateCard>
				</div>
			)}
		</SupporterShell>
	);
}

/** a confirm link whose page can't be sent now: the page is kept until `deletedAt`. */
export function PublishClosed({
	org,
	held,
	deletedAt,
	signInHref,
	donateHref
}: {
	readonly org: SupporterOrg;
	/** ISO 8601: a time on the day the page is kept through while unpublished. */
	readonly deletedAt: string;
	readonly held: string;
	/** the way back to it by then, since the link itself runs out sooner. */
	readonly signInHref: string;
	/** the way on: the organisation's donation page. */
	readonly donateHref: string;
}) {
	return (
		<SupporterShell org={org}>
			<div className="sa-narrow">
				<StateCard
					heading="h1"
					title="You can’t send your campaign right now"
					action={
						<a className="ds-btn ds-btn-primary" href={donateHref}>
							Donate to {org.name}
						</a>
					}
				>
					{held} Your campaign is saved until {longDay(deletedAt)}. <a href={signInHref}>Sign in</a>{' '}
					to check your campaign.
				</StateCard>
			</div>
		</SupporterShell>
	);
}
