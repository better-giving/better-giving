import {
	CHARIOT_EVENT_CATEGORY,
	CHARIOT_WEBHOOK_PATH
} from '@better-giving/operator/chariot/webhook-subscription';
import type { Tone } from '@better-giving/operator/components/closed-sets';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeChip, CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { Disclosure } from '@better-giving/operator/components/data/Disclosure';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { Column, Section } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { StatusLedger, StatusLine } from '@better-giving/operator/components/status/StatusLine';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { envLine, RECREATE_APP, setupWebhookCommand } from '@better-giving/operator/deploy-split';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import {
	STRIPE_WEBHOOK_PATH,
	SUBSCRIBED_EVENT_TYPES
} from '@better-giving/operator/stripe/webhook-endpoint';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { data, useFetcher } from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { HostedPayments } from '$lib/admin/payments/hosted-payments';
import { PledgeRails } from '$lib/admin/payments/pledge-rails';
import { savedSection } from '$lib/admin/saved-section';
import { screenTitle } from '$lib/admin/screen-title';
import { WRITE_FAILED } from '$lib/admin/settings/settings-card';
import { formPress } from '$lib/admin/unreached';
import { resultFor, whichForm } from '$lib/admin/use-admin-form';
import { defineForm, type FormRejection } from '$lib/forms/definition';
import {
	HOSTED_FREQUENCIES,
	HOSTED_PAYMENT_METHODS,
	HOSTED_PAYMENTS_FORM_ID,
	HOSTED_PAYMENTS_INPUT,
	NO_FREQUENCY,
	NO_PAYMENT_METHOD
} from '$lib/payments/hosted-payments-form';
import {
	DISABLE_RAIL_INPUT,
	IRA_QCD_RAIL_INPUT,
	PLEDGE_RAIL_FORMS,
	STOCK_RAIL_INPUT
} from '$lib/payments/pledge-rail-forms';
import { STAFF_USER_ID } from '$lib/server/auth';
import { readConfigEnv } from '$lib/server/config/env';
import { chargingProcessors } from '$lib/server/config/readiness';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import type { PledgeMethod } from '$lib/server/db/schema';
import { notFound } from '$lib/server/db/load-failure';
import { refreshTickersIfStale } from '$lib/server/donations/ticker-refresh';
import { createEmailProvider } from '$lib/server/email/factory';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { hostedFrequenciesDrawn, hostedMethodsDrawn } from '$lib/server/forms/offered-rails';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { readGivingChoice, saveGivingChoice } from '$lib/server/payments/giving-choice';
import {
	disablePledgeRail,
	enablePledgeRail,
	readPledgeRails
} from '$lib/server/payments/pledge-rails';
import { readPaymentsScreen } from '$lib/server/payments/processor-cards';
import {
	PROCESSOR_LABELS,
	PROCESSOR_NAMES,
	takesRepeatingGifts
} from '$lib/server/payments/provider';
import { setUpRecurringGifts } from '$lib/server/payments/recurring-provision';
import { levelWalletDomains } from '$lib/server/payments/wallet-domains';
import { walletHosts } from '$lib/server/payments/wallet-hosts';
import { readSponsorStanding } from '$lib/server/sponsor/readiness';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.payments';

const SCREEN_TITLE = 'Payments';

const SCREEN = '/admin/payments';

const NOT_HERE =
	`No page at ${SCREEN} for a member’s session. Where each payment processor stands is the ` +
	'deployer’s: sign in with `ADMIN_PASSWORD` at /login.';

/** the two presses, as the literals a body names itself with. */
const RECURRING_FORM_ID = 'payments-recurring';
const WALLETS_FORM_ID = 'payments-wallets';
const SCREEN_FORMS = [
	RECURRING_FORM_ID,
	WALLETS_FORM_ID,
	PLEDGE_RAIL_FORMS.stock,
	PLEDGE_RAIL_FORMS.stockOff,
	PLEDGE_RAIL_FORMS.iraQcd,
	PLEDGE_RAIL_FORMS.iraQcdOff,
	HOSTED_PAYMENTS_FORM_ID
] as const;

/** the section a hosted site's Save names on the redirect it lands from ($lib/admin/saved-section.ts). */
const HOSTED_SECTION = 'hosted';

/** Save on a hosted site, stated as $lib/admin/payments/hosted-payments.tsx states it. */
const HOSTED_FORM = defineForm({ id: HOSTED_PAYMENTS_FORM_ID, schema: HOSTED_PAYMENTS_INPUT });

const STOCK_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.stock, schema: STOCK_RAIL_INPUT });
const IRA_QCD_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.iraQcd, schema: IRA_QCD_RAIL_INPUT });
const STOCK_OFF_FORM = defineForm({ id: PLEDGE_RAIL_FORMS.stockOff, schema: DISABLE_RAIL_INPUT });
const IRA_QCD_OFF_FORM = defineForm({
	id: PLEDGE_RAIL_FORMS.iraQcdOff,
	schema: DISABLE_RAIL_INPUT
});

/**
 * Set up recurring gifts, on the one account its card is about. the name is checked against the
 * processors that take repeating gifts in the action, where that list is.
 */
const RECURRING_FORM = defineForm({
	id: RECURRING_FORM_ID,
	schema: z.object({ processor: z.string({ error: 'required' }) })
});

/**
 * Register all sites, which states nothing: the hostnames are this request's own address and the
 * deployment's `site` rows, never a value a body could name ($lib/server/payments/wallet-hosts.ts).
 */
const WALLETS_FORM = defineForm({ id: WALLETS_FORM_ID, schema: z.object({}) });

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const db = context.get(database);
	const [screen, rails] = await Promise.all([
		readPaymentsScreen(context.get(platform).env, db, request.url),
		readPledgeRails(db)
	]);
	// a hosted site sets up no pledge rail: its config serves none and the pledge presses answer it
	// not-found ($lib/server/forms/published-config.ts), so it reads past `rails`.
	if (screen.sponsored) {
		const [standing, choice, landed] = await Promise.all([
			readSponsorStanding(db),
			readGivingChoice(db),
			// the save that just redirected here, taken: read and cleared on this one response.
			takeFlash(request, SAVED_FLASH)
		]);
		// a switch is on where the saved choice names it, and every one is where none is saved.
		return data(
			{
				...screen,
				sponsored: true as const,
				hosted: {
					paymentMethods: hostedMethodsDrawn(standing).map((method) => ({
						method,
						on: choice?.paymentMethods.includes(method) ?? true
					})),
					frequencies: hostedFrequenciesDrawn(standing).map((frequency) => ({
						frequency,
						on: choice?.frequencies.includes(frequency) ?? true
					})),
					landed: savedSection(landed?.marker ?? null, [HOSTED_SECTION]) !== null
				}
			},
			// a `Set-Cookie` from a loader is sent without this route exporting `headers`.
			landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } }
		);
	}
	// keyed by the boxes the Save form names, so each seeds its box as it stands; a detail never
	// saved crosses as a blank box.
	const { stock, ira_qcd } = rails;
	return {
		...screen,
		sponsored: false as const,
		pledgeRails: {
			stock: {
				enabled: stock.enabled,
				details: {
					brokerage_name: stock.details.brokerageName ?? '',
					dtc_number: stock.details.dtcNumber ?? '',
					account_number: stock.details.accountNumber ?? '',
					account_name: stock.details.accountName ?? ''
				}
			},
			ira_qcd: {
				enabled: ira_qcd.enabled,
				details: {
					payee_name: ira_qcd.details.payeeName ?? '',
					mailing_address: ira_qcd.details.mailingAddress ?? ''
				}
			}
		}
	};
}

/**
 * every press in `SCREEN_FORMS`. **the request body is read exactly once, here** — and not at all
 * for a member, who is answered before it.
 */
export async function action(args: Route.ActionArgs) {
	if (args.context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const body = await args.request.formData();
	switch (submittedForm(body, SCREEN_FORMS)) {
		case RECURRING_FORM_ID:
			return setUpRecurring(args, body);
		case WALLETS_FORM_ID:
			return registerSites(args, body);
		case PLEDGE_RAIL_FORMS.stock:
			return saveStock(args, body);
		case PLEDGE_RAIL_FORMS.iraQcd:
			return saveIraQcd(args, body);
		case PLEDGE_RAIL_FORMS.stockOff:
			return disable(args, parseForm(body, STOCK_OFF_FORM), 'stock');
		case PLEDGE_RAIL_FORMS.iraQcdOff:
			return disable(args, parseForm(body, IRA_QCD_OFF_FORM), 'ira_qcd');
		case HOSTED_PAYMENTS_FORM_ID:
			return saveHosted(args, body);
	}

	// the arms are declared inside the action because react router strips the `action` export from
	// the browser bundle and nothing else: a module-scope helper reaching `$lib/server/**` would ship
	// it (../routes.spec.ts holds that over the module graph).

	/** whether the sponsor takes this site's gifts, which decides which presses the screen draws. */
	function sponsored(context: Route.ActionArgs['context']): boolean {
		return chargingProcessors(readConfigEnv(context.get(platform).env)).includes('sponsor');
	}

	/**
	 * the item repeating gifts are collected against, put on the named account. a refusal from the
	 * processor is a 500 carrying its sentence: no value the press could send fixes it.
	 */
	async function setUpRecurring({ context }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, RECURRING_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const processor = PROCESSOR_NAMES.find((name) => name === submission.value.processor);
		if (processor === undefined || !takesRepeatingGifts(processor)) {
			return invalid(
				400,
				submission.reject({
					fieldErrors: { processor: ['names no processor that takes repeating gifts'] }
				})
			);
		}

		const provider = createPaymentProviders(context.get(platform).env).for(processor);
		const recurring = {
			label: PROCESSOR_LABELS[processor],
			...(await setUpRecurringGifts(provider))
		};
		if (recurring.outcome === 'failed') return invalid(500, submission.reject(), { recurring });
		return { recurring };
	}

	/**
	 * this address and every listed site registered on the Stripe account, one hostname's failure
	 * stopping no other (`levelWalletDomains` in $lib/server/payments/wallet-domains.ts). the account
	 * read that opens the press is the one failure of the whole request.
	 */
	async function registerSites({ context, request }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, WALLETS_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const asked = await walletHosts(context.get(database), request.url);
		const stripe = createPaymentProviders(context.get(platform).env).for('stripe');
		const levelled = await levelWalletDomains(stripe, asked.hosts);
		if (levelled.state === 'unreadable') {
			return invalid(500, submission.reject(), {
				wallets: { state: 'unreadable' as const, detail: levelled.detail }
			});
		}
		const failed = levelled.hosts.flatMap((host) =>
			host.detail === null ? [] : [{ host: host.standing.host, detail: host.detail }]
		);
		return { wallets: { state: 'levelled' as const, failed } };
	}

	/**
	 * Save on the Stocks card: every box filled turns the rail on with those details, replacing what
	 * was saved; any box blank or missing saves nothing and flags each such box at once. a deployment
	 * with no ticker list, or one gone a day without a change, fetches it after the answer, and a
	 * failure there is the operator's alert, never this press's. answered not-found on a hosted site,
	 * which sets up no pledge rail, as are the other three pledge presses.
	 */
	async function saveStock({ context }: Route.ActionArgs, body: FormData) {
		if (sponsored(context)) notFound(NOT_HERE);
		const submission = parseForm(body, STOCK_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const { brokerage_name, dtc_number, account_number, account_name } = submission.value;
		const db = context.get(database);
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
		return { pledgeRail: { rail: 'stock' as const, outcome: 'saved' as const } };
	}

	/** Save on the IRA (QCD) card, on `saveStock`'s terms. */
	async function saveIraQcd({ context }: Route.ActionArgs, body: FormData) {
		if (sponsored(context)) notFound(NOT_HERE);
		const submission = parseForm(body, IRA_QCD_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const { payee_name, mailing_address } = submission.value;
		await enablePledgeRail(context.get(database), {
			rail: 'ira_qcd',
			details: { payeeName: payee_name, mailingAddress: mailing_address }
		});
		return { pledgeRail: { rail: 'ira_qcd' as const, outcome: 'saved' as const } };
	}

	/** Disable: the rail off, its details kept, and its waiting pledges left on Gifts. */
	async function disable(
		{ context }: Route.ActionArgs,
		submission: ReturnType<typeof parseForm<typeof DISABLE_RAIL_INPUT>>,
		rail: PledgeMethod
	) {
		if (sponsored(context)) notFound(NOT_HERE);
		if (!submission.ok) return invalid(400, submission.reject());
		await disablePledgeRail(context.get(database), rail);
		return { pledgeRail: { rail, outcome: 'disabled' as const } };
	}

	/**
	 * Save on a hosted site: the payment methods and cadences donors may pick. a switch the screen
	 * did not draw keeps what was saved for it, on where nothing was, so a method or cadence the
	 * sponsor offers later arrives on rather than silently off. answered not-found where the sponsor
	 * does not take this site's gifts, which is the one deployment the screen draws the switches on.
	 */
	async function saveHosted({ context, request }: Route.ActionArgs, body: FormData) {
		if (!sponsored(context)) notFound(NOT_HERE);
		const submission = parseForm(body, HOSTED_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const db = context.get(database);
		const [standing, saved] = await Promise.all([readSponsorStanding(db), readGivingChoice(db)]);
		const drawn = hostedMethodsDrawn(standing);
		const asked = submission.value.payment_methods;
		if (!drawn.some((method) => asked.includes(method))) {
			return invalid(
				400,
				submission.reject({ fieldErrors: { payment_methods: [NO_PAYMENT_METHOD] } })
			);
		}
		const drawnCadences = hostedFrequenciesDrawn(standing);
		const askedCadences = submission.value.frequencies;
		if (!drawnCadences.some((cadence) => askedCadences.includes(cadence))) {
			return invalid(400, submission.reject({ fieldErrors: { frequencies: [NO_FREQUENCY] } }));
		}
		const paymentMethods = HOSTED_PAYMENT_METHODS.filter((method) =>
			drawn.includes(method)
				? asked.includes(method)
				: (saved?.paymentMethods.includes(method) ?? true)
		);
		const frequencies = HOSTED_FREQUENCIES.filter((cadence) =>
			drawnCadences.includes(cadence)
				? askedCadences.includes(cadence)
				: (saved?.frequencies.includes(cadence) ?? true)
		);

		try {
			await saveGivingChoice(db, { paymentMethods, frequencies });
		} catch (e) {
			console.error('saving the hosted payment choices failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}
		return redirectWithFlash(request, SAVED_FLASH, SCREEN, HOSTED_SECTION);
	}
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function Payments({ loaderData, actionData }: Route.ComponentProps) {
	if (loaderData.sponsored) {
		return (
			<>
				<ScreenHeading title={SCREEN_TITLE} />
				<HostedPayments {...loaderData.hosted} actionData={actionData} />
			</>
		);
	}
	const { cards, others } = loaderData;
	return (
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			{cards.length === 0 ? <NoProcessor /> : null}
			{cards.map((card) => (
				<ProcessorCard key={card.processor} card={card} />
			))}
			<PledgeRails rails={loaderData.pledgeRails} />
			{others.length === 0 ? null : <NotSetUp others={others} />}
		</Column>
	);
}

type LoaderData = Route.ComponentProps['loaderData'];
type Card = LoaderData['cards'][number];
type Processor = Card['processor'];

/**
 * what each processor takes, in a fundraiser's words: the line under a card that draws no ledger
 * of its own, and the line under its name on the not-set-up card.
 */
const TAKES: Record<Processor, string> = {
	stripe: 'Cards, Apple Pay, Google Pay, bank transfer',
	paypal: 'PayPal and Venmo',
	chariot: 'Gifts from a donor-advised fund',
	nowpayments: 'Crypto',
	// nothing draws this: a sponsored site draws `HostedPayments` and no processor card.
	sponsor: 'Better Giving takes your gifts and pays them out.'
};

/** where DEPLOY.md says how a processor's keys go into `.env`. */
const HOW_TO_ADD = 'https://github.com/better-giving/better-giving/blob/main/DEPLOY.md#payments';

/**
 * what a rail's standing is called and how loudly it is said: named for approval and never for a
 * rail working, since an approved rail can still fail a gift on its amount or currency
 * ($lib/server/payments/rail-chargeability.ts).
 */
const STANDING: Record<
	NonNullable<Card['rails']>[number]['standing'],
	{ word: string; tone: Tone }
> = {
	approved: { word: 'Approved', tone: 'done' },
	in_review: { word: 'Being reviewed', tone: 'note' },
	not_approved: { word: 'Not usable yet', tone: 'attention' },
	never_requested: { word: 'Not asked for', tone: 'attention' },
	switched_off: { word: 'Switched off', tone: 'attention' },
	account_cannot_charge: { word: 'Blocked', tone: 'blocker' }
};

/** the server half of a notices banner, for a processor `scripts/setup-webhook.ts` registers. */
const scripted = (processor: Parameters<typeof setupWebhookCommand>[0]) => ({
	says: 'Run this, put the line it prints in `.env`, and recreate the app:',
	commands: [setupWebhookCommand(processor), RECREATE_APP]
});

type ServerStepsProps = { readonly says: string; readonly commands: readonly string[] };

/** where Stripe's dashboard keeps an endpoint's signing secret. */
const STRIPE_SECRET_AT =
	'Stripe’s dashboard lists an endpoint for this address under Workbench → Webhooks';

/**
 * Stripe's server steps, by whether its account lists an endpoint at this address. a re-run of the
 * script replaces the endpoint (`rerun` in $lib/server/payments/webhook-setup.ts), and a deleted
 * endpoint's queued deliveries are never retried, so an endpoint that is there is kept and its
 * secret revealed.
 */
const STRIPE_STEPS: Record<'listed' | 'none' | 'unknown', ServerStepsProps> = {
	listed: {
		says: `${STRIPE_SECRET_AT}. Keep it: switch it on there if it is off, reveal its signing secret, put it in \`.env\` as \`${envLine('STRIPE_WEBHOOK_SECRET')}\`, then recreate the app:`,
		commands: [RECREATE_APP]
	},
	none: scripted('stripe'),
	unknown: {
		says: `If ${STRIPE_SECRET_AT}, keep it: reveal its signing secret, put it in \`.env\` as \`${envLine('STRIPE_WEBHOOK_SECRET')}\`, then recreate the app. Only if none is listed, run the first command below, put the line it prints in \`.env\`, then recreate the app:`,
		commands: [setupWebhookCommand('stripe'), RECREATE_APP]
	}
};

/**
 * the server half of each processor's notices banner. NOWPayments has no listener to register: its
 * IPN secret is generated in its own dashboard.
 */
function noticesSteps(card: Card): ServerStepsProps {
	switch (card.processor) {
		case 'stripe':
			return STRIPE_STEPS[
				card.endpointListed === null ? 'unknown' : card.endpointListed ? 'listed' : 'none'
			];
		case 'paypal':
		case 'chariot':
			return scripted(card.processor);
		case 'nowpayments':
			return {
				says: `Generate an IPN secret under Payment Settings in your NOWPayments dashboard and put it in \`.env\` as \`${envLine('NOWPAYMENTS_IPN_SECRET')}\`. NOWPayments shows it once, and generating a new one replaces the old. Then recreate the app:`,
				commands: [RECREATE_APP]
			};
		// no sponsor card is drawn (`HostedPayments` stands in for the screen); provisioning sets the secret.
		case 'sponsor':
			return {
				says: `Ask Better Giving for this site’s events secret and put it in \`.env\` as \`${envLine('SPONSOR_EVENTS_SECRET')}\`, then recreate the app:`,
				commands: [RECREATE_APP]
			};
	}
}

/**
 * what unset notices cost, on every processor. a processor missing its notice value is not served
 * (`settlementReady` in $lib/server/payments/factory.ts), so no donor is charged.
 */
function unsetNotices(label: string): string {
	return `Donation forms stay offline until ${label} can tell this site about payments. No donor can give through ${label} yet.`;
}

/** unset notices are not served, so the header says gifts are not taken. every other standing is set up. */
function cardHeader(notices: Card['notices']): { readonly word: string; readonly tone: Tone } {
	return notices === 'unset'
		? { word: 'Not taking gifts', tone: 'attention' }
		: { word: 'Set up', tone: 'done' };
}

/** where each processor that keeps an endpoint reports to this site, and what it reports. */
const WEBHOOKS: Partial<Record<Processor, { path: string; events: readonly string[] }>> = {
	stripe: { path: STRIPE_WEBHOOK_PATH, events: SUBSCRIBED_EVENT_TYPES },
	chariot: { path: CHARIOT_WEBHOOK_PATH, events: [CHARIOT_EVENT_CATEGORY] }
};

/** the two cadences a donor may repeat a gift at. both stand on the one item, so on one standing. */
const CADENCES = ['Monthly', 'Yearly'] as const;

/**
 * the one banner a deployment with no processor gets, in two parts for two readers: the staff
 * sentence, and under it the steps for whoever runs the server, since no box here sets a key.
 */
function NoProcessor() {
	return (
		<Banner
			word="No payment processor is set up"
			body={
				<ServerSteps
					says="Add one processor’s keys to `.env` (DEPLOY.md, Payments), register its payment notices, put the line that prints in `.env`, and recreate the app:"
					commands={[setupWebhookCommand('stripe'), RECREATE_APP]}
				/>
			}
		>
			No donation form can go live until one is. Ask whoever set up this site to add one. The steps
			below are for them.
		</Banner>
	);
}

/** the part of a banner for whoever runs the server: what to do, then each command to copy. */
function ServerSteps({ says, commands }: ServerStepsProps) {
	return (
		<>
			<h3 className="adm-banner__head">For whoever runs the server</h3>
			<p>
				<MarkedText text={says} />
			</p>
			{commands.map((command) => (
				<CodeSlab key={command} oneline content={command} copyable copyLabel="Copy the command" />
			))}
		</>
	);
}

function NotSetUp({ others }: { readonly others: LoaderData['others'] }) {
	return (
		<Section card>
			<h2>Not set up</h2>
			<StatusLedger>
				{others.map((other) => (
					<StatusLine
						key={other.processor}
						labelAs="span"
						label={other.label}
						tone="note"
						mark="circle-dashed"
						note={TAKES[other.processor]}
					/>
				))}
			</StatusLedger>
			<p>
				<a href={HOW_TO_ADD}>How to add one</a>
			</p>
		</Section>
	);
}

/** one processor's card, each reading under its own heading in the order a donor meets them. */
function ProcessorCard({ card }: { readonly card: Card }) {
	const header = cardHeader(card.notices);
	return (
		<Section card>
			<div className="adm-record__head">
				<h2>{card.label}</h2>
				<StatusWord tone={header.tone}>{header.word}</StatusWord>
			</div>
			{card.rails === null && card.wallets === null ? (
				<p className="adm-hint">{TAKES[card.processor]}</p>
			) : null}
			{card.unreadable === null ? null : (
				<Unreadable label={card.label} unreadable={card.unreadable} />
			)}
			<DonationMethods card={card} />
			<PaymentNotices card={card} />
			<RecurringDonations card={card} />
			<CharityRate approved={card.charityRate} />
			<Webhooks card={card} />
		</Section>
	);
}

/**
 * the reads the card lost, said once rather than as a row in each: they go through one port with
 * one set of keys, so several failing is one fact. the port's sentence names the value to fix.
 */
function Unreadable({
	label,
	unreadable
}: {
	readonly label: string;
	readonly unreadable: NonNullable<Card['unreadable']>;
}) {
	return (
		<div className="adm-stack">
			<FieldMessage>
				This deployment couldn’t read your {label} account, so it can’t say{' '}
				{unreadable.says.join(' or ')}.
			</FieldMessage>
			<p className="adm-prose">
				<MarkedText text={unreadable.detail} />
			</p>
		</div>
	);
}

/** what the Register all sites press answers, or the refusal of a press that never reached it. */
type WalletsAnswer = {
	readonly form?: FormRejection;
	readonly wallets?:
		| { readonly state: 'levelled'; readonly failed: readonly { host: string; detail: string }[] }
		| { readonly state: 'unreadable'; readonly detail: string };
};

/**
 * the ledger of ways a donor may give on this account, the wallet buttons last, and the press that
 * registers this site's addresses where they are not drawn on all of them.
 */
function DonationMethods({ card }: { readonly card: Card }) {
	const walletsRow = `${useId()}-wallets`;
	const fetcher = useFetcher<WalletsAnswer>();
	const busy = fetcher.state !== 'idle';
	const pressable = card.wallets === 'not_everywhere';
	useFocusWhenGone(pressable, walletsRow);

	if (card.rails === null && card.wallets === null) return null;
	return (
		<div className="adm-named">
			<h3>Donation methods</h3>
			<StatusLedger aligned>
				{(card.rails ?? []).map((row) => (
					<StatusLine
						key={row.rail}
						labelAs="span"
						label={row.label}
						word={STANDING[row.standing].word}
						wordOnMark={STANDING[row.standing].tone === 'done'}
						tone={STANDING[row.standing].tone}
						note={row.note === null ? undefined : <MarkedText text={row.note} />}
					/>
				))}
				{card.wallets === null ? null : (
					<StatusLine
						id={walletsRow}
						labelAs="span"
						label="Wallet buttons"
						word={pressable ? 'Not showing everywhere' : 'Showing'}
						wordOnMark={!pressable}
						tone={pressable ? 'attention' : 'done'}
						note={
							pressable
								? 'Apple Pay and Google Pay show only on sites registered with Stripe.'
								: undefined
						}
					/>
				)}
			</StatusLedger>
			{pressable ? (
				<fetcher.Form method="post">
					<input {...whichForm(WALLETS_FORM.id)} />
					<div className="adm-actions">
						<HeldButton busy={busy} size="sm">
							Register all sites
						</HeldButton>
					</div>
				</fetcher.Form>
			) : null}
			{busy ? null : <WalletsOutcome answer={fetcher.data} />}
		</div>
	);
}

/**
 * what the last Register all sites press could not do. a press that registered everything says
 * nothing here: the Wallet buttons row it redraws is the answer.
 */
function WalletsOutcome({ answer }: { readonly answer: WalletsAnswer | undefined }) {
	const unreached = resultFor(WALLETS_FORM, answer)?.error?.['']?.[0];
	if (unreached !== undefined) return <FieldMessage>{unreached}</FieldMessage>;
	const wallets = answer?.wallets;
	if (wallets === undefined) return null;
	if (wallets.state === 'unreadable') {
		return (
			<>
				<FieldMessage>
					This deployment couldn’t read your Stripe account, so no site was registered for wallet
					buttons.
				</FieldMessage>
				<p className="adm-prose">
					<MarkedText text={wallets.detail} />
				</p>
			</>
		);
	}
	// one site's failure stops no other, so each is reported against its own name.
	return wallets.failed.map((one) => (
		<FieldMessage key={one.host}>
			<CodeChip>{one.host}</CodeChip> <MarkedText text={one.detail} />
		</FieldMessage>
	));
}

/**
 * whether the processor tells this site a gift was paid: a line where it does, and where it does
 * not a banner saying what that costs and, for whoever runs the server, what puts it right.
 */
function PaymentNotices({ card }: { readonly card: Card }) {
	if (card.notices === null) return null;
	const steps = noticesSteps(card);
	return (
		<div className="adm-named">
			<h3>Payment notices</h3>
			{card.notices === 'working' ? (
				<StatusLedger>
					<StatusLine
						labelAs="span"
						label="Payment notices"
						word="Working"
						wordOnMark
						tone="done"
						note={`${card.label} tells this site each time a gift is paid.`}
					/>
				</StatusLedger>
			) : card.notices === 'unconfirmed' ? (
				<StatusLedger>
					<StatusLine
						labelAs="span"
						label="Payment notices"
						word="Not confirmed yet"
						tone="note"
						note={`The IPN secret is set. It’s confirmed the first time ${card.label} tells this site a crypto gift was paid within half an hour of the donor starting it.`}
					/>
				</StatusLedger>
			) : (
				<Banner
					tone="attention"
					word={
						card.notices === 'unset'
							? 'Payment notices aren’t set up'
							: 'Payment notices are not arriving'
					}
					body={<ServerSteps says={steps.says} commands={steps.commands} />}
				>
					{card.notices === 'unset'
						? `${unsetNotices(card.label)} Ask whoever set up this site to set it up. The steps below are for them.`
						: `Donors are being charged, but their gifts stay pending here until ${card.label} confirms them. Ask whoever set up this site to fix it. The steps below are for them.`}
				</Banner>
			)}
		</div>
	);
}

/** what the Set up recurring gifts press answers, or the refusal of a press that never reached it. */
type RecurringAnswer = {
	readonly form?: FormRejection;
	readonly recurring?: {
		readonly label: string;
		readonly outcome: 'set_up' | 'already_set_up' | 'failed';
		readonly detail: string | null;
	};
};

/**
 * where this account stands on gifts that repeat, one line per cadence, and the press that puts the
 * one item they are collected against on the account where it is missing.
 */
function RecurringDonations({ card }: { readonly card: Card }) {
	const firstLine = `${useId()}-monthly`;
	const fetcher = useFetcher<RecurringAnswer>();
	const busy = fetcher.state !== 'idle';
	const absent = card.recurring === 'absent';
	useFocusWhenGone(absent, firstLine);

	if (card.recurring === null) return null;
	const standing = RECURRING[card.recurring];
	const answer = busy ? undefined : fetcher.data;
	const unreached = resultFor(RECURRING_FORM, answer)?.error?.['']?.[0];
	const report = answer?.recurring;
	return (
		<div className="adm-named">
			<h3>Recurring donations</h3>
			<StatusLedger>
				{CADENCES.map((cadence, at) => (
					<StatusLine
						key={cadence}
						id={at === 0 ? firstLine : undefined}
						labelAs="span"
						label={cadence}
						word={standing.word}
						wordOnMark={standing.tone === 'done'}
						tone={standing.tone}
					/>
				))}
			</StatusLedger>
			{card.recurring === 'archived' ? (
				<p className="adm-prose">
					Recurring gifts are collected against one item on your account, and it has to exist before
					the first one is. Yours is archived, so nothing can be collected against it. Unarchive it
					in the {card.label} dashboard, under Product catalog.
				</p>
			) : null}
			{absent ? (
				<>
					<p className="adm-prose">
						Donors can give once only until this is set up. It adds the one item repeating gifts are
						collected against to your {card.label} account.
					</p>
					<fetcher.Form method="post">
						<input {...whichForm(RECURRING_FORM.id)} />
						<input type="hidden" name="processor" value={card.processor} />
						<div className="adm-actions">
							<HeldButton busy={busy}>Set up recurring gifts</HeldButton>
						</div>
					</fetcher.Form>
				</>
			) : null}
			{/* mounted in every state, so the sentence arriving in it is a change a reader is told. */}
			<p className="adm-hint" role="status">
				{report?.outcome === 'set_up'
					? `Your ${report.label} account can now collect gifts that repeat.`
					: report?.outcome === 'already_set_up'
						? `Your ${report.label} account already had this, so nothing was changed.`
						: null}
			</p>
			{unreached !== undefined ? <FieldMessage>{unreached}</FieldMessage> : null}
			{report?.outcome === 'failed' ? (
				<>
					<FieldMessage>
						This deployment could not set it up on your {report.label} account, and nothing was
						changed.
					</FieldMessage>
					{report.detail === null ? null : (
						<p className="adm-prose">
							<MarkedText text={report.detail} />
						</p>
					)}
				</>
			) : null}
		</div>
	);
}

/** what each standing of the repeating-gift item is called on both cadence lines. */
const RECURRING: Record<NonNullable<Card['recurring']>, { word: string; tone: Tone }> = {
	ready: { word: 'Set up', tone: 'done' },
	absent: { word: 'Not set up', tone: 'attention' },
	archived: { word: 'Archived', tone: 'attention' }
};

/** which of PayPal's two fee tables a donor covering the fee is quoted from. */
function CharityRate({ approved }: { readonly approved: boolean | null }) {
	if (approved === null) return null;
	return (
		<div className="adm-named">
			<h3>Charity rate</h3>
			<StatusLedger>
				{approved ? (
					<StatusLine
						labelAs="span"
						label="Approved by PayPal"
						word="Approved"
						wordOnMark
						tone="done"
						note="A donor covering the fee is quoted PayPal’s charity rate."
					/>
				) : (
					<StatusLine
						labelAs="span"
						label="Standard rate"
						tone="note"
						note={
							<MarkedText text="A donor covering the fee is quoted PayPal’s standard rate. Once PayPal approves this organisation for its charity rate, ask whoever set up this site to set `PAYPAL_CHARITY_RATE_APPROVED` to `true` in `.env` and recreate the app." />
						}
					/>
				)}
			</StatusLedger>
		</div>
	);
}

/**
 * what the processor reports to this site, and at which path. drawn once the value that verifies a
 * notice is in `.env`; the count is the label and the events are opened on demand.
 */
function Webhooks({ card }: { readonly card: Card }) {
	const events = `${useId()}-webhook-events`;
	const hook = WEBHOOKS[card.processor];
	if (hook === undefined || card.notices === 'unset') return null;
	const many = hook.events.length > 1;
	const list = (
		// biome-ignore lint/a11y/noRedundantRoles: base.css takes the marker off every list and `.adm-list` stands its items in a grid, and either stops a browser reporting this as a list.
		<ul role="list" aria-labelledby={events} className="adm-list">
			{hook.events.map((event) => (
				<li key={event}>
					<CodeChip>{event}</CodeChip>
				</li>
			))}
		</ul>
	);
	return (
		<div className="adm-named">
			<h3>Webhooks</h3>
			<p className="adm-prose" id={many ? undefined : events}>
				{card.label} reports {many ? 'these events' : 'this event'} to this site, at{' '}
				<InlineCode>{hook.path}</InlineCode>.
			</p>
			{many ? (
				<Disclosure summary={<span id={events}>{hook.events.length} events</span>}>
					{list}
				</Disclosure>
			) : (
				list
			)}
		</div>
	);
}

/**
 * a press held with `aria-disabled` and turned away in its own handler while its request is out,
 * never closed by `disabled`, which would drop the focus standing on it.
 */
function HeldButton({
	busy,
	size,
	children
}: {
	readonly busy: boolean;
	readonly size?: 'sm';
	readonly children: ReactNode;
}) {
	return (
		<Button
			type="submit"
			{...(size === undefined ? {} : { size })}
			aria-busy={busy || undefined}
			aria-disabled={busy || undefined}
			onClick={(event) => {
				if (busy) event.preventDefault();
			}}
		>
			{children}
		</Button>
	);
}

/**
 * focus moved to `target` on the render a press's own control goes away — its answer redrew the
 * line it was about — where the reader was left on the document. keyed on the control going, so a
 * page opened on that state takes no focus.
 */
function useFocusWhenGone(present: boolean, target: string) {
	const was = useRef(present);
	useEffect(() => {
		const went = was.current && !present;
		was.current = present;
		if (!went) return;
		const active = document.activeElement;
		if (active === null || active === document.body) document.getElementById(target)?.focus();
	}, [present, target]);
}
