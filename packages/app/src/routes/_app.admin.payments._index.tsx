import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { href } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { PLEDGE_RAIL_WORDS } from '$lib/admin/payments/pledge-rail-page';
import { ServiceCard } from '$lib/admin/payments/service-card';
import { SiteWaysToGive } from '$lib/admin/payments/site-ways-to-give';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import { defineForm } from '$lib/forms/definition';
import { EVERY_WAY_TO_GIVE, withUndrawn } from '$lib/forms/giving-choice';
import {
	SITE_CHOICE_FORM_ID,
	SITE_CHOICE_INPUT,
	siteChoiceProblem,
	submittedChoice
} from '$lib/forms/giving-choice-input';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { readFormChoices } from '$lib/server/forms/queries';
import { readGivingChoice, saveGivingChoice } from '$lib/server/payments/giving-choice';
import { pledgeRailStanding, readPledgeRails } from '$lib/server/payments/pledge-rails';
import { readProcessorStandings } from '$lib/server/payments/processor-cards';
import { readSiteOffer } from '$lib/server/payments/site-offer';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.payments._index';

// Payments: a card for every service a gift can come through, set up or not, each opening that
// service's own page, and under them the order and frequencies donors are offered of what is set up.

const SCREEN_TITLE = 'Payments';

const NOT_HERE = 'Only whoever set up this site can open Payments.';

/** which methods donors get, their order, and how often a gift by each may be made, for the whole site. */
const CHOICE_FORM = defineForm({ id: SITE_CHOICE_FORM_ID, schema: SITE_CHOICE_INPUT });

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const db = context.get(database);
	const { env } = context.get(platform);
	const [processors, rails, offer, forms] = await Promise.all([
		readProcessorStandings(env, db, request.url),
		readPledgeRails(db),
		readSiteOffer(db, env, new URL(request.url).origin),
		readFormChoices(db)
	]);
	return {
		processors,
		stocks: pledgeRailStanding(rails.stock),
		ira: pledgeRailStanding(rails.ira_qcd),
		offer,
		forms
	};
}

/**
 * the site's payment methods, their order and how often each is taken, in one write. a choice that
 * would leave a form no way to take a gift is refused with the form it would stop.
 */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const submission = parseForm(await request.formData(), CHOICE_FORM);
	if (!submission.ok) return invalid(400, submission.reject());
	const db = context.get(database);
	const [saved, forms] = await Promise.all([readGivingChoice(db), readFormChoices(db)]);
	const submitted = submittedChoice(submission.value);
	const next = withUndrawn(saved ?? EVERY_WAY_TO_GIVE, submitted);
	const refused = siteChoiceProblem(saved, next, { forms, shown: submitted.shown });
	if (refused !== null) {
		return invalid(400, submission.reject({ fieldErrors: { ways_to_give: [refused] } }));
	}
	await saveGivingChoice(db, next);
	return { choice: 'saved' as const };
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

type Processor = Route.ComponentProps['loaderData']['processors'][number];

/** what each processor takes, in a fundraiser's words. */
const TAKES: Record<Processor['processor'], string> = {
	stripe: 'Cards, Apple Pay, Google Pay, bank account',
	paypal: 'PayPal and Venmo',
	chariot: 'Gifts from a donor-advised fund',
	nowpayments: 'Crypto'
};

/** what a set-up processor needs a person for, as its card's badge says it. */
const NEEDS: Record<Exclude<Processor['standing'], 'not_set_up' | null>, string> = {
	not_taking: 'Not taking gifts',
	notices_failing: 'Notices not arriving',
	unreadable: 'Couldn’t be checked',
	recurring_unset: 'Recurring not set up'
};

export default function Payments({ loaderData }: Route.ComponentProps) {
	const { processors, stocks, ira } = loaderData;
	return (
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			{processors.every(({ standing }) => standing === 'not_set_up') ? (
				<Banner tone="attention" word="Donation forms can’t take gifts yet">
					Set up Stripe, PayPal, Chariot or NOWPayments first.
				</Banner>
			) : null}
			{/* biome-ignore lint/a11y/noRedundantRoles: `ds-link-cards` takes the marker off, which stops a browser reporting this as a list. */}
			<ul role="list" className="ds-link-cards">
				{processors.map(({ processor, label, standing }) => (
					<li key={processor}>
						<ServiceCard
							to={href('/admin/payments/:processor', { processor })}
							service={processor}
							name={label}
							takes={TAKES[processor]}
							off={standing === 'not_set_up' ? PLEDGE_RAIL_WORDS.not_set_up : undefined}
							needs={standing === null || standing === 'not_set_up' ? undefined : NEEDS[standing]}
						/>
					</li>
				))}
				<li>
					<ServiceCard
						to={href('/admin/payments/stocks')}
						service="stocks"
						name="Stocks"
						takes="Shares sent to your brokerage account"
						off={stocks === 'on' ? undefined : PLEDGE_RAIL_WORDS[stocks]}
					/>
				</li>
				<li>
					<ServiceCard
						to={href('/admin/payments/ira')}
						service="ira"
						name="IRA (QCD)"
						takes="Checks from a donor’s IRA"
						off={ira === 'on' ? undefined : PLEDGE_RAIL_WORDS[ira]}
					/>
				</li>
			</ul>
			<SiteWaysToGive offer={loaderData.offer} forms={loaderData.forms} />
		</Column>
	);
}
