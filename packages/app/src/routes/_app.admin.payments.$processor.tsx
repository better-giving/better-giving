import {
	CHARIOT_EVENT_CATEGORY,
	CHARIOT_WEBHOOK_PATH
} from '@better-giving/operator/chariot/webhook-subscription';
import type { Tone } from '@better-giving/operator/components/closed-sets';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeChip, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { Disclosure } from '@better-giving/operator/components/data/Disclosure';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { StatusLedger, StatusLine } from '@better-giving/operator/components/status/StatusLine';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import {
	STRIPE_WEBHOOK_PATH,
	SUBSCRIBED_EVENT_TYPES
} from '@better-giving/operator/stripe/webhook-endpoint';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { href, useFetcher } from 'react-router';
import { z } from 'zod';
import { type CrumbHandle, ScreenHeading } from '$lib/admin/crumbs';
import { ExtLink } from '$lib/admin/ext-link';
import { SetupSteps } from '$lib/admin/payments/setup-steps';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import { resultFor, whichForm } from '$lib/admin/use-admin-form';
import { configurationDocUrl } from '$lib/deployment-wording';
import { defineForm, type FormRejection } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { forgetCadences } from '$lib/server/forms/cadence-cache';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { type ProcessorCard, readProcessorCard } from '$lib/server/payments/processor-cards';
import {
	PROCESSOR_LABELS,
	PROCESSOR_NAMES,
	type ProcessorName,
	takesRepeatingGifts
} from '$lib/server/payments/provider';
import { setUpRecurringGifts } from '$lib/server/payments/recurring-provision';
import { levelWalletDomains } from '$lib/server/payments/wallet-domains';
import { walletHosts } from '$lib/server/payments/wallet-hosts';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.payments.$processor';

// one payment processor's page, opened from its card on ./_app.admin.payments._index.tsx: where it
// stands on this deployment and the presses that put it right, or, while its keys are not in `.env`,
// a link to its setup guide.

const NOT_HERE = 'Only whoever set up this site can open Payments.';

const RECURRING_FORM_ID = 'payments-recurring';
const WALLETS_FORM_ID = 'payments-wallets';
const SCREEN_FORMS = [RECURRING_FORM_ID, WALLETS_FORM_ID] as const;

/** both presses state nothing: the address names the processor they act on. */
const RECURRING_FORM = defineForm({ id: RECURRING_FORM_ID, schema: z.object({}) });

/**
 * Register all sites. the hostnames are the deployment's own address and every form's sites, never a
 * value a body could name ($lib/server/payments/wallet-hosts.ts).
 */
const WALLETS_FORM = defineForm({ id: WALLETS_FORM_ID, schema: z.object({}) });

export const handle = {
	crumbs: ({ pathname, loaderData }) => [
		{ href: href('/admin/payments'), label: 'Payments' },
		{ href: pathname, label: loaderData?.label ?? 'Payments' }
	]
} satisfies CrumbHandle<Route.ComponentProps['loaderData'] | undefined>;

export function meta({ loaderData, matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(loaderData?.label ?? 'Payments', matches) }];
}

export async function loader({ context, params, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const processor = PROCESSOR_NAMES.find((name) => name === params.processor);
	if (processor === undefined) {
		notFound('No payment processor is at this address. Payments lists the ones there are.');
	}
	return {
		processor,
		label: PROCESSOR_LABELS[processor],
		card: await readProcessorCard(
			context.get(platform).env,
			context.get(database),
			request.url,
			processor
		)
	};
}

/**
 * both presses. **the request body is read exactly once, here** — and not at all for a member, who
 * is answered before it.
 */
export async function action(args: Route.ActionArgs) {
	if (args.context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const body = await args.request.formData();
	switch (submittedForm(body, SCREEN_FORMS)) {
		case RECURRING_FORM_ID:
			return setUpRecurring(args, body);
		case WALLETS_FORM_ID:
			return registerSites(args, body);
	}

	// the arms are declared inside the action because react router strips the `action` export from
	// the browser bundle and nothing else: a module-scope helper reaching `$lib/server/**` would ship
	// it (../routes.spec.ts holds that over the module graph).

	/**
	 * the item repeating gifts are collected against, put on the processor's account. a refusal from the
	 * processor is a 500 carrying its sentence: no value the press could send fixes it.
	 */
	async function setUpRecurring({ context, params, request }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, RECURRING_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const processor = PROCESSOR_NAMES.find((name) => name === params.processor);
		if (processor === undefined || !takesRepeatingGifts(processor)) {
			notFound('No payment processor at this address takes recurring gifts.');
		}

		const provider = createPaymentProviders(context.get(platform).env).for(processor);
		const recurring = {
			label: PROCESSOR_LABELS[processor],
			...(await setUpRecurringGifts(provider))
		};
		if (recurring.outcome === 'failed') return invalid(500, submission.reject(), { recurring });
		// Payments offers the frequencies a gift may repeat at, which this just changed.
		await forgetCadences(new URL(request.url).origin);
		return { recurring };
	}

	/**
	 * this address and every form's site registered on the Stripe account, one hostname's failure
	 * stopping no other (`levelWalletDomains` in $lib/server/payments/wallet-domains.ts). the account
	 * read that opens the press is the one failure of the whole request.
	 */
	async function registerSites({ context, params, request }: Route.ActionArgs, body: FormData) {
		if (params.processor !== 'stripe') notFound('Only Stripe registers sites for wallet buttons.');
		const submission = parseForm(body, WALLETS_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const { env } = context.get(platform);
		const asked = await walletHosts(env, context.get(database), request.url);
		const stripe = createPaymentProviders(env).for('stripe');
		const levelled = await levelWalletDomains(stripe, asked.hosts);
		if (levelled.state === 'unreadable') {
			return invalid(500, submission.reject(), {
				wallets: {
					state: 'unreadable' as const,
					detail: levelled.detail,
					...(levelled.docSection === undefined ? {} : { docSection: levelled.docSection })
				}
			});
		}
		const failed = levelled.hosts.flatMap((host) =>
			host.detail === null
				? []
				: [
						{
							host: host.standing.host,
							detail: host.detail,
							...(host.docSection === undefined ? {} : { docSection: host.docSection })
						}
					]
		);
		return { wallets: { state: 'levelled' as const, failed } };
	}
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function Processor({ loaderData }: Route.ComponentProps) {
	const { processor, label, card } = loaderData;
	return (
		<Column>
			<ScreenHeading
				title={label}
				status={card === null ? <StatusWord secondary>Not set up</StatusWord> : undefined}
			/>
			{card === null ? (
				<SetupSteps processor={processor} />
			) : (
				<>
					{card.unreadable === null ? null : (
						<Unreadable label={label} unreadable={card.unreadable} />
					)}
					<DonationMethods card={card} />
					<PaymentNotices card={card} />
					<RecurringDonations card={card} />
					<CharityRate approved={card.charityRate} />
					<Webhooks card={card} />
				</>
			)}
		</Column>
	);
}

type Card = ProcessorCard;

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

/**
 * what unset notices cost, on every processor. a processor missing its notice value is not served
 * (`settlementReady` in $lib/server/payments/factory.ts), so no donor is charged.
 */
function unsetNotices(label: string): string {
	return `Donation forms leave ${label} out until it can tell this site about payments.`;
}

/** where Stripe and Chariot report to this site, and what they report. PayPal's is not drawn. */
const WEBHOOKS: Partial<Record<ProcessorName, { path: string; events: readonly string[] }>> = {
	stripe: { path: STRIPE_WEBHOOK_PATH, events: SUBSCRIBED_EVENT_TYPES },
	chariot: { path: CHARIOT_WEBHOOK_PATH, events: [CHARIOT_EVENT_CATEGORY] }
};

/** the two cadences a donor may repeat a gift at. both stand on the one item, so on one standing. */
const CADENCES = ['Monthly', 'Yearly'] as const;

const CREDENTIAL_DOC_SECTION = {
	stripe: 'stripe-keys',
	paypal: 'paypal-credentials-and-api-url',
	chariot: 'chariot-credentials-and-api-url',
	nowpayments: 'nowpayments-credentials-and-payout-currency'
} as const;

const NOTICES_DOC_SECTION = {
	stripe: 'stripe-payment-notices',
	paypal: 'paypal-payment-notices',
	chariot: 'chariot-payment-notices',
	nowpayments: 'nowpayments-ipn-secret'
} as const;

/**
 * setup guide pointer inside a payment notices banner. Stripe keeps an existing endpoint rather
 * than replacing it, because a deleted endpoint's queued deliveries are not retried
 * (`docs/configuration.md#stripe-payment-notices`).
 */
function NoticesGuide({ card }: { readonly card: Card }) {
	const docs = configurationDocUrl(NOTICES_DOC_SECTION[card.processor]);
	const repair = card.notices === 'failing';
	if (card.processor === 'stripe' && card.endpointListed === true) {
		return (
			<p>
				Stripe already lists a payment-notice endpoint for this address. Follow the{' '}
				<ExtLink href={docs}>Stripe payment notices guide</ExtLink> to check or re-enable it without
				replacing it.
			</p>
		);
	}
	if (card.processor === 'stripe' && card.endpointListed === null) {
		return (
			<p>
				This site couldn’t check whether Stripe already lists a payment-notice endpoint for this
				address. Follow the <ExtLink href={docs}>Stripe payment notices guide</ExtLink> before
				creating a new one.
			</p>
		);
	}
	if (card.processor === 'nowpayments') {
		return (
			<p>
				Follow the <ExtLink href={docs}>NOWPayments IPN setup guide</ExtLink> to finish setup on the
				server.
			</p>
		);
	}
	return (
		<p>
			Follow the <ExtLink href={docs}>{`${card.label} payment notices guide`}</ExtLink> to{' '}
			{repair ? 'repair' : 'set up'} payment notices on the server.
		</p>
	);
}

const orList = new Intl.ListFormat('en-GB', { type: 'disjunction' });

function sentenceEnd(text: string): string {
	const trimmed = text.trimEnd();
	return trimmed.length === 0 || /[.!?…]$/.test(trimmed) ? '' : '.';
}

function SetupGuideNote({
	section,
	label,
	afterText
}: {
	readonly section: ProcessorName;
	readonly label: string;
	readonly afterText?: string | null;
}) {
	const hasText = afterText !== undefined && afterText !== null && afterText.trim().length > 0;
	return (
		<>
			{hasText ? `${sentenceEnd(afterText)} ` : null}
			See the{' '}
			<ExtLink href={configurationDocUrl(CREDENTIAL_DOC_SECTION[section])}>
				{`${label} setup guide`}
			</ExtLink>
			.
		</>
	);
}

/**
 * the reads the page lost, said once rather than as a row in each: they go through one port with
 * one set of keys, so several failing is one fact.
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
				This site couldn’t read your {label} account, so it can’t say{' '}
				{orList.format(unreadable.says)}.
			</FieldMessage>
			<p className="adm-prose adm-prose--full">
				<MarkedText text={unreadable.detail} />
				{unreadable.docSection ? (
					<SetupGuideNote
						section={unreadable.docSection}
						label={label}
						afterText={unreadable.detail}
					/>
				) : null}
			</p>
		</div>
	);
}

/** what the Register all sites press answers, or the refusal of a press that never reached it. */
type WalletsAnswer = {
	readonly form?: FormRejection;
	readonly wallets?:
		| {
				readonly state: 'levelled';
				readonly failed: readonly {
					host: string;
					detail: string;
					docSection?: ProcessorName;
				}[];
		  }
		| {
				readonly state: 'unreadable';
				readonly detail: string;
				readonly docSection?: ProcessorName;
		  };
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
		<div className="adm-named adm-named--sub">
			<h2>Donation methods</h2>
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
						<HeldButton busy={busy}>Register all sites</HeldButton>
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
					Your Stripe account couldn’t be read, so no site was registered for wallet buttons.
				</FieldMessage>
				<p className="adm-prose adm-prose--full">
					<MarkedText text={wallets.detail} />
					{wallets.docSection ? (
						<SetupGuideNote
							section={wallets.docSection}
							label="Stripe"
							afterText={wallets.detail}
						/>
					) : null}
				</p>
			</>
		);
	}
	// one site's failure stops no other, so each is reported against its own name.
	return wallets.failed.map((one) => (
		<FieldMessage key={one.host}>
			<CodeChip>{one.host}</CodeChip> <MarkedText text={one.detail} />
			{one.docSection ? (
				<SetupGuideNote section={one.docSection} label="Stripe" afterText={one.detail} />
			) : null}
		</FieldMessage>
	));
}

/**
 * whether the processor tells this site a gift was paid: a line where it does or where nothing has
 * confirmed it yet, and where it does not a banner saying what that costs and, for whoever runs the
 * server, what puts it right.
 */
function PaymentNotices({ card }: { readonly card: Card }) {
	if (card.notices === null) return null;
	return (
		<div className="adm-named adm-named--sub">
			<h2>Payment notices</h2>
			{card.notices === 'working' ? (
				<StatusLedger>
					<StatusLine
						labelAs="span"
						label="Working"
						tone="done"
						note={`${card.label} tells this site each time a gift is paid.`}
					/>
				</StatusLedger>
			) : card.notices === 'unconfirmed' ? (
				<StatusLedger>
					<StatusLine
						labelAs="span"
						label="Not confirmed yet"
						tone="note"
						note={`The IPN secret is set. It’s confirmed the first time ${card.label} tells this site a crypto gift was paid within half an hour of the donor starting it.`}
					/>
				</StatusLedger>
			) : (
				<Banner
					tone="attention"
					word={
						<>
							<span className="ds-sr-only">Payment notices: </span>
							{card.notices === 'unset' ? 'Not set up' : 'Not arriving'}
						</>
					}
					body={<NoticesGuide card={card} />}
				>
					{card.notices === 'unset'
						? unsetNotices(card.label)
						: card.processor === 'chariot'
							? 'Fund gifts stay pending here, even once you mark them received in Chariot’s dashboard.'
							: card.processor === 'paypal'
								? 'One-time gifts aren’t being charged. Recurring gifts are, but they aren’t recorded as paid here.'
								: `Donors are being charged, but their gifts stay pending here until ${card.label} confirms them.`}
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
		readonly docSection?: ProcessorName;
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
		<div className="adm-named adm-named--sub">
			<h2>Recurring donations</h2>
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
				<p className="adm-prose adm-prose--full">
					To collect recurring gifts, unarchive the product under Product catalog in your{' '}
					{card.label} dashboard.
				</p>
			) : null}
			{absent ? (
				<>
					<p className="adm-prose adm-prose--full">
						Setting up recurring gifts adds a product to your {card.label} account. Until then,
						donors can only make one-time gifts through {card.label}.
					</p>
					<fetcher.Form method="post">
						<input {...whichForm(RECURRING_FORM.id)} />
						<div className="adm-actions">
							<HeldButton busy={busy}>Set up recurring gifts</HeldButton>
						</div>
					</fetcher.Form>
				</>
			) : null}
			{/* mounted in every state, so the sentence arriving in it is a change a reader is told.
			    the two lines above show the press that worked. */}
			<p className={report?.outcome === 'set_up' ? 'ds-sr-only' : 'adm-hint'} role="status">
				{report?.outcome === 'set_up'
					? `Your ${report.label} account can now collect recurring gifts.`
					: report?.outcome === 'already_set_up'
						? `Recurring gifts were already set up on your ${report.label} account, so nothing was changed.`
						: null}
			</p>
			{unreached !== undefined ? <FieldMessage>{unreached}</FieldMessage> : null}
			{report?.outcome === 'failed' ? (
				<>
					<FieldMessage>
						This site couldn’t set up recurring gifts on your {report.label} account, and nothing
						was changed.
					</FieldMessage>
					{report.detail === null && report.docSection === undefined ? null : (
						<p className="adm-prose adm-prose--full">
							{report.detail === null ? null : <MarkedText text={report.detail} />}
							{report.docSection ? (
								<SetupGuideNote
									section={report.docSection}
									label={report.label}
									afterText={report.detail}
								/>
							) : null}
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
		<div className="adm-named adm-named--sub">
			<h2>Charity rate</h2>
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
							<>
								A donor covering the fee is quoted PayPal’s standard rate. Once PayPal approves this
								organization for its charity rate, enable it on the server using the{' '}
								<ExtLink href={configurationDocUrl('paypal-charity-rate')}>
									PayPal charity rate guide
								</ExtLink>
								.
							</>
						}
					/>
				)}
			</StatusLedger>
		</div>
	);
}

/**
 * what the processor reports to this site, and at which path. drawn once the value that verifies a
 * notice is in `.env`. several events are folded under their count, and one alone is drawn open.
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
		<div className="adm-named adm-named--sub">
			<h2>Webhooks</h2>
			<p className="adm-prose adm-prose--full" id={many ? undefined : events}>
				This site listens for {many ? 'these events' : 'this event'} from {card.label}, at{' '}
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
function HeldButton({ busy, children }: { readonly busy: boolean; readonly children: ReactNode }) {
	return (
		<Button
			type="submit"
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
