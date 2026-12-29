import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import type { ComponentProps, ReactNode } from 'react';
import { formatMinorBrief } from '$lib/donations/money';

// one campaign as the Campaigns screen lists it, the organization's own and a supporter's alike
// (../../routes/_app.admin.campaigns._index.tsx, ./supporter-pages/supporter-pages.tsx).

/** what `raisedMinor` is of `goalMinor`, whole and rounded down, as the goal's bar says it. */
const percentOf = (raisedMinor: number, goalMinor: number): number =>
	goalMinor <= 0 ? 0 : Math.floor((raisedMinor * 100) / goalMinor);

/** the rows, as one list. */
export function CampaignRows(
	props: Pick<ComponentProps<'ul'>, 'aria-label' | 'aria-labelledby' | 'ref'> & {
		readonly children: ReactNode;
	}
) {
	return (
		// biome-ignore lint/a11y/noRedundantRoles: the admin's sheet takes every list's markers off, and Safari then stops calling it a list.
		<ul role="list" className="adm-list" {...props} />
	);
}

export function CampaignRow({
	nameId,
	name,
	image,
	status,
	byline,
	raisedMinor,
	goalMinor,
	currency,
	ends,
	actions,
	refusal
}: {
	/** the id the name is drawn under, for a press named after it. */
	readonly nameId?: string | undefined;
	readonly name: string;
	/** the address of its picture; null for none. */
	readonly image: string | null;
	readonly status: ComponentProps<typeof StatusWord>;
	readonly byline?: ReactNode;
	readonly raisedMinor: number;
	/** null for no goal, and then no bar. */
	readonly goalMinor: number | null;
	readonly currency: string;
	/** the line under the money saying when it ends or ended. */
	readonly ends?: ReactNode;
	readonly actions: ReactNode;
	/** the row's alert region, for a press the row itself carries. */
	readonly refusal?: ReactNode;
}) {
	const raised = <Money amount={formatMinorBrief(raisedMinor, currency)} word="Raised" />;
	return (
		<li className="ds-card">
			<div className="ds-card-body adm-campaign">
				<span
					className="ds-avatar ds-avatar-xl ds-avatar-square adm-campaign__photo"
					aria-hidden="true"
				>
					{image === null ? (
						<Mark name="image" />
					) : (
						<img className="ds-avatar-img" src={image} alt="" loading="lazy" />
					)}
				</span>
				<div className="adm-campaign__words">
					<div className="adm-campaign__head">
						<h2 className="adm-campaign__name" id={nameId}>
							{name}
						</h2>
						<StatusWord {...status} />
					</div>
					{byline === undefined ? null : <p className="adm-hint">{byline}</p>}
					{goalMinor === null ? (
						raised
					) : (
						<div className="adm-campaign__raised">
							<GoalBar percent={percentOf(raisedMinor, goalMinor)} />
							<div className="adm-campaign__ends">
								{raised}
								<Money amount={formatMinorBrief(goalMinor, currency)} word="Goal" />
							</div>
						</div>
					)}
					{ends ? <p className="adm-hint">{ends}</p> : null}
				</div>
				<div className="adm-campaign__side">
					<div className="adm-campaign__actions">{actions}</div>
					{refusal}
				</div>
			</div>
		</li>
	);
}

/** View: the campaign's page as a visitor gets it, in a tab of its own. */
export function ViewCampaign({ name, href }: { readonly name: string; readonly href: string }) {
	return (
		<a
			className="adm-campaign__view"
			href={href}
			target="_blank"
			rel="noopener"
			aria-label={`View ${name} in a new tab`}
		>
			View
		</a>
	);
}

/** an amount and the word for what it is. */
function Money({ amount, word }: { readonly amount: string; readonly word: string }) {
	return (
		<p className="adm-campaign__money">
			<span className="adm-campaign__amount">{amount}</span> {word}
		</p>
	);
}

/** the registry's progress bar (progress-css), full once the goal is met. */
function GoalBar({ percent }: { readonly percent: number }) {
	const filled = Math.max(0, Math.min(percent, 100));
	return (
		<div className="ds-progress">
			<div
				className="ds-progress-track"
				data-state={percent >= 100 ? 'met' : filled === 0 ? 'empty' : undefined}
				role="progressbar"
				aria-label="Amount raised"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={filled}
				aria-valuetext={`${percent}% of goal`}
			>
				<div className="ds-progress-fill" style={{ width: `${filled}%` }} />
			</div>
		</div>
	);
}
