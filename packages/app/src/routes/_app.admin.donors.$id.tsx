import { Button } from '@better-giving/operator/components/controls/Button';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Column, Section } from '@better-giving/operator/components/shell/Layout';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { type ReactNode, useState } from 'react';
import { href, Link } from 'react-router';
import { type CrumbHandle, ScreenHeading } from '$lib/admin/crumbs';
import { fromSubscribers } from '$lib/admin/donors/opened-from';
import { MonthBars } from '$lib/admin/month-bars';
import { screenTitle } from '$lib/admin/screen-title';
import { useTips } from '$lib/use-tips';
import { formatInstant } from '$lib/admin/viewer-time';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { CONSENT_LABELS, consentState } from '$lib/contacts/consent';
import { KIND_LABELS } from '$lib/contacts/kinds';
import { formatMinor, formatMinorBrief, formatMinorWhole } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { RECURRING_STATUS_LABELS } from '$lib/recurring/statuses';
import { readDonorPage } from '$lib/server/contacts/donor-page';
import type { PlanMonth } from '$lib/server/contacts/plan-year';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors.$id';

const SECTION = 'Donors';

export const handle = {
	crumbs: ({ loaderData, pathname }, state) => [
		{ href: href('/admin/donors'), label: SECTION },
		...(fromSubscribers(state)
			? [{ href: href('/admin/donors/subscribers'), label: 'Subscribers' }]
			: []),
		{ href: pathname, label: loaderData?.donorName ?? SECTION }
	]
} satisfies CrumbHandle<Route.ComponentProps['loaderData']>;

export function meta({ loaderData, matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(loaderData?.donorName ?? SECTION, matches) }];
}

export async function loader({ context, params }: Route.LoaderArgs) {
	const now = new Date();
	let donor: Awaited<ReturnType<typeof readDonorPage>>;
	try {
		donor = await readDonorPage(context.get(database), params.id, now);
	} catch (e) {
		console.error('reading a donor failed:', e);
		loadFailed('This donor');
	}
	if (donor === null) notFound('Donor not found');

	const { contact, gifts, lifetime, plans, year } = donor;
	const whole = (amountMinor: number) => formatMinorWhole(amountMinor, FORM_CURRENCY);
	return {
		donorName: contact.displayName,
		email: contact.email === contact.displayName ? null : contact.email,
		facts: {
			kind: KIND_LABELS[contact.kind],
			phone: contact.phone,
			address: contact.address,
			mayContact:
				contact.consentedToContact === null
					? null
					: CONSENT_LABELS[consentState(contact.consentedToContact)]
		},
		lifetime: {
			gifts: lifetime.gifts,
			total: whole(lifetime.totalMinor),
			since: lifetime.since === null ? null : sinceLabel(lifetime.since, now)
		},
		plans: plans.map((plan) => ({
			id: plan.id,
			amount: formatMinorBrief(plan.amountMinor, plan.currency),
			interval: plan.interval,
			active: plan.active,
			failed: plan.failed
		})),
		months: monthBars(year.months, now),
		pending:
			year.pendingYearMinor > 0
				? { month: whole(year.pendingMonthMinor), year: whole(year.pendingYearMinor) }
				: null,
		gifts: gifts.map((gift) => ({
			id: gift.id,
			// a gift dated by a day is written in UTC, where that day is stored.
			...(gift.datedByDay
				? { receivedOn: formatInstant(gift.receivedAt, 'UTC', 'us-day') }
				: { receivedAt: gift.receivedAt.toISOString() }),
			amount: formatMinor(gift.amountMinor, gift.currency),
			fees: gift.feeMinor === null ? null : formatMinor(gift.feeMinor, gift.currency),
			net: gift.netMinor === null ? null : formatMinor(gift.netMinor, gift.currency),
			refunded: gift.refunded,
			paymentNumber: gift.paymentNumber
		}))
	};
}

type Loaded = Route.ComponentProps['loaderData'];

export default function Donor({ loaderData }: Route.ComponentProps) {
	const { donorName, email, facts, gifts, lifetime, months, pending, plans } = loaderData;
	useTips();

	return (
		<Column wide>
			<ScreenHeading title={donorName} description={email ?? undefined} />

			<Section labelledBy="donor-lifetime">
				<h2 id="donor-lifetime" className="adm-donor__heading">
					Lifetime
				</h2>
				<div className="ds-trend">
					<div className="adm-donor__stats adm-donor__stats--lead">
						<Stat lead figure={lifetime.gifts.toLocaleString('en-US')}>
							{lifetime.gifts === 1 ? 'donation' : 'donations'}
						</Stat>
						<Stat lead figure={lifetime.total}>
							total
						</Stat>
					</div>
					{lifetime.since === null ? null : (
						<p className="adm-donor__note">since {lifetime.since}</p>
					)}
				</div>
			</Section>

			{plans.length === 0 ? null : (
				<Subscriptions plans={plans}>
					<div className="adm-donor__months">
						<MonthBars label="Subscriptions by month" bars={months} />
					</div>
					{pending === null ? null : (
						<div className="adm-donor__stats adm-donor__stats--end">
							<Stat figure={pending.month}>pending this month</Stat>
							<Stat figure={pending.year}>pending this year</Stat>
						</div>
					)}
				</Subscriptions>
			)}

			{/* no `Section`: the table sets the space over itself (`.adm-donor__heading` in
			    packages/operator/src/styles/adm.css). */}
			<h2 id="donor-gifts" className="ds-sr-only">
				Donations
			</h2>
			<DataTable
				namedBy="donor-gifts"
				columns={[
					{ key: 'date', label: 'Date' },
					{ key: 'amount', label: 'Amount' },
					{ key: 'fees', label: 'Fees' },
					{ key: 'net', label: 'Net' }
				]}
				rows={gifts.map((gift) => ({
					id: gift.id,
					cells: {
						date: <GiftDate gift={gift} />,
						amount: (
							<>
								{gift.refunded ? <span className="ds-sr-only">Refunded </span> : null}
								<Money refunded={gift.refunded}>{gift.amount}</Money>
							</>
						),
						fees: gift.fees && <Money refunded={gift.refunded}>{gift.fees}</Money>,
						net: gift.net && <Money refunded={gift.refunded}>{gift.net}</Money>
					}
				}))}
				empty="No donations yet"
			/>

			<dl className="ds-dl ds-dl-cols adm-donor__facts">
				<Fact term="Kind">{facts.kind}</Fact>
				{facts.phone ? <Fact term="Phone">{facts.phone}</Fact> : null}
				{facts.address ? <Fact term="Address">{facts.address}</Fact> : null}
				{facts.mayContact ? <Fact term="May contact">{facts.mayContact}</Fact> : null}
			</dl>
		</Column>
	);
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
	return (
		<div className="ds-dl-row">
			<dt className="ds-dl-term">{term}</dt>
			<dd className="ds-dl-value">
				<span className="ds-dl-text">{children}</span>
			</dd>
		</div>
	);
}

function Stat({
	figure,
	lead = false,
	children
}: {
	figure: string;
	lead?: boolean;
	children: ReactNode;
}) {
	return (
		<p className="adm-donor__stat">
			<span className={lead ? 'ds-trend-figure adm-donor__lead' : 'adm-num adm-donor__figure'}>
				{figure}
			</span>{' '}
			{children}
		</p>
	);
}

/**
 * the donor's plans, the active ones first, over what `children` draws of the active ones' year. a
 * plan whose payment failed is never folded away: somebody has to ask for a new card.
 */
function Subscriptions({ plans, children }: { plans: Loaded['plans']; children: ReactNode }) {
	const [showEnded, setShowEnded] = useState(false);
	const active = plans.filter((plan) => plan.active);
	const failed = plans.filter((plan) => plan.failed);
	const stopped = plans.filter((plan) => !plan.active && !plan.failed);
	const allEnded = active.length === 0;
	return (
		<Section labelledBy="donor-plans">
			<h2 id="donor-plans" className="adm-donor__heading">
				{allEnded && stopped.length > 0
					? `Subscriptions (${stopped.length} inactive)`
					: 'Subscriptions'}
			</h2>
			<ul className="adm-donor__plans">
				{[...active, ...failed, ...(allEnded || showEnded ? stopped : [])].map((plan) => (
					<li key={plan.id} className={plan.active ? undefined : 'adm-donor__plan--ended'}>
						<Button
							as={Link}
							to={href('/admin/recurring/:id', { id: plan.id })}
							size="sm"
							variant={plan.active ? 'default' : 'quiet'}
							mark="repeat"
						>
							<span>
								{plan.amount}{' '}
								<span className="adm-donor__interval">
									{plan.interval === 'yearly' ? 'per year' : 'per month'}
								</span>
							</span>
							{plan.failed && <span> {RECURRING_STATUS_LABELS.lapsed}</span>}
							{plan.active || plan.failed ? null : <span className="ds-sr-only"> inactive</span>}
						</Button>
					</li>
				))}
				{allEnded || stopped.length === 0 ? null : (
					<li className="adm-donor__plan--ended">
						<Button
							type="button"
							size="sm"
							variant="quiet"
							onClick={() => setShowEnded(!showEnded)}
						>
							{showEnded ? `hide ${stopped.length} inactive` : `+ ${stopped.length} inactive`}
						</Button>
					</li>
				)}
			</ul>
			{allEnded ? null : children}
		</Section>
	);
}

function GiftDate({ gift }: { gift: Loaded['gifts'][number] }) {
	return (
		<span className="adm-donor__date">
			<Link to={href('/admin/donations/:id', { id: gift.id })}>
				{'receivedOn' in gift ? gift.receivedOn : <LocalTime at={gift.receivedAt} style="us-day" />}
			</Link>
			{gift.paymentNumber === null ? null : (
				<span className="adm-num adm-donor__repeat">
					<Mark name="repeat" label="Recurring payment" /> {gift.paymentNumber}
				</span>
			)}
		</span>
	);
}

function Money({ refunded, children }: { refunded: boolean; children: string }) {
	return refunded ? <s className="adm-donor__refunded">{children}</s> : children;
}

const SHORT_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

/** the month alone in the year `now` is in, and with its year in any other. */
function sinceLabel(at: Date, now: Date): string {
	const month = SHORT_MONTH.format(at);
	return at.getUTCFullYear() === now.getUTCFullYear() ? month : `${month} ${at.getUTCFullYear()}`;
}

/** month-bars-css draws one bar to a month, so a month's split is in its tip and not its bar. */
function monthBars(months: readonly PlanMonth[], now: Date) {
	const current = now.getUTCMonth();
	const money = (amountMinor: number) => formatMinor(amountMinor, FORM_CURRENCY);
	return months.map(({ billedMinor, pendingMinor, cancelledMinor }, index) => {
		const month = SHORT_MONTH.format(Date.UTC(now.getUTCFullYear(), index, 1));
		const rows = [
			{ label: 'billed', minor: billedMinor },
			{ label: index === current ? 'pending' : 'expected', minor: pendingMinor },
			{ label: 'cancelled', minor: cancelledMinor }
		]
			.filter((row) => row.minor > 0)
			.map((row) => ({ label: row.label, figure: money(row.minor) }));
		return {
			month,
			amount: billedMinor + pendingMinor,
			figures:
				rows.length === 0 ? { rows: [{ label: month, figure: '—' }] } : { period: month, rows },
			unfinished: pendingMinor > 0
		};
	});
}
