import { Button } from '@better-giving/operator/components/controls/Button';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { useEffect, useRef, useState } from 'react';
import { href, Link } from 'react-router';
import { useLoadMore } from '$lib/admin/load-more';
import { SCREEN_HEADING } from '$lib/admin/page-edit/confirms';
import { Refusal } from '$lib/admin/refusal';
import type { Filtering } from '$lib/admin/table-filters';
import { LocalTime } from '$lib/admin/viewer-time.react';
import type { Batch } from '$lib/next-batch';
import type { ReviewState } from '$lib/supporters/page-status';
import type { FilterDef } from '$lib/table-filters';
import {
	BULK,
	Decision,
	refusalOf,
	type ReviewAction,
	reviewBody,
	ReviewStatus,
	UNBLOCK
} from './supporter-pages';

type StaffRow = {
	readonly id: string;
	readonly title: string;
	readonly supporterName: string;
	readonly status: ReviewState;
	readonly reviewId: string | null;
};

export type SupporterTabData = {
	readonly enabled: boolean;
	readonly mayManage: boolean;
	readonly pages: readonly StaffRow[];
	readonly total: number;
	readonly next: string | null;
	readonly filters: readonly FilterDef[];
	readonly filtered: boolean;
	readonly queueLimit: number;
	readonly waitingIds: readonly string[];
	readonly blocked: readonly { email: string; blockedAt: string }[];
};

type TabProps = {
	readonly tab: SupporterTabData;
	readonly reviewAction: ReviewAction;
	readonly onLoadMore: (after: string) => Promise<Batch<StaffRow> | null>;
	readonly filtering: Filtering;
	readonly listedUnder: string;
};

export function SupporterTab(props: TabProps) {
	const { tab, reviewAction } = props;
	const { pending, answer } = reviewAction;
	const [pressed, setPressed] = useState<{
		email: string;
		after: ReviewAction['answer'];
	} | null>(null);
	const count = tab.waitingIds.length;
	// the route keeps the last answer across a change of tab, and an old one moves and says nothing.
	const [openingAnswer] = useState(answer);
	const landed = pending || answer === openingAnswer ? null : answer?.landed;
	const answered = pressed !== null && answer !== pressed.after;
	// an unblocked address takes its row, and the press that held focus, off the screen.
	useEffect(() => {
		if (landed === 'unblocked') SCREEN_HEADING.current?.focus({ focusVisible: false });
	}, [landed]);
	return (
		<Stack tight>
			{tab.enabled && count >= tab.queueLimit && (
				<Banner tone="attention" word={`${count} requests waiting`}>
					New supporter campaigns and changes are paused until you approve or decline some requests.
				</Banner>
			)}
			<span role="status" className="ds-sr-only">
				{landed === 'unblocked' && answered
					? `${pressed.email} unblocked.`
					: landed === 'declined'
						? 'Selected requests declined.'
						: ''}
			</span>
			<CampaignTable {...props} />
			{tab.blocked.length > 0 && (
				<section className="adm-review-blocked">
					<h2 className="adm-review-heading">Blocked email addresses</h2>
					{tab.blocked.map(({ email, blockedAt }) => (
						<div key={email} className="adm-review-address">
							<span>{email}</span>
							<span className="adm-review-note">
								Blocked <LocalTime at={blockedAt} style="us-day" />
							</span>
							<div>
								{pressed?.email === email && (
									<Refusal>{answered ? refusalOf(UNBLOCK, reviewAction) : undefined}</Refusal>
								)}
								<Button
									type="button"
									variant="quiet"
									size="sm"
									aria-label={`Unblock ${email}`}
									aria-busy={
										(pending && reviewAction.sending === UNBLOCK.id && pressed?.email === email) ||
										undefined
									}
									aria-disabled={pending || undefined}
									onClick={() => {
										if (pending) return;
										setPressed({ email, after: answer });
										reviewAction.submit(reviewBody(UNBLOCK, { email }));
									}}
								>
									Unblock
								</Button>
							</div>
						</div>
					))}
				</section>
			)}
		</Stack>
	);
}

function CampaignTable({ tab, listedUnder, onLoadMore, filtering, reviewAction }: TabProps) {
	// a filter or a decided request starts the list and its selection over. the table itself stays,
	// or its open filter menu would close at the first tick.
	const under = JSON.stringify([listedUnder, tab.waitingIds]);
	const { rows, more, total } = useLoadMore({
		rows: tab.pages,
		total: tab.total,
		next: tab.next,
		under,
		read: onLoadMore
	});
	const [ticked, setTicked] = useState<readonly string[]>([]);
	const [confirming, setConfirming] = useState(false);
	const [selectedUnder, setSelectedUnder] = useState(under);
	if (selectedUnder !== under) {
		setSelectedUnder(under);
		setTicked([]);
		setConfirming(false);
	}
	const selectAll = useRef<HTMLInputElement | null>(null);
	const ids = rows.flatMap((row) => (row.reviewId ? [row.reviewId] : []));
	// a row ticked while a filter loads can leave with the old rows.
	const selected = ticked.filter((id) => ids.includes(id));
	if (confirming && selected.length === 0) setConfirming(false);
	const all = ids.length > 0 && ids.length === selected.length;
	const select = (
		<span className="adm-review-campaign">
			{ids.length > 0 && (
				<input
					type="checkbox"
					aria-label="Select all waiting requests shown"
					className="ds-checkbox"
					checked={all}
					ref={(box) => {
						selectAll.current = box;
						if (box) box.indeterminate = !all && selected.length > 0;
					}}
					onChange={(event) => setTicked(event.currentTarget.checked ? ids : [])}
				/>
			)}
			Campaign
		</span>
	);
	return (
		<>
			{ids.length > 0 && (
				<div className="adm-review-bulk">
					<span role="status">{selected.length > 0 && `${selected.length} selected`}</span>
					{selected.length > 0 && (
						<div className="adm-review-actions">
							<Button
								type="button"
								variant="danger-outline"
								size="sm"
								aria-haspopup="dialog"
								disabled={reviewAction.pending}
								onClick={() => setConfirming(true)}
							>
								Decline selected
							</Button>
							<Button
								type="button"
								variant="quiet"
								size="sm"
								onClick={() => {
									setTicked([]);
									selectAll.current?.focus();
								}}
							>
								Clear
							</Button>
						</div>
					)}
				</div>
			)}
			<div className="adm-review-table">
				<span role="status" className="ds-sr-only">
					{tab.filtered
						? total === 1
							? '1 supporter campaign matches these filters'
							: `${total} supporter campaigns match these filters`
						: ''}
				</span>
				<DataTable
					caption="Supporter campaigns"
					captionHidden
					filtering={filtering}
					more={more}
					columns={[
						{ key: 'campaign', label: select },
						{ key: 'supporter', label: 'Supporter' },
						{ key: 'status', label: 'Status' },
						{ key: 'view', label: 'Actions', actions: true }
					]}
					rows={rows.map(({ id, title, supporterName, status, reviewId }) => {
						const view = (
							<Link
								className="ds-text-btn ds-text-btn-primary ds-text-btn-sm"
								to={href('/admin/supporter-pages/:id/review', { id })}
								aria-label={`View ${title} by ${supporterName}`}
							>
								View
							</Link>
						);
						return {
							id,
							cells: {
								campaign: (
									<div className="adm-review-campaign">
										{reviewId ? (
											<input
												className="ds-checkbox"
												type="checkbox"
												checked={selected.includes(reviewId)}
												aria-label={`Select ${title} by ${supporterName}`}
												onChange={(event) =>
													setTicked(
														event.currentTarget.checked
															? [...selected, reviewId]
															: selected.filter((value) => value !== reviewId)
													)
												}
											/>
										) : (
											ids.length > 0 && <span className="adm-review-indent" />
										)}
										<span>
											{title}
											<span className="adm-review-compact adm-review-note">{supporterName}</span>
										</span>
									</div>
								),
								supporter: supporterName,
								status: (
									<div className="adm-review-status">
										<ReviewStatus state={status} />
										<span className="adm-review-compact">{view}</span>
									</div>
								),
								view
							}
						};
					})}
					empty={
						tab.filtered
							? 'No supporter campaigns match these filters.'
							: !tab.enabled && !tab.mayManage
								? 'Supporter campaigns are off. Ask whoever set up this site to turn them on.'
								: 'No supporter campaigns yet.'
					}
				/>
			</div>
			{confirming && (
				<Decision
					reviewAction={reviewAction}
					title={
						selected.length === 1 ? 'Decline 1 request?' : `Decline ${selected.length} requests?`
					}
					id={BULK.id}
					confirm="Decline selected"
					messageLabel="Message to selected supporters"
					onCancel={() => setConfirming(false)}
				>
					<input type="hidden" name="ids" value={selected.join(',')} />
					<p className="adm-prose">
						We’ll email each supporter. Campaigns already live will stay as they are.
					</p>
				</Decision>
			)}
		</>
	);
}
