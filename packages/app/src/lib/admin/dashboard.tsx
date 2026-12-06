import { Button } from '@better-giving/operator/components/controls/Button';
import { CopyControl } from '@better-giving/operator/components/controls/CopyControl';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { Mark } from '@better-giving/operator/components/status/Mark';
import {
	type CSSProperties,
	type ReactNode,
	Suspense,
	useEffect,
	useId,
	useRef,
	useState
} from 'react';
import { Await, href, Link, useRevalidator } from 'react-router';
import { formatMinor } from '$lib/donations/money';
import { ScreenHeading } from './crumbs';
import { useViewerZone } from './viewer-time.react';

// the dashboard's page: a hosted site leads with its balance and a self-hosted one with what it
// raised this month, and every other number is secondary to that one. each fact is its own element
// with its own place, and no character is ever written between two of them — the spacing is the
// registry's (delta-css, list-row-css, split-bar-css), never a dot, a slash or a pipe.
//
// the parts are the registry's, written against its copied sheets (packages/operator/src/registry
// /styles): the split bar, the tick bar, the month bars, the delta, the skeleton and the list rows,
// with state-card for an empty card and card for the cards themselves. none is drawn locally. what
// is composed here is only the arrangement: the stat rows, the ranked share row of By form and the
// hero's facts, which the registry has no part for.
//
// a tip is a registry tip (tooltip-css): a `popover` beside its control, opened by the script
// `useTips` loads. a control that already carries its words in an `aria-label` names its tip with
// `data-ds-tip`, so it is read once; a figure that adds words to its own text names it with
// `aria-describedby`.

/** the sponsor's balance as the loader hands it, or the failed state. */
export type BalanceView =
	| { readonly failed: true }
	| {
			readonly failed: false;
			readonly currency: string;
			readonly asOf: string;
			readonly availableMinor: number;
			readonly pendingMinor: number;
			readonly savingsMinor: number;
			readonly investmentsMinor: number;
			readonly nextPayout: { readonly date: string; readonly amountMinor: number } | null;
			readonly payoutMinimumMinor: number;
			readonly manageUrl: string;
			readonly stale: boolean;
			readonly noNextPayout: boolean;
	  };

/**
 * what the loader hands the page. `balance` and `balanceAt`, the instant that load began the read,
 * are present on a hosted site only, `byForm` on a self-hosted one.
 */
export type DashboardData = {
	readonly currency: string;
	readonly balance?: Promise<BalanceView>;
	readonly balanceAt?: string;
	readonly monthToDate: {
		readonly raisedMinor: number;
		readonly gifts: number;
		readonly previous: { readonly raisedMinor: number; readonly gifts: number };
		readonly tinyBase: boolean;
		readonly problem: boolean;
	};
	readonly recentGifts: readonly {
		readonly id: string;
		readonly donorName: string;
		readonly formName: string | null;
		readonly receivedAt: string;
		readonly amountMinor: number;
		readonly currency: string;
		readonly repeating: boolean;
	}[];
	readonly noGiftInSevenDays: boolean;
	readonly byForm?: readonly {
		readonly formId: string | null;
		readonly name: string | null;
		readonly raisedMinor: number;
	}[];
	readonly month: string;
	readonly raisedMonth: string;
	readonly raisedAll: string;
	readonly giftsMonth: number;
	readonly recurringActive: number | null;
	readonly series: { readonly points: readonly number[]; readonly labels: readonly string[] };
	readonly span: {
		readonly year: number;
		readonly month: string;
		readonly through: number;
		readonly previousMonth: string;
		readonly previousThrough: number;
	};
	readonly donateUrl: string;
	readonly donors: { readonly total: number; readonly thisMonth: number };
	readonly hasForms: boolean;
};

/** the screen's name, in its heading and in the document title. */
export const SCREEN_TITLE = 'Dashboard';

/** where New campaign asks, on the campaigns screen's own address. */
const NEW_CAMPAIGN = '/admin/campaigns?new';

/** a stated figure the page could not read, in place of a nought. */
const MISSING = '—';

/** the ticks a tick bar draws; the registry's default. */
const TICKS = 50;

/**
 * whether a month's figure is a problem the page flags: the same-days judgement, unless the base is
 * too small to state a percentage against, which reads as `was` and flags nothing.
 */
export const isFlagged = (month: DashboardData['monthToDate']) => month.problem && !month.tinyBase;

// one script opens every tip on the page, loaded only in a browser: it reads `document`
// and `CSS` on import. a runtime that cannot run it leaves the tips closed and nothing else.
function useTips() {
	useEffect(() => {
		// a module is evaluated once however many times it is imported.
		import('@better-giving/operator/registry/styles/tooltip-css.js').catch(() => {});
	}, []);
}

/** a tip beside its control, named by that control. */
function Tip({
	id,
	hidden,
	children
}: {
	id: string;
	hidden?: true | undefined;
	children: ReactNode;
}) {
	return (
		<span id={id} className="ds-tip" popover="manual" role="tooltip" aria-hidden={hidden}>
			{children}
		</span>
	);
}

/**
 * a figure or a word with a tip of more words, which a screen reader hears as its description and
 * a keyboard user opens by focusing it, as a pointer user does by hovering. a
 * `named` one has no words of its own to add to: its tip is its accessible name already, so the
 * tip is hidden from a reader and nothing is said twice.
 */
function Described({
	tip,
	className,
	tone,
	named,
	children
}: {
	tip: string;
	className?: string | undefined;
	tone?: 'attention' | undefined;
	named?: true | undefined;
	children: ReactNode;
}) {
	const id = useId();
	return (
		<>
			{/* a button that does nothing when pressed, as the registry's own glyph and bar buttons are
			    (list-row-css, month-bars-css): the tip's script opens a tip on the keyboard focus of
			    a control, and a figure's words are one a keyboard user can reach and a screen reader
			    hears described. */}
			<button
				type="button"
				aria-describedby={named ? undefined : id}
				data-ds-tip={named ? id : undefined}
				className={`adm-dash__tipped${className === undefined ? '' : ` ${className}`}`}
				data-tone={tone}
			>
				{children}
			</button>
			<Tip id={id} hidden={named}>
				{tip}
			</Tip>
		</>
	);
}

// ---------- dates ---------------------------------------------------------------------------

/** the month and day, 'Dec 5', in the viewer's zone, or in UTC where none is known. */
function useDay() {
	const zone = useViewerZone() ?? 'UTC';
	return (at: string) =>
		new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: zone }).format(
			new Date(at)
		);
}

/** the instant as 'Dec 5, 2026, 4:03 PM' and as '4:03 PM', in the viewer's zone. */
function useClock() {
	const zone = useViewerZone() ?? 'UTC';
	return (at: string) => {
		const date = new Date(at);
		return {
			time: new Intl.DateTimeFormat('en-US', {
				hour: 'numeric',
				minute: '2-digit',
				timeZone: zone
			}).format(date),
			full: new Intl.DateTimeFormat('en-US', {
				dateStyle: 'medium',
				timeStyle: 'short',
				timeZone: zone
			}).format(date)
		};
	};
}

/** a payout's date, 'Dec 9': the sponsor's calendar day, written with no zone to move it. */
function payoutDay(date: string) {
	return new Intl.DateTimeFormat('en-US', {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC'
	}).format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
}

// ---------- the registry's small parts --------------------------------------------------------

type DeltaProps = {
	/** `was` is the small form for a base too small to state a change against. */
	tone: 'neutral' | 'flagged' | 'was';
	/** the arrow, and the word a screen reader hears for it. none draws neither. */
	direction?: 'up' | 'down' | undefined;
	value: string;
	/** the one-word baseline: 'vs Nov', 'new'. */
	baseline?: string | undefined;
	tip: string;
};

/**
 * delta-css: a change, each fact its own element. the delta is a span inside the button its tip
 * belongs to and never the button itself: `.adm-dash__tipped` resets the type and the ink in the
 * layout layer, which packages/app/src/app.css orders after the registry's, so on one element it
 * would draw a flagged drop in the neutral ink and weight.
 */
function Delta({ tone, direction, value, baseline, tip }: DeltaProps) {
	const id = useId();
	if (tone === 'was') {
		return (
			<>
				<button type="button" className="adm-dash__tipped" aria-describedby={id}>
					<span className="ds-delta" data-tone="was">
						<span>was</span>
						<span>{value}</span>
					</span>
				</button>
				<Tip id={id}>{tip}</Tip>
			</>
		);
	}
	return (
		<>
			<button type="button" className="adm-dash__tipped" aria-describedby={id}>
				<span className="ds-delta" data-tone={tone}>
					{direction === undefined ? null : (
						<>
							<Mark
								name={direction === 'up' ? 'arrow-up' : 'arrow-down'}
								className="ds-delta-arrow"
							/>
							<span className="ds-delta-hidden">{direction === 'up' ? 'Up' : 'Down'}</span>
						</>
					)}
					<span>{value}</span>
					{baseline === undefined ? null : <span>{baseline}</span>}
				</span>
			</button>
			<Tip id={id}>{tip}</Tip>
		</>
	);
}

/** the share of `part` in `whole`, as a percentage to two places. */
const shareOf = (part: number, whole: number) =>
	whole <= 0 ? 0 : Math.round((part / whole) * 10_000) / 100;

/** split-bar-css: segments that add up to a whole, each with its name and figure in a legend. */
function SplitBar({
	label,
	segments
}: {
	label: string;
	segments: readonly { name: string; value: number; figure: string; tone: 'strong' | 'soft' }[];
}) {
	const whole = segments.reduce((sum, segment) => sum + Math.max(segment.value, 0), 0);
	return (
		// biome-ignore lint/a11y/useSemanticElements: split-bar-css names a `div` with `role="group"`; a fieldset draws its own edge and legend.
		<div className="ds-split-bar" role="group" aria-label={label}>
			<div
				className="ds-split-bar-track"
				aria-hidden="true"
				data-empty={whole <= 0 ? '' : undefined}
			>
				{segments
					.filter((segment) => segment.value > 0)
					.map((segment) => (
						<i
							key={segment.name}
							className="ds-split-bar-seg"
							data-tone={segment.tone}
							style={{ '--ds-split': shareOf(segment.value, whole) } as CSSProperties}
						/>
					))}
			</div>
			<dl className="ds-split-bar-legend">
				{segments.map((segment) => (
					<div key={segment.name} className="ds-split-bar-item">
						<dt className="ds-split-bar-name">
							<i className="ds-split-bar-swatch" data-tone={segment.tone} aria-hidden="true" />
							{segment.name}
						</dt>
						<dd className="ds-split-bar-figure">{segment.figure}</dd>
					</div>
				))}
			</dl>
		</div>
	);
}

/**
 * how many of `count` ticks are reached by `value` of `max`: rounded, and never the last until the
 * value reaches the max, so 49.99 of 50 is 49 ticks and 99%. none for a value or a max of 0 or less.
 */
export function ticksOn(value: number, max: number, count: number): number {
	if (value <= 0 || max <= 0) return 0;
	if (value >= max) return count;
	return Math.min(count - 1, Math.round((value / max) * count));
}

/** tick-bar-css: progress toward a target as a row of ticks, the figure over it and the percent beside it. */
function TickBar({
	label,
	text,
	value,
	max,
	tip
}: {
	label: string;
	text: string;
	value: number;
	max: number;
	tip: string;
}) {
	const id = useId();
	const on = ticksOn(value, max, TICKS);
	return (
		<div className="ds-tick-bar">
			<p className="ds-tick-bar-text" aria-hidden="true">
				{text}
			</p>
			<div className="ds-tick-bar-row">
				<div
					className="ds-tick-bar-ticks"
					role="progressbar"
					aria-label={label}
					aria-valuemin={0}
					aria-valuemax={max}
					aria-valuenow={Math.min(Math.max(value, 0), max)}
					aria-valuetext={text}
					aria-describedby={id}
					// biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so its tip opens from the keyboard, as the bars of month-bars-css are.
					tabIndex={0}
				>
					{Array.from({ length: TICKS }, (_, tick) => (
						// the tick's place is its identity: the row has no other name for one.
						<i key={tick} className="ds-tick-bar-tick" data-on={tick < on ? '' : undefined} />
					))}
				</div>
				<span className="ds-tick-bar-percent" aria-hidden="true">
					{`${ticksOn(value, max, 100)}%`}
				</span>
			</div>
			<Tip id={id}>{tip}</Tip>
		</div>
	);
}

/** month-bars-css: one bar per month on one scale; the last month is still running and drawn dashed. */
function MonthBars({
	label,
	points,
	labels,
	currency,
	unfinished
}: {
	label: string;
	points: readonly number[];
	labels: readonly string[];
	currency: string;
	/** the text of the running month's bar, which says how far it has run. */
	unfinished: string;
}) {
	const top = Math.max(...points, 0);
	const first = labels[0];
	const last = labels[labels.length - 1];
	const base = useId();
	return (
		<div className="ds-month-bars">
			<ol className="ds-month-bars-plot" aria-label={label}>
				{points.map((amount, i) => {
					const name = labels[i] ?? '';
					const running = i === points.length - 1;
					const text = running
						? unfinished
						: `${name}: ${amount > 0 ? formatMinor(amount, currency) : MISSING}`;
					const tip = `${base}-${i}`;
					return (
						// a month's place in the run is its identity: the third bar is the third month.
						<li key={i} className="ds-month-bars-period" data-empty={amount > 0 ? undefined : ''}>
							<button
								type="button"
								className="ds-month-bars-hit"
								aria-label={text}
								data-ds-tip={tip}
							>
								{amount > 0 ? (
									<span
										className="ds-month-bars-bar"
										data-unfinished={running ? '' : undefined}
										style={{ '--ds-bar': `${shareOf(amount, top)}%` } as CSSProperties}
									/>
								) : null}
							</button>
							<Tip id={tip} hidden>
								{text}
							</Tip>
						</li>
					);
				})}
			</ol>
			<div className="ds-month-bars-axis" aria-hidden="true">
				<span>{first}</span>
				<span data-now>{last}</span>
			</div>
		</div>
	);
}

/** state-card: a card that says what will appear, with the one action that fills it. */
function EmptyCard({ title, action }: { title: string; action: ReactNode }) {
	return (
		<div className="ds-state-card">
			<p className="ds-state-card-title">{title}</p>
			<div className="ds-state-card-action adm-dash__action">{action}</div>
		</div>
	);
}

/** skeleton-css shapes, still and named by their container. */
const Line = ({ chars }: { chars?: number }) => (
	<span
		className="ds-skeleton-line"
		aria-hidden="true"
		style={chars === undefined ? undefined : ({ '--ds-chars': chars } as CSSProperties)}
	/>
);
const Figure = ({ chars }: { chars: number }) => (
	<span
		className="ds-skeleton-figure"
		aria-hidden="true"
		style={{ '--ds-chars': chars } as CSSProperties}
	/>
);

// ---------- the balance card ----------------------------------------------------------------

/**
 * the card's head: what it is and, where there is one, when it was read. its word is hidden from a
 * reader, who has heard it already as the card's heading: the heading stands outside the read, so
 * the skeleton, which draws no head, keeps it too.
 */
function BalanceHead({ children }: { children?: ReactNode }) {
	return (
		<div className="adm-dash__head">
			<span className="adm-dash__label" aria-hidden="true">
				<Mark name="wallet" />
				Balance
			</span>
			{children}
		</div>
	);
}

function BalanceSkeleton() {
	return (
		<div
			className="ds-skeleton adm-dash__card-in"
			role="status"
			aria-busy="true"
			aria-label="Loading the balance"
		>
			<Line chars={8} />
			<Figure chars={9} />
			<Line />
			<div className="adm-dash__facts">
				<Line chars={9} />
				<Line chars={9} />
				<Line chars={9} />
			</div>
		</div>
	);
}

/** the card of a balance that could not be read: a dash, and Retry, which keeps the reader on the card. */
function BalanceFailed({ keepFocus }: { keepFocus: () => void }) {
	const revalidator = useRevalidator();
	return (
		<>
			<BalanceHead />
			<div className="adm-dash__retry">
				<Described tip="Balance unavailable" className="adm-dash__figure" tone="attention" named>
					<span role="img" aria-label="Balance unavailable">
						{MISSING}
					</span>
				</Described>
				<Button
					type="button"
					onClick={() => {
						// the press is about to be replaced by the skeleton, and a focused element that leaves the
						// page drops focus on the body: the card is the one thing that stays.
						keepFocus();
						void revalidator.revalidate();
					}}
					aria-busy={revalidator.state === 'loading' ? true : undefined}
				>
					Retry
				</Button>
			</div>
		</>
	);
}

function BalanceCard({ balance }: { balance: Extract<BalanceView, { failed: false }> }) {
	const clock = useClock();
	const { time, full } = clock(balance.asOf);
	const money = (minor: number) => formatMinor(minor, balance.currency);
	const belowMinimum =
		balance.nextPayout === null &&
		balance.availableMinor > 0 &&
		balance.availableMinor < balance.payoutMinimumMinor;
	const noPayout = balance.noNextPayout && balance.availableMinor > 0;
	const facts = [
		{ key: 'savings', label: 'Savings', minor: balance.savingsMinor },
		{ key: 'investments', label: 'Investments', minor: balance.investmentsMinor }
	].filter((fact) => fact.minor > 0);
	return (
		<>
			<BalanceHead>
				<Described tip={`As of ${full}`} tone={balance.stale ? 'attention' : undefined}>
					<time dateTime={balance.asOf}>{time}</time>
				</Described>
			</BalanceHead>
			<Described tip="Available for the next payout" className="adm-dash__figure adm-num">
				{money(balance.availableMinor)}
			</Described>
			<SplitBar
				label="Available and pending"
				segments={[
					{
						name: 'Available',
						value: balance.availableMinor,
						figure: money(balance.availableMinor),
						tone: 'strong'
					},
					{
						name: 'Pending',
						value: balance.pendingMinor,
						figure: money(balance.pendingMinor),
						tone: 'soft'
					}
				]}
			/>
			<div className="adm-dash__facts">
				{belowMinimum ? (
					<div className="adm-dash__fact adm-dash__fact--wide">
						<span className="adm-dash__label">
							<Mark name="calendar" />
							Next payout
						</span>
						<TickBar
							label="Progress to the payout minimum"
							text={`${money(balance.availableMinor)} of ${money(balance.payoutMinimumMinor)}`}
							value={balance.availableMinor}
							max={balance.payoutMinimumMinor}
							tip={`${money(balance.payoutMinimumMinor - balance.availableMinor)} more until the next payout`}
						/>
					</div>
				) : (
					<div className="adm-dash__fact">
						<span className="adm-dash__label">
							<Mark name="calendar" />
							Next payout
						</span>
						{balance.nextPayout === null ? (
							<Described
								tip="No payout scheduled"
								className="adm-dash__fact-value adm-dash__fact-value--strong adm-num"
								tone={noPayout ? 'attention' : undefined}
							>
								{MISSING}
							</Described>
						) : (
							<span className="adm-dash__fact-value adm-dash__fact-value--strong adm-num">
								{payoutDay(balance.nextPayout.date)}
							</span>
						)}
					</div>
				)}
				{facts.map((fact) => (
					<div key={fact.key} className="adm-dash__fact">
						<span className="adm-dash__label">{fact.label}</span>
						<span className="adm-dash__fact-value adm-num">{money(fact.minor)}</span>
					</div>
				))}
			</div>
			<a
				className="adm-dash__manage"
				href={balance.manageUrl}
				target="_blank"
				rel="noopener noreferrer"
			>
				Manage payouts on better.giving
				<span className="ds-sr-only"> (opens in a new tab)</span>
				<Mark name="external-link" />
			</a>
		</>
	);
}

/**
 * the hosted hero: the page is drawn and the card holds its skeleton until the sponsor answers. a
 * revalidation runs in a transition, and a boundary that has shown its content keeps it through one,
 * so the boundary is keyed on the read: each load's `at` mounts a new one, which shows its skeleton.
 */
function Balance({ balance, at }: { balance: Promise<BalanceView>; at: string | undefined }) {
	const card = useRef<HTMLElement>(null);
	const keepFocus = () => card.current?.focus();
	return (
		// the card itself never remounts, so a focus placed on it survives a Retry's skeleton and the
		// answer after it.
		<section
			ref={card}
			tabIndex={-1}
			className="ds-card adm-dash__card"
			aria-labelledby="dashboard-balance"
		>
			<h2 id="dashboard-balance" className="ds-sr-only">
				Balance
			</h2>
			<Suspense key={at} fallback={<BalanceSkeleton />}>
				<Await resolve={balance} errorElement={<BalanceFailed keepFocus={keepFocus} />}>
					{(read) =>
						read.failed ? <BalanceFailed keepFocus={keepFocus} /> : <BalanceCard balance={read} />
					}
				</Await>
			</Suspense>
		</section>
	);
}

// ---------- the raised card -----------------------------------------------------------------

/** 'Dec 1–5' for this month so far, 'Nov 1–5' for the same days of the last. */
const spanText = (month: string, through: number) => `${month} 1–${through}`;

/** the change in what was raised, against the same days of last month. none where neither side raised anything. */
function raisedDelta(data: DashboardData) {
	const { monthToDate: now, span } = data;
	const before = now.previous.raisedMinor;
	if (now.raisedMinor === 0 && before === 0) return null;
	const current = spanText(span.month, span.through);
	const previous = spanText(span.previousMonth, span.previousThrough);
	if (now.tinyBase) {
		return (
			<Delta
				tone="was"
				value={formatMinor(before, data.currency)}
				tip={`${previous}: ${formatMinor(before, data.currency)}`}
			/>
		);
	}
	const percent = Math.round((Math.abs(now.raisedMinor - before) / before) * 100);
	const flagged = isFlagged(now);
	const direction = now.raisedMinor >= before ? 'up' : 'down';
	return (
		<Delta
			tone={flagged ? 'flagged' : 'neutral'}
			direction={percent === 0 && !flagged ? undefined : flagged ? 'down' : direction}
			value={`${percent}%`}
			baseline={`vs ${span.previousMonth}`}
			tip={`${current}: ${formatMinor(now.raisedMinor, data.currency)}. ${previous}: ${formatMinor(before, data.currency)}.`}
		/>
	);
}

function RaisedCard({ data }: { data: DashboardData }) {
	const { span, series } = data;
	const flagged = isFlagged(data.monthToDate);
	const empty = series.points.every((points) => points === 0);
	const running = `${spanText(span.month, span.through)}: ${formatMinor(data.monthToDate.raisedMinor, data.currency)} so far`;
	return (
		<section className="ds-card adm-dash__card" aria-labelledby="dashboard-raised">
			<div className="adm-dash__head">
				<h2 id="dashboard-raised" className="adm-dash__label adm-dash__title">
					<Mark name="hand-heart" />
					{`Raised in ${data.month}`}
				</h2>
				<span className="adm-dash__aside">
					{raisedDelta(data)}
					{flagged ? (
						<Button as={Link} to={NEW_CAMPAIGN} size="sm">
							New campaign
						</Button>
					) : null}
				</span>
			</div>
			<Described
				tip={`${spanText(span.month, span.through)}, ${span.year}`}
				className="adm-dash__figure adm-num"
			>
				{data.raisedMonth}
			</Described>
			{empty ? (
				<EmptyCard
					title="Raised per month appears here"
					action={
						<Button as={Link} to={NEW_CAMPAIGN}>
							New campaign
						</Button>
					}
				/>
			) : (
				<MonthBars
					label="Raised by month"
					points={series.points}
					labels={series.labels}
					currency={data.currency}
					unfinished={running}
				/>
			)}
		</section>
	);
}

// ---------- by form (self-hosted) -----------------------------------------------------------

function ByFormCard({ data }: { data: DashboardData }) {
	// a hosted site has no list at all; a self-hosted one always has the card, empty or not.
	if (data.byForm === undefined) return null;
	const rows = [...data.byForm].sort((a, b) => b.raisedMinor - a.raisedMinor);
	const total = rows.reduce((sum, row) => sum + row.raisedMinor, 0);
	return (
		<section className="ds-card adm-dash__card" aria-labelledby="dashboard-by-form">
			<div className="adm-dash__head">
				<h2 id="dashboard-by-form" className="adm-dash__title">
					By form
				</h2>
				<span className="adm-dash__aside">
					<span>30 days</span>
					<Link to={href('/admin/forms')} aria-label="All forms">
						All
					</Link>
				</span>
			</div>
			{rows.length === 0 ? (
				<EmptyCard
					title="Forms with a gift in the last 30 days appear here"
					action={<CopyWithBox url={data.donateUrl} />}
				/>
			) : (
				<ul className="adm-dash__ranked" aria-label="Raised by form over 30 days">
					{rows.map((row) => {
						const share = shareOf(row.raisedMinor, total);
						return (
							<li key={row.formId ?? 'none'} className="adm-dash__rank">
								<span className="adm-dash__rank-name">{row.name ?? 'No form'}</span>
								<span className="adm-dash__rank-amount adm-num">
									{formatMinor(row.raisedMinor, data.currency)}
								</span>
								<span className="adm-dash__rank-share adm-num">{`${Math.round(share)}%`}</span>
								<span className="ds-split-bar-track adm-dash__rank-track" aria-hidden="true">
									<i
										className="ds-split-bar-seg"
										data-tone="strong"
										style={{ '--ds-split': share } as CSSProperties}
									/>
									{/* the rest of what was raised, so the share is a share of a whole and not a full bar. */}
									{share < 100 ? (
										<i
											className="ds-split-bar-seg"
											data-tone="soft"
											style={
												{ '--ds-split': Math.round((100 - share) * 100) / 100 } as CSSProperties
											}
										/>
									) : null}
								</span>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

// ---------- recent gifts ----------------------------------------------------------------------

/** the first letter of the first and the last word of a name, as the avatar draws them. */
export function initialsOf(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	const first = words[0]?.[0] ?? '';
	const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
	return `${first}${last}`.toUpperCase();
}

/**
 * the copy press for the donation page's address. where the clipboard refuses, the caller shows
 * `LinkBox`: the press never draws it, since a press in a header row has no room to grow into and
 * a box put there would cover its own "Copy blocked".
 */
function CopyPress({
	url,
	onBlocked,
	worded
}: {
	url: string;
	onBlocked: () => void;
	worded: boolean;
}) {
	const name = 'Copy donation page link';
	return worded ? (
		<CopyControl
			text={url}
			wording={name}
			wayOut="The link is shown below this button, to copy by hand."
			onBlocked={onBlocked}
			copied="Link copied"
		/>
	) : (
		<CopyControl text={url} label={name} copied="Link copied" onBlocked={onBlocked} />
	);
}

/** the address in a readonly box that selects itself on focus, on a line of its own. */
function LinkBox({ url }: { url: string }) {
	return (
		<input
			type="text"
			readOnly
			value={url}
			aria-label="Donation page link"
			className="ds-field-input adm-field__box adm-dash__link"
			onFocus={(event) => event.currentTarget.select()}
		/>
	);
}

/** the worded press of an empty card, with the box under it where the clipboard refuses. */
function CopyWithBox({ url }: { url: string }) {
	const [refused, setRefused] = useState(false);
	return (
		<>
			<CopyPress url={url} worded onBlocked={() => setRefused(true)} />
			{refused ? <LinkBox url={url} /> : null}
		</>
	);
}

function RecentGifts({ data }: { data: DashboardData }) {
	const day = useDay();
	// the refused press is in the head's row, so its box stands under the head, on its own line.
	const [refused, setRefused] = useState(false);
	const tipBase = useId();
	return (
		<section className="ds-card adm-dash__card" aria-labelledby="dashboard-recent">
			<div className="adm-dash__head">
				<h2 id="dashboard-recent" className="adm-dash__title">
					Recent gifts
				</h2>
				<span className="adm-dash__aside">
					{data.noGiftInSevenDays ? (
						<>
							<Described tip="No gift in 7 days" tone="attention" className="adm-dash__flag" named>
								<Mark name="triangle-alert" label="No gift in 7 days" />
							</Described>
							<CopyPress url={data.donateUrl} worded={false} onBlocked={() => setRefused(true)} />
						</>
					) : null}
					{data.recentGifts.length > 0 ? (
						<Link to={href('/admin/donations')} aria-label="All donations">
							All
						</Link>
					) : null}
				</span>
			</div>
			{refused && data.noGiftInSevenDays ? <LinkBox url={data.donateUrl} /> : null}
			{data.recentGifts.length === 0 ? (
				<EmptyCard
					title="Gifts appear here after the first one"
					action={<CopyWithBox url={data.donateUrl} />}
				/>
			) : (
				<ul className="ds-list-rows" aria-label="Recent gifts">
					{data.recentGifts.map((gift) => {
						const tip = `${tipBase}-${gift.id}`;
						return (
							<li key={gift.id} className="ds-list-row">
								<span className="ds-list-row-avatar">
									<span className="ds-avatar" aria-hidden="true">
										<span>{initialsOf(gift.donorName)}</span>
									</span>
								</span>
								<span className="ds-list-row-main">
									<span className="ds-list-row-title">
										<span className="ds-list-row-text">{gift.donorName}</span>
										{gift.repeating ? (
											<>
												<button
													type="button"
													className="ds-list-row-glyph"
													aria-label="Recurring"
													data-ds-tip={tip}
												>
													<Mark name="repeat" />
												</button>
												<Tip id={tip} hidden>
													Recurring
												</Tip>
											</>
										) : null}
									</span>
									{gift.formName === null ? null : (
										<span className="ds-list-row-note">
											<span className="ds-list-row-text">{gift.formName}</span>
										</span>
									)}
								</span>
								<span className="ds-list-row-date">{day(gift.receivedAt)}</span>
								<span className="ds-list-row-amount adm-num">
									{formatMinor(gift.amountMinor, gift.currency)}
								</span>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

// ---------- the stat rows ---------------------------------------------------------------------

function Stat({
	mark,
	label,
	delta,
	quiet,
	children
}: {
	mark: 'list' | 'repeat' | 'users' | 'book-open';
	label: string;
	delta?: ReactNode;
	/** the figure the books are summed to, which is read after the counts. */
	quiet?: true | undefined;
	children: ReactNode;
}) {
	return (
		<li className="adm-dash__stat">
			<span className="adm-dash__label">
				<Mark name={mark} />
				{label}
			</span>
			{delta ?? <span />}
			<span
				className={`adm-dash__stat-value${quiet ? '' : ' adm-dash__stat-value--strong'} adm-num`}
			>
				{children}
			</span>
		</li>
	);
}

/** a count as '1 gift' or '17 gifts'. */
const giftCount = (count: number) => `${count} ${count === 1 ? 'gift' : 'gifts'}`;

function giftsDelta(data: DashboardData) {
	const { monthToDate: now, span } = data;
	const before = now.previous.gifts;
	if (now.gifts === 0 && before === 0) return undefined;
	const previous = spanText(span.previousMonth, span.previousThrough);
	if (now.tinyBase) {
		return <Delta tone="was" value={`${before}`} tip={`${previous}: ${giftCount(before)}`} />;
	}
	const change = now.gifts - before;
	return (
		<Delta
			tone="neutral"
			direction={change === 0 ? undefined : change > 0 ? 'up' : 'down'}
			value={`${Math.abs(change)}`}
			baseline={`vs ${span.previousMonth}`}
			tip={`${spanText(span.month, span.through)}: ${giftCount(now.gifts)}. ${previous}: ${giftCount(before)}.`}
		/>
	);
}

function Stats({ data }: { data: DashboardData }) {
	return (
		<section className="ds-card adm-dash__card" aria-label="Totals">
			<ul className="adm-dash__stats">
				<Stat mark="list" label={`Gifts in ${data.month}`} delta={giftsDelta(data)}>
					{data.giftsMonth}
				</Stat>
				<Stat mark="repeat" label="Active recurring gifts">
					{data.recurringActive === null ? (
						<Described tip="Recurring gifts could not be read" tone="attention">
							{MISSING}
						</Described>
					) : (
						data.recurringActive
					)}
				</Stat>
				<Stat
					mark="users"
					label="Total donors"
					delta={
						data.donors.thisMonth > 0 ? (
							<Delta
								tone="neutral"
								direction="up"
								value={`${data.donors.thisMonth}`}
								baseline="new"
								tip={`${data.donors.thisMonth} new this month`}
							/>
						) : undefined
					}
				>
					{data.donors.total}
				</Stat>
				<Stat mark="book-open" label="Raised all time" quiet>
					{data.raisedAll}
				</Stat>
			</ul>
		</section>
	);
}

// ---------- the page --------------------------------------------------------------------------

/** the cards: a hosted site leads with its balance, a self-hosted one with what it raised. */
function Cards({ data }: { data: DashboardData }) {
	return (
		<div className="adm-dash">
			<div className="adm-dash__col">
				{data.balance === undefined ? null : <Balance balance={data.balance} at={data.balanceAt} />}
				<RaisedCard data={data} />
				<ByFormCard data={data} />
			</div>
			<div className="adm-dash__col">
				<RecentGifts data={data} />
				<Stats data={data} />
			</div>
		</div>
	);
}

/** the screen: its heading with the page's actions, and the cards. */
export function DashboardScreen({ data }: { data: DashboardData }) {
	useTips();
	// the header's press cannot hold the box, so it stands under the header, the column's width.
	const [refused, setRefused] = useState(false);
	return (
		// one column and the column is what spaces it: every block below carries no margin of its own.
		// the wide measure, because two columns of cards stand side by side in it.
		<Column wide>
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					<div className="adm-dash__actions">
						<CopyPress url={data.donateUrl} worded={false} onBlocked={() => setRefused(true)} />
						{isFlagged(data.monthToDate) ? null : (
							<Button as={Link} to={NEW_CAMPAIGN}>
								New campaign
							</Button>
						)}
					</div>
				}
			/>
			{refused ? <LinkBox url={data.donateUrl} /> : null}
			{data.hasForms ? null : (
				<p>
					No donation forms yet. <Link to={href('/admin/forms/new')}>Create a donation form</Link>
				</p>
			)}
			<Cards data={data} />
		</Column>
	);
}
