import { FREQUENCY_LABELS } from '@better-giving/form/v1';
import { Tab, TabList, TabPanel, Tabs } from '@better-giving/operator/components/controls/Tabs';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { PageState } from '@better-giving/operator/components/shell/PageState';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useFetcher, useNavigate } from 'react-router';
import * as donateCopy from '$lib/donate/copy';
import { Modal } from '$lib/modal';
import type { RecurringPlanStatus } from '$lib/recurring/statuses';
import type { CancelFailure } from '$lib/server/recurring/stop';
import {
	fullDay,
	RECURRING_FAILED_HINT,
	RECURRING_FAILED_LINE,
	RECURRING_NO_DATE,
	RECURRING_TITLE,
	recurringCancelStops,
	recurringCancelStopsLapsed,
	recurringStatusBadge,
	shortDay
} from '../area/copy';

// Recurring gifts in the user dashboard: Active / Cancelled / All tabs, one registry table at every
// width, and the cancel dialog naming what the gift supports.

export type RecurringTab = 'active' | 'cancelled' | 'all';

export type ListedOwnRecurring = {
	readonly id: string;
	readonly status: RecurringPlanStatus;
	readonly interval: 'monthly' | 'yearly';
	readonly amount: string;
	readonly supports: { readonly name: string; readonly href: string | null };
	/** ISO timestamp when active and strictly in the future, else null. */
	readonly nextChargeAt: string | null;
	/** YYYY-MM-DD in UTC for `<time dateTime>`. */
	readonly nextChargeOn: string | null;
	/** true when the deployment cannot call this plan's processor. */
	readonly unreachable: boolean;
};

export type RecurringGiftsProps = {
	readonly email: string;
	readonly orgName: string;
	readonly tab: RecurringTab;
	readonly plans: readonly ListedOwnRecurring[];
};

const TAB_HREF: Record<RecurringTab, string> = {
	active: '/fundraise/recurring',
	cancelled: '/fundraise/recurring?tab=cancelled',
	all: '/fundraise/recurring?tab=all'
};

type CancelResponse =
	| { readonly status: 'cancelled' }
	| { readonly status: CancelFailure | 'not_found' };

export function RecurringGifts({ email, orgName, tab, plans }: RecurringGiftsProps) {
	const navigate = useNavigate();
	const [cancelledHere, setCancelledHere] = useState<ReadonlySet<string>>(() => new Set());
	const [cancelling, setCancelling] = useState<ListedOwnRecurring | null>(null);
	const [announcement, setAnnouncement] = useState('');
	const [announceKey, setAnnounceKey] = useState(0);
	const badgeRefs = useRef(new Map<string, HTMLSpanElement | null>());
	const cancelRefs = useRef(new Map<string, HTMLButtonElement | null>());
	const prevTab = useRef(tab);

	// Changing tabs clears rows kept in place from an earlier cancel on Active.
	useEffect(() => {
		if (prevTab.current !== tab) {
			prevTab.current = tab;
			setCancelledHere(new Set());
			setCancelling(null);
		}
	}, [tab]);

	const effectivePlans = useMemo(
		() =>
			plans.map((plan) =>
				cancelledHere.has(plan.id)
					? { ...plan, status: 'cancelled' as const, nextChargeAt: null, nextChargeOn: null }
					: plan
			),
		[plans, cancelledHere]
	);

	const visiblePlans = useMemo(() => {
		if (tab === 'all') return effectivePlans;
		if (tab === 'cancelled') return effectivePlans.filter((p) => p.status === 'cancelled');
		// Active tab keeps active, lapsed, and any row cancelled during this view until tab/reload.
		return effectivePlans.filter((p) => p.status !== 'cancelled' || cancelledHere.has(p.id));
	}, [effectivePlans, tab, cancelledHere]);

	const hasNextCharge = visiblePlans.some((p) => p.status !== 'cancelled');
	const hasActions = visiblePlans.some((p) => p.status !== 'cancelled');

	const columns = useMemo(() => {
		const cols: Array<{
			key: string;
			label: ReactNode;
			kind?: 'money';
			actions?: boolean;
			neverDash?: boolean;
		}> = [
			{ key: 'supports', label: 'Supports' },
			{ key: 'status', label: 'Status' }
		];
		if (hasNextCharge) cols.push({ key: 'next', label: 'Next charge', neverDash: true });
		cols.push({ key: 'frequency', label: 'How often' });
		cols.push({ key: 'amount', label: 'Amount', kind: 'money' });
		if (hasActions) {
			cols.push({
				key: 'actions',
				label: <span className="ds-sr-only">Actions</span>,
				actions: true,
				neverDash: true
			});
		}
		return cols;
	}, [hasNextCharge, hasActions]);

	const rows = useMemo(
		() =>
			visiblePlans.map((plan) => {
				const badge = recurringStatusBadge(plan.status);
				const cells: Record<string, ReactNode> = {
					supports: (
						<div className="adm-ownrecurring__supports">
							{plan.supports.href === null ? (
								plan.supports.name
							) : (
								<a href={plan.supports.href}>{plan.supports.name}</a>
							)}
						</div>
					),
					status: (
						<span
							ref={(el) => {
								if (el) badgeRefs.current.set(plan.id, el);
								else badgeRefs.current.delete(plan.id);
							}}
							tabIndex={cancelledHere.has(plan.id) ? -1 : undefined}
							className={`${badge.className} adm-ownrecurring__badge`}
						>
							{badge.word}
						</span>
					),
					frequency: FREQUENCY_LABELS[plan.interval],
					amount: plan.amount
				};
				if (hasNextCharge) {
					if (plan.status === 'lapsed') {
						cells.next = (
							<div className="adm-ownrecurring__failed">
								<p>{RECURRING_FAILED_LINE}</p>
								<p className="adm-ownrecurring__quiet">{RECURRING_FAILED_HINT}</p>
							</div>
						);
					} else if (plan.status === 'active') {
						cells.next =
							plan.nextChargeAt !== null && plan.nextChargeOn !== null ? (
								<time dateTime={plan.nextChargeOn}>{shortDay(plan.nextChargeAt)}</time>
							) : (
								<span className="adm-ownrecurring__quiet">{RECURRING_NO_DATE}</span>
							);
					} else {
						cells.next = '';
					}
				}
				if (hasActions) {
					cells.actions =
						plan.status === 'cancelled' ? (
							''
						) : (
							<button
								ref={(el) => {
									if (el) cancelRefs.current.set(plan.id, el);
									else cancelRefs.current.delete(plan.id);
								}}
								type="button"
								className="ds-text-btn ds-text-btn-sm adm-btn"
								aria-label={`Cancel, ${plan.supports.name}`}
								onClick={() => setCancelling(plan)}
							>
								Cancel
							</button>
						);
				}
				return { id: plan.id, cells };
			}),
		[visiblePlans, hasNextCharge, hasActions, cancelledHere]
	);

	function handleCancelled(plan: ListedOwnRecurring) {
		setCancelling(null);
		setCancelledHere((prev) => {
			const next = new Set(prev);
			next.add(plan.id);
			return next;
		});
		setAnnouncement(
			`${donateCopy.commitmentCancelledTitle(plan.interval)}. ${donateCopy.COMMITMENT_CANCELLED_BODY}`
		);
		setAnnounceKey((k) => k + 1);
		requestAnimationFrame(() => {
			badgeRefs.current.get(plan.id)?.focus();
		});
	}

	if (plans.length === 0) {
		return (
			<>
				<PageHeading title={RECURRING_TITLE} />
				<PageState
					variant="empty"
					title="No recurring gifts yet"
					body={`Monthly and yearly gifts you give with ${email} show up here.`}
					action={
						<a className="ds-btn ds-btn-primary adm-btn" href="/">
							Donate
						</a>
					}
				/>
			</>
		);
	}

	const emptyTabTitle = tab === 'cancelled' ? 'No cancelled gifts' : 'No active recurring gifts';

	const panelContent =
		visiblePlans.length === 0 ? (
			<div className="ds-state-card">
				<p className="ds-state-card-title">{emptyTabTitle}</p>
			</div>
		) : (
			<div className="adm-ownlist adm-ownlist--recurring">
				<DataTable caption={RECURRING_TITLE} captionHidden columns={columns} rows={rows} />
			</div>
		);

	return (
		<>
			<PageHeading title={RECURRING_TITLE} />
			<Tabs
				value={tab}
				onValueChange={(value) => {
					if (value === 'active' || value === 'cancelled' || value === 'all') {
						navigate(TAB_HREF[value]);
					}
				}}
			>
				<TabList label={RECURRING_TITLE}>
					<Tab value="active" href={TAB_HREF.active}>
						Active
					</Tab>
					<Tab value="cancelled" href={TAB_HREF.cancelled}>
						Cancelled
					</Tab>
					<Tab value="all" href={TAB_HREF.all}>
						All
					</Tab>
				</TabList>
				<TabPanel value="active">{tab === 'active' ? panelContent : null}</TabPanel>
				<TabPanel value="cancelled">{tab === 'cancelled' ? panelContent : null}</TabPanel>
				<TabPanel value="all">{tab === 'all' ? panelContent : null}</TabPanel>
			</Tabs>
			<span className="ds-sr-only" role="status">
				{announcement ? <span key={announceKey}>{announcement}</span> : ''}
			</span>
			{cancelling === null ? null : (
				<CancelDialog
					key={cancelling.id}
					plan={cancelling}
					orgName={orgName}
					openerRef={{ current: cancelRefs.current.get(cancelling.id) ?? null }}
					onClose={() => setCancelling(null)}
					onCancelled={() => handleCancelled(cancelling)}
				/>
			)}
		</>
	);
}

function CancelDialog({
	plan,
	orgName,
	openerRef,
	onClose,
	onCancelled
}: {
	readonly plan: ListedOwnRecurring;
	readonly orgName: string;
	readonly openerRef: { readonly current: HTMLButtonElement | null };
	readonly onClose: () => void;
	readonly onCancelled: () => void;
}) {
	const id = useId();
	const keepRef = useRef<HTMLButtonElement | null>(null);
	const fetcher = useFetcher<CancelResponse>();
	const sending = fetcher.state !== 'idle';
	const [refused, setRefused] = useState(false);
	const answered = fetcher.data;

	useEffect(() => {
		if (sending || answered === undefined) return;
		if (answered.status === 'cancelled') {
			onCancelled();
		} else if (answered.status === 'refused' || answered.status === 'not_found') {
			setRefused(true);
		}
	}, [sending, answered, onCancelled]);

	const held = refused || plan.unreachable;
	const failure: CancelFailure | null = sending
		? null
		: refused
			? 'refused'
			: answered !== undefined && answered.status !== 'cancelled' && answered.status !== 'not_found'
				? answered.status
				: null;

	const nextDay =
		plan.nextChargeAt === null ? null : fullDay(plan.nextChargeAt).replaceAll(' ', '\u00a0');

	const leadSentence =
		plan.status === 'lapsed'
			? recurringCancelStopsLapsed(plan.amount, plan.interval, plan.supports.name)
			: recurringCancelStops(plan.amount, plan.interval, plan.supports.name, nextDay);

	const beside =
		failure === null && !held ? null : (
			<div
				className="adm-ownrecurring-dialog__beside"
				id={`${id}-beside`}
				role={failure === null ? undefined : 'alert'}
			>
				{failure === null ? null : (
					<p className="ds-block-note ds-block-note-error">
						{failure === 'unreached'
							? donateCopy.CANCEL_UNREACHED
							: donateCopy.cancelFailed(plan.interval)}
					</p>
				)}
				<p>{held ? donateCopy.cancelAskOrg(orgName) : donateCopy.cancelAgain(plan.interval)}</p>
			</div>
		);

	function handleConfirm() {
		if (sending || held) return;
		fetcher.submit(new FormData(), {
			method: 'post',
			action: `/fundraise/recurring/${plan.id}/cancel`
		});
	}

	return (
		<Modal
			role="alertdialog"
			labelledBy={`${id}-title`}
			describedBy={held && failure === null ? `${id}-lines ${id}-beside` : `${id}-lines`}
			onDismiss={onClose}
			held={sending}
			initialFocus={keepRef}
			fallbackFocus={[openerRef]}
			className="ds-dialog-panel adm-owndialog"
		>
			<h2 className="ds-dialog-title" id={`${id}-title`}>
				{donateCopy.cancelQuestion(plan.interval)}
			</h2>
			<div className="adm-ownrecurring-dialog__lines" id={`${id}-lines`}>
				<p>{leadSentence}</p>
				<div className="adm-ownrecurring-dialog__rest">
					<p>{donateCopy.CANCEL_KEEPS_PAST}</p>
					<p>{donateCopy.CANCEL_IS_FINAL}</p>
				</div>
			</div>
			<div className="adm-ownrecurring-dialog__answer">
				{beside}
				<div className="ds-dialog-foot">
					<div className="ds-dialog-actions">
						<button
							ref={keepRef}
							type="button"
							className="ds-btn ds-btn-secondary adm-btn"
							aria-disabled={sending || undefined}
							onClick={() => {
								if (!sending) onClose();
							}}
						>
							{donateCopy.keepCommitment(plan.interval)}
						</button>
						<button
							type="button"
							className="ds-btn ds-btn-destructive adm-btn"
							aria-disabled={held || sending || undefined}
							aria-busy={sending || undefined}
							aria-describedby={beside === null ? undefined : `${id}-beside`}
							onClick={handleConfirm}
						>
							{donateCopy.cancelCommitment(plan.interval)}
						</button>
					</div>
				</div>
			</div>
		</Modal>
	);
}
