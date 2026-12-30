import registryBadge from '@better-giving/operator/registry/styles/badge-css.css?url';
import registryDialog from '@better-giving/operator/registry/styles/dialog-css.css?url';
import registryNoticeCard from '@better-giving/operator/registry/styles/notice-card-css.css?url';
import registryTextButton from '@better-giving/operator/registry/styles/text-button-css.css?url';
import registryTooltip from '@better-giving/operator/registry/styles/tooltip-css.css?url';
import { amountAfterRefunds, giftAmountRows } from '@better-giving/emails/gift-amount';
import { GLYPHS as FORM_GLYPHS } from '@better-giving/form/glyph';
import { MAX_EMPLOYER } from '@better-giving/form/v1';
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { Form, Link, useNavigation } from 'react-router';
import { formatMinor } from '../donations/money';
import { Modal } from '../modal';
import { imageSrc } from '../page/image-src';
import type { GiftCommitmentView, GiftPageView } from '../server/matching/views';
import type { CancelFailure } from '../server/recurring/stop';
import { usePressOnce } from '../supporter/area/use-press-once';
import * as copy from './copy';
import { PageRoot } from './page-root';
import { initials, type PageLogo, type PageLook } from './page-view';
import { isWordmark } from './site-nav';
import { donorPageLinks, FIELD_SHEETS } from './plain-page';
import { ProfileMark } from './sections/profile';
import { SETTLE_MS, ShareCard, type ShareProps } from './sections/share';

// the donor's own page for one gift, at /gift/{token}: the details their employer's giving portal
// asks for, the employer they named, that they filed it, and the repeating gift it is a charge of,
// with the cancel for it. no sign-in: the token is the key.
//
// a sibling of the plain donor pages in ./plain-page.tsx — the page root, its wash and the profile
// head's identity row — at the ended page's reading column, with the registry's notice card, badge,
// text button, dialog and tooltip linked beside the donor sheets (`giftPageLinks`).
//
// what renders of the gift is read off its stamps alone: the details unless it was refunded; the
// employer card on a live gift, one neither refunded nor voided, while its match is open or an
// employer is named, since a matched gift takes no new name (the action refuses it CLOSED); the
// filed card while nothing is filed, matched or voided, and a status row in its place once it is.
// a voided gift states that the request is closed and never why — the view carries no reason.
//
// the repeating gift reads off its own status, whatever became of this one charge: its amount and
// next day while it runs, and a notice in the card's place once it stopped. the button that cancels
// it stands last on the page, on a commitment that is running or that a processor can still revive.
//
// every post is a `<Form method="post">` to the page's own address with a flat `intent` field, and
// works without script: `employer` with one `employer` box, `filed` and `cancel` with nothing else.
// the cancel is asked about first, in a dialog, or without script in a card the server draws in the
// button's place (`?confirm=cancel`). with script, a press whose post is out is held — `aria-busy`
// and never `disabled`, so it keeps the focus — and its form refuses a second submit until the page
// the answer leads to is drawn; a blank Save is refused here, under the box, with the sentence the
// action refuses one with.

/** what the action answers a post with. `intent` places a refusal at the control that was pressed. */
export type GiftPageResult =
	| { readonly done: 'employer' | 'filed' | 'cancel' }
	| { readonly intent: 'employer' | 'filed'; readonly error: string }
	| { readonly intent: 'cancel'; readonly failed: CancelFailure };

export type GiftPageProps = {
	/** the organisation's display name; the filing rows carry its legal name. */
	readonly orgName: string;
	readonly logo: PageLogo | null;
	readonly look: PageLook;
	readonly gift: GiftPageView;
	/** the repeating gift this one is a charge of, `null` on a one-time gift. */
	readonly commitment: GiftCommitmentView | null;
	/** the address asks for the cancel's question on the page, as the button does without script. */
	readonly confirmCancel: boolean;
	/** the public page a donor can share, never this capability address; null, absent, or a refunded gift draws none. */
	readonly share?: ShareProps | null | undefined;
	readonly result?: GiftPageResult | undefined;
};

/**
 * the donor sheets with the registry's text box among their controls, for the employer box, and the
 * registry's notice card, badge, text button, dialog and tooltip before the page's own.
 */
export function giftPageLinks() {
	// the page's heading, `.gift-title`
	return donorPageLinks(
		[registryNoticeCard, registryBadge, registryTextButton, registryDialog, registryTooltip],
		FIELD_SHEETS,
		700
	);
}

// a gift's day as the copied details spell it (`formatDate` in packages/emails/src/format.ts): en-US
// and in UTC, the zone every stored instant is in, so the page and the pasted text name one day.
const DAY = new Intl.DateTimeFormat('en-US', {
	day: 'numeric',
	month: 'long',
	year: 'numeric',
	timeZone: 'UTC'
});
const DAY_IN_YEAR = new Intl.DateTimeFormat('en-US', {
	day: 'numeric',
	month: 'long',
	timeZone: 'UTC'
});
const day = (at: Date): string => DAY.format(at);
const dayInYear = (at: Date): string => DAY_IN_YEAR.format(at);
/** a day inside a sentence, which a line break never splits. */
const dayWhole = (at: Date): string => day(at).replaceAll(' ', '\u00a0');

// the gift's amount in `giftAmount`'s words and rule (packages/emails/src/templates/gift-amount.ts),
// as the reminder states it, with the figures spelled the way a screen spells money.
function amountStated({ amountMinor, givenMinor, currency }: GiftPageView['filing']): string {
	const left = formatMinor(amountMinor, currency);
	return amountMinor < givenMinor
		? amountAfterRefunds(left, formatMinor(givenMinor, currency))
		: left;
}

export function GiftPage({
	orgName,
	logo,
	look,
	gift,
	commitment,
	confirmCancel,
	share,
	result
}: GiftPageProps) {
	const refunded = gift.refundedAt !== null;
	const live = !refunded && gift.voidedAt === null;
	// matched counts as filed, and its row says the money arrived.
	const filedLine =
		gift.matchedAt !== null
			? copy.matchArrived(gift.employer, day(gift.matchedAt))
			: gift.filedAt !== null
				? copy.markedFiled(day(gift.filedAt))
				: null;
	const filed = filedLine !== null;
	const { filing } = gift;
	const refusal = result !== undefined && 'error' in result ? result : null;
	const saved =
		result !== undefined && 'done' in result && result.done === 'employer' ? result : null;
	const navigation = useNavigation();
	// a press is held until the page the answer leads to is drawn: the router keeps the post's
	// body through `loading`, so a press stays held between the answer and the reload it carries.
	const posting = (intent: 'employer' | 'filed' | 'cancel') =>
		navigation.state !== 'idle' && navigation.formData?.get('intent') === intent;

	const employerShown = useRef<HTMLDivElement | null>(null);
	const employerBox = useRef<HTMLInputElement | null>(null);
	const filedRow = useRef<HTMLDivElement | null>(null);
	const cancelledNotice = useRef<HTMLElement | null>(null);
	const moved = useRef<GiftPageResult | undefined>(undefined);
	const settled = navigation.state === 'idle';
	// a post's answer moves the caret to what it changed, or to the box it refused; a refused filed
	// or cancel press leaves it on the press, which the refusal describes. once for each answer, when
	// the router has settled: the answer is on the page before the fresh read that draws what changed.
	useEffect(() => {
		if (result === undefined || !settled || moved.current === result) return;
		moved.current = result;
		if ('done' in result) {
			const changed = { employer: employerShown, filed: filedRow, cancel: cancelledNotice };
			changed[result.done].current?.focus();
		} else if (result.intent === 'employer') employerBox.current?.focus();
	}, [result, settled]);

	return (
		<PageRoot brandColour={look.brandColour} layout="plain">
			<main className="stage gift">
				<div className="page-profile-id">
					<ProfileMark
						name={orgName}
						logo={
							logo === null
								? null
								: { src: imageSrc(logo.imageId), width: logo.width, height: logo.height }
						}
						wide={logo !== null && isWordmark(logo)}
						letters={initials(orgName)}
					/>
					<div className="page-profile-names">
						<p className="gift-org">{orgName}</p>
						{filing.ein === null ? null : (
							<p className="page-profile-ein">
								EIN <span className="page-profile-ein-number">{filing.ein}</span>
							</p>
						)}
					</div>
				</div>
				<header className="gift-head">
					<h1 className="gift-title">{copy.GIFT_HEADING}</h1>
					<p className="gift-sum">
						<span>
							{copy.giftSummary(
								// a gift refunded whole has nothing left to state beside the Refunded badge.
								refunded ? formatMinor(filing.givenMinor, filing.currency) : amountStated(filing),
								day(filing.givenAt)
							)}
						</span>
						{refunded ? (
							<span className="ds-badge ds-badge-outline">{copy.GIFT_REFUNDED_BADGE}</span>
						) : null}
					</p>
				</header>
				{gift.refundedAt !== null ? (
					<Notice
						tone="warning"
						title={copy.giftRefundedTitle(day(gift.refundedAt))}
						body={copy.GIFT_REFUNDED_BODY}
					/>
				) : gift.voidedAt !== null ? (
					<Notice tone="info" title={copy.GIFT_CLOSED_TITLE} body={copy.GIFT_CLOSED_BODY} />
				) : null}
				{commitment === null ? null : (
					<Commitment commitment={commitment} cancelledRef={cancelledNotice} />
				)}
				{refunded ? null : <FilingCard gift={gift} orgName={orgName} />}
				{live && (gift.matchedAt === null || gift.employer !== null) ? (
					<EmployerCard
						gift={gift}
						filed={filed}
						refusal={refusal?.intent === 'employer' ? refusal.error : null}
						saved={saved}
						pending={posting('employer')}
						result={result}
						shownRef={employerShown}
						boxRef={employerBox}
					/>
				) : null}
				{live && filedLine !== null ? (
					<FiledRow
						line={filedLine}
						seen={gift.matchedAt === null ? copy.orgCanSee(orgName) : null}
						rowRef={filedRow}
					/>
				) : null}
				{live && filedLine === null ? (
					<FiledCard
						orgName={orgName}
						refusal={refusal?.intent === 'filed' ? refusal.error : null}
						pending={posting('filed')}
						result={result}
					/>
				) : null}
				{!refunded && share != null ? <ShareCard {...share} /> : null}
				{commitment === null || commitment.status === 'cancelled' ? null : (
					<CancelCommitment
						commitment={commitment}
						orgName={orgName}
						onPage={confirmCancel}
						sending={posting('cancel')}
						result={result}
						cancelledRef={cancelledNotice}
					/>
				)}
			</main>
		</PageRoot>
	);
}

/** lucide's `info` and `triangle-alert` (https://lucide.dev, ISC), which the form's set does not carry. */
const GLYPHS = {
	...FORM_GLYPHS,
	info: ['M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0', 'M12 16v-4', 'M12 8h.01'],
	warning: [
		'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
		'M12 9v4',
		'M12 17h.01'
	]
} as const;

/** a mark beside words that name what it means, so out of the reading. */
function Mark({
	name,
	className
}: {
	readonly name: keyof typeof GLYPHS;
	readonly className?: string;
}) {
	return (
		<svg
			className={className}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			{GLYPHS[name].map((d) => (
				<path key={d} d={d} />
			))}
		</svg>
	);
}

/** the registry's notice card, on the page from its first paint and so with no role (its usage note). */
function Notice({
	tone,
	title,
	body,
	id,
	noticeRef
}: {
	readonly tone: 'info' | 'warning';
	readonly title: string;
	/** a paragraph, or one for each thing it says. */
	readonly body: string | readonly string[];
	/** with `noticeRef`, on a notice a post's answer moves the donor to. */
	readonly id?: string | undefined;
	readonly noticeRef?: RefObject<HTMLElement | null> | undefined;
}) {
	const titleId = useId();
	const paragraphs = [body].flat().map((words, at) => ({ words, id: `${titleId}-${at}` }));
	return (
		<section
			className={`ds-notice-card ds-notice-card-${tone}`}
			aria-labelledby={titleId}
			id={id}
			ref={noticeRef}
			tabIndex={noticeRef === undefined ? undefined : -1}
			aria-describedby={
				noticeRef === undefined ? undefined : paragraphs.map((paragraph) => paragraph.id).join(' ')
			}
		>
			<span className="ds-notice-card-icon">
				<Mark name={tone} className="gift-notice-mark" />
			</span>
			<div className="ds-notice-card-content">
				<div className="ds-notice-card-text">
					<h2 className="ds-notice-card-title" id={titleId}>
						{title}
					</h2>
					{paragraphs.map((paragraph) => (
						<p className="ds-notice-card-body" id={paragraph.id} key={paragraph.id}>
							{paragraph.words}
						</p>
					))}
				</div>
			</div>
		</section>
	);
}

function CardHead({
	id,
	title,
	hint,
	hintId
}: {
	readonly id: string;
	readonly title: string;
	readonly hint?: string | undefined;
	readonly hintId?: string | undefined;
}) {
	return (
		<div className="gift-card-head">
			<h2 className="gift-card-title" id={id}>
				{title}
			</h2>
			{hint === undefined ? null : (
				<p className="gift-hint" id={hintId}>
					{hint}
				</p>
			)}
		</div>
	);
}

type Copied = 'idle' | 'copied' | 'failed';

const COPY_MARK = { idle: 'copy', copied: 'tick', failed: 'alert' } as const satisfies Record<
	Copied,
	keyof typeof GLYPHS
>;
const COPY_WORDS: Record<Copied, string> = {
	idle: copy.COPY_DETAILS,
	copied: copy.DETAILS_COPIED,
	failed: copy.DETAILS_NOT_COPIED
};

/**
 * the paperwork, as rows and as the text Copy details writes. a row with no value is left out, as
 * `filingDetailsText` leaves it out of that text — the mailing address the one that ordinarily is.
 */
function FilingCard({ gift, orgName }: { readonly gift: GiftPageView; readonly orgName: string }) {
	const headingId = useId();
	const { filing } = gift;
	const receipt =
		filing.receiptSentAt === null
			? null
			: filing.receiptEmail === null
				? copy.receiptSent(dayWhole(filing.receiptSentAt))
				: copy.receiptEmailed(filing.receiptEmail, dayWhole(filing.receiptSentAt));
	const rows: [string, string | null, boolean][] = [
		[copy.FILING_LABELS.nonprofit, filing.nonprofit, false],
		[copy.FILING_LABELS.ein, filing.ein, true],
		[copy.FILING_LABELS.mailingAddress, filing.mailingAddress, false],
		...giftAmountRows(filing.amountMinor, filing.givenMinor, (minor) =>
			formatMinor(minor, filing.currency)
		).map(({ label, value }): [string, string, boolean] => [label, value, false]),
		[copy.FILING_LABELS.date, day(filing.givenAt), false],
		[copy.FILING_LABELS.receipt, receipt, false]
	];

	// the outcome is the press's own words and mark, and is said in a polite region rendered empty
	// from the first paint, keyed by the press so a second press inside the first one's moment is said
	// too; both settle after `SETTLE_MS`.
	const [copied, setCopied] = useState<Copied>('idle');
	const [press, setPress] = useState(0);
	const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(settle.current), []);
	const copyDetails = async () => {
		let landed: Copied;
		try {
			await navigator.clipboard.writeText(gift.copyText);
			landed = 'copied';
		} catch {
			landed = 'failed';
		}
		setCopied(landed);
		setPress((at) => at + 1);
		clearTimeout(settle.current);
		settle.current = setTimeout(() => setCopied('idle'), SETTLE_MS);
	};

	return (
		<section className="gift-card" aria-labelledby={headingId}>
			<CardHead id={headingId} title={copy.FILING_HEADING} hint={copy.filingHint(orgName)} />
			<dl className="gift-details">
				{rows.map(([label, value, mono]) =>
					value === null ? null : (
						<div className="gift-detail" key={label}>
							<dt>{label}</dt>
							<dd className={mono ? 'gift-mono' : undefined}>{value}</dd>
						</div>
					)
				)}
			</dl>
			<button type="button" className="ds-btn ds-btn-secondary" onClick={copyDetails}>
				<Mark name={COPY_MARK[copied]} />
				{COPY_WORDS[copied]}
			</button>
			<p className="vh" role="status">
				{copied === 'idle' ? null : (
					<span key={press}>
						{copied === 'copied' ? copy.DETAILS_COPIED : copy.DETAILS_NOT_COPIED}
					</span>
				)}
			</p>
		</section>
	);
}

/** a Change press: the name it was pressed beside, and the saved answer standing when it was. */
type Changing = { readonly employer: string; readonly savedUnder: GiftPageResult | null };

/**
 * the employer: a box to name them where nobody is named, and the name with its emails line where
 * someone is. Change opens the box over the name until a filed or matched gift, after which the
 * name stands as it is; Cancel closes it on the saved name.
 */
function EmployerCard({
	gift,
	filed,
	refusal,
	saved,
	pending,
	result,
	shownRef,
	boxRef
}: {
	readonly gift: GiftPageView;
	readonly filed: boolean;
	readonly refusal: string | null;
	/** the action's answer to a saved employer, a new object on every save. */
	readonly saved: GiftPageResult | null;
	readonly pending: boolean;
	/** the action's last answer, whichever post it was to, which lets a held press go. */
	readonly result: GiftPageResult | undefined;
	readonly shownRef: RefObject<HTMLDivElement | null>;
	readonly boxRef: RefObject<HTMLInputElement | null>;
}) {
	const headingId = useId();
	const { employer } = gift;
	// the box stays open over the name Change was pressed beside until a save answers — a new name,
	// or a fresh saved answer for the same one — while a refusal keeps it open to be corrected.
	const [changing, setChanging] = useState<Changing | null>(null);
	const editing =
		employer === null ||
		(!filed &&
			changing?.employer === employer &&
			(refusal !== null || saved === changing.savedUnder));
	// the box takes the caret on the press that opened it, and Change takes it back on Cancel; never
	// on a first paint, and never on a save, whose answer GiftPage moves the caret for.
	const opened = useRef(false);
	const cancelled = useRef(false);
	const change = useRef<HTMLButtonElement | null>(null);
	useEffect(() => {
		if (editing && opened.current) {
			opened.current = false;
			boxRef.current?.focus();
		} else if (!editing && cancelled.current) {
			cancelled.current = false;
			change.current?.focus();
		}
	}, [editing, boxRef]);

	if (!editing) {
		const remindOn =
			gift.reminderDueAt !== null && gift.remindedAt === null && !filed
				? dayInYear(gift.reminderDueAt)
				: null;
		return (
			<section className="gift-card" aria-labelledby={headingId}>
				<CardHead id={headingId} title={copy.EMPLOYER_HEADING} />
				<div className="gift-employer" tabIndex={-1} ref={shownRef}>
					<span className="gift-employer-name">{employer}</span>
					{/* read with the row when a save's answer puts the caret on it; the row closing over
					    the name is what a sighted donor sees. */}
					{saved === null ? null : <span className="vh">{copy.EMPLOYER_SAVED}</span>}
					{filed ? null : (
						<button
							ref={change}
							type="button"
							className="ds-text-btn ds-text-btn-primary"
							aria-label={copy.CHANGE_EMPLOYER_NAME}
							onClick={() => {
								opened.current = true;
								setChanging({ employer, savedUnder: saved });
							}}
						>
							{copy.CHANGE_EMPLOYER}
						</button>
					)}
				</div>
				{gift.packSentAt === null ? null : (
					<p className="gift-hint">{copy.employerEmailed(dayInYear(gift.packSentAt), remindOn)}</p>
				)}
			</section>
		);
	}

	return (
		<EmployerForm
			key={employer ?? ''}
			headingId={headingId}
			named={employer}
			refusal={refusal}
			pending={pending}
			result={result}
			boxRef={boxRef}
			onCancel={
				employer === null
					? null
					: () => {
							cancelled.current = true;
							setChanging(null);
						}
			}
		/>
	);
}

function EmployerForm({
	headingId,
	named,
	refusal,
	pending,
	result,
	boxRef,
	onCancel
}: {
	readonly headingId: string;
	readonly named: string | null;
	readonly refusal: string | null;
	readonly pending: boolean;
	readonly result: GiftPageResult | undefined;
	readonly boxRef: RefObject<HTMLInputElement | null>;
	/** closes the box on the saved name; `null` where nobody is named yet. */
	readonly onCancel: (() => void) | null;
}) {
	const boxId = useId();
	const hintId = useId();
	const refusalId = useId();
	const [typed, setTyped] = useState(named ?? '');
	const blank = typed.trim() === '';
	// a blank Save marks the box, and from then on the mark follows what is typed.
	const [checked, setChecked] = useState(false);
	const problem = checked && blank ? copy.EMPLOYER_BLANK : refusal;
	const press = usePressOnce(pending, result);
	// the hint is the no-employer card's; a donor changing a named employer has read it.
	const hint = named === null ? copy.EMPLOYER_HINT : undefined;
	const described = [hint === undefined ? null : hintId, problem === null ? null : refusalId]
		.filter((id) => id !== null)
		.join(' ');
	return (
		<Form
			method="post"
			className="gift-card"
			aria-labelledby={headingId}
			// a blank box is refused here with the caret put in it, and the action refuses one that
			// arrives without script; a second submit is refused until the first one's page is drawn.
			onSubmit={(event) => {
				if (blank) {
					event.preventDefault();
					setChecked(true);
					boxRef.current?.focus();
				} else if (!press.claim()) event.preventDefault();
			}}
		>
			<CardHead id={headingId} title={copy.EMPLOYER_HEADING} hint={hint} hintId={hintId} />
			<input type="hidden" name="intent" value="employer" />
			<div className="ds-field">
				<label className="ds-label" htmlFor={boxId}>
					{copy.EMPLOYER_LABEL}
				</label>
				<input
					ref={boxRef}
					className="ds-field-input"
					id={boxId}
					name="employer"
					autoComplete="organization"
					maxLength={MAX_EMPLOYER}
					value={typed}
					onChange={(event) => setTyped(event.target.value)}
					aria-describedby={described === '' ? undefined : described}
					aria-invalid={problem === null ? undefined : true}
				/>
				{problem === null ? null : (
					<p className="ds-field-err" id={refusalId}>
						{problem}
					</p>
				)}
			</div>
			<div className="gift-presses">
				{/* `aria-disabled` rather than `disabled` over a blank box or while a post is out, so Save
				    keeps the focus and a blank press still reaches the refusal above; over a blank box the
				    card's hint says why it is off. */}
				<button
					type="submit"
					className="ds-btn ds-btn-primary"
					aria-disabled={pending || blank || undefined}
					aria-describedby={blank && hint !== undefined ? hintId : undefined}
					aria-busy={pending || undefined}
				>
					{copy.SAVE_EMPLOYER}
				</button>
				{onCancel === null ? null : (
					<button type="button" className="ds-btn ds-btn-secondary" onClick={onCancel}>
						{copy.CANCEL_EMPLOYER}
					</button>
				)}
			</div>
		</Form>
	);
}

function FiledCard({
	orgName,
	refusal,
	pending,
	result
}: {
	readonly orgName: string;
	readonly refusal: string | null;
	readonly pending: boolean;
	readonly result: GiftPageResult | undefined;
}) {
	const headingId = useId();
	const refusalId = useId();
	const press = usePressOnce(pending, result);
	return (
		<Form
			method="post"
			className="gift-card"
			aria-labelledby={headingId}
			onSubmit={(event) => {
				if (!press.claim()) event.preventDefault();
			}}
		>
			<CardHead id={headingId} title={copy.FILED_HEADING} hint={copy.filedHint(orgName)} />
			<input type="hidden" name="intent" value="filed" />
			<button
				type="submit"
				className="ds-btn ds-btn-primary"
				aria-disabled={pending || undefined}
				aria-busy={pending || undefined}
				aria-describedby={refusal === null ? undefined : refusalId}
			>
				{copy.MARK_FILED}
			</button>
			{refusal === null ? null : (
				<p className="gift-refusal" id={refusalId}>
					{refusal}
				</p>
			)}
		</Form>
	);
}

/** the filed card once filed, or matched, which counts as filed. */
function FiledRow({
	line,
	seen,
	rowRef
}: {
	readonly line: string;
	/** who can see the stamp, under a filed one; a match is the organisation's own news. */
	readonly seen: string | null;
	readonly rowRef: RefObject<HTMLDivElement | null>;
}) {
	return (
		<div className="gift-card">
			<div className="gift-done" role="status" tabIndex={-1} ref={rowRef}>
				<Mark name="done" className="gift-done-mark" />
				<div className="gift-card-head">
					<p className="gift-done-line">{line}</p>
					{seen === null ? null : <p className="gift-hint">{seen}</p>}
				</div>
			</div>
		</div>
	);
}

/**
 * where the page opens for a donor without script: at the cancel's question, and after the cancel at
 * the notice that says it is done. one id, since one answer never holds both.
 */
const CANCEL_ID = 'cancel';

/** the repeating gift's block: a card while it runs, a notice in its place once it has stopped. */
function Commitment({
	commitment: { status, interval, amountMinor, currency, nextChargeAt },
	cancelledRef
}: {
	readonly commitment: GiftCommitmentView;
	readonly cancelledRef: RefObject<HTMLElement | null>;
}) {
	const headingId = useId();
	const amount = formatMinor(amountMinor, currency);
	if (status === 'cancelled') {
		return (
			<Notice
				tone="info"
				title={copy.commitmentCancelledTitle(interval)}
				body={copy.COMMITMENT_CANCELLED_BODY}
				id={CANCEL_ID}
				noticeRef={cancelledRef}
			/>
		);
	}
	if (status === 'lapsed') {
		return (
			<Notice
				tone="warning"
				title={copy.commitmentLapsedTitle(interval)}
				body={copy.commitmentLapsedBody(amount)}
			/>
		);
	}
	return (
		<section className="gift-card" aria-labelledby={headingId}>
			<CardHead id={headingId} title={copy.commitmentHeading(interval)} />
			<dl className="gift-details gift-details-short">
				<div className="gift-detail">
					<dt>{copy.COMMITMENT_AMOUNT}</dt>
					<dd>{amount}</dd>
				</div>
				{nextChargeAt === null ? null : (
					<div className="gift-detail">
						<dt>{copy.COMMITMENT_NEXT_CHARGE}</dt>
						<dd>{day(nextChargeAt)}</dd>
					</div>
				)}
			</dl>
		</section>
	);
}

/**
 * the button that cancels the repeating gift, and the question it asks before anything is posted.
 * the question is a dialog, on Keep first so Enter never cancels by accident; `onPage` draws it as a
 * card in the button's place, for a donor the button sent to the server.
 *
 * while the post is out nothing backs out of it: Keep and Escape are held with the press. a failure
 * is said over the buttons until the next press or the dialog closing, but one that would come back
 * the same holds the press until the page is loaded again. a processor this deployment cannot call
 * holds it from the start, and who to ask is said there with no failure, since nothing was tried.
 */
function CancelCommitment({
	commitment,
	orgName,
	onPage,
	sending,
	result,
	cancelledRef
}: {
	readonly commitment: GiftCommitmentView;
	readonly orgName: string;
	readonly onPage: boolean;
	readonly sending: boolean;
	readonly result: GiftPageResult | undefined;
	readonly cancelledRef: RefObject<HTMLElement | null>;
}) {
	const id = useId();
	const { interval, status, nextChargeAt } = commitment;
	const amount = formatMinor(commitment.amountMinor, commitment.currency);
	const opener = useRef<HTMLButtonElement | null>(null);
	const keep = useRef<HTMLButtonElement | null>(null);
	const [open, setOpen] = useState(false);
	/** the answer standing when the dialog last closed, not said again on reopening unless `refused`. */
	const [leftOn, setLeftOn] = useState<GiftPageResult>();
	const [refused, setRefused] = useState(false);
	const answered = result !== undefined && 'failed' in result ? result.failed : null;
	if (answered === 'refused' && !refused) setRefused(true);
	const held = refused || commitment.unreachable;
	const failure = sending ? null : refused ? 'refused' : result === leftOn ? null : answered;
	const press = usePressOnce(sending, result);
	// Keep on the card took its own link away with it, so the caret goes to the button drawn there.
	const wasOnPage = useRef(onPage);
	useEffect(() => {
		if (wasOnPage.current && !onPage) opener.current?.focus();
		wasOnPage.current = onPage;
	}, [onPage]);
	const close = () => {
		if (sending) return;
		setLeftOn(result);
		setOpen(false);
	};

	const question = copy.cancelQuestion(interval);
	const lines = (
		<div className="gift-ask-lines" id={`${id}-lines`}>
			<p>
				{status === 'lapsed'
					? copy.cancelStopsLapsed(amount, interval)
					: copy.cancelStops(
							amount,
							interval,
							nextChargeAt === null ? null : dayWhole(nextChargeAt)
						)}
			</p>
			<div className="gift-ask-rest">
				<p>{copy.CANCEL_KEEPS_PAST}</p>
				<p>{copy.CANCEL_IS_FINAL}</p>
			</div>
		</div>
	);
	const beside =
		failure === null && !held ? null : (
			<div
				className="gift-ask-beside"
				id={`${id}-beside`}
				role={failure === null ? undefined : 'alert'}
			>
				{failure === null ? null : (
					<p className="gift-ask-failed">
						{failure === 'unreached' ? copy.CANCEL_UNREACHED : copy.cancelFailed(interval)}
					</p>
				)}
				<p>{held ? copy.cancelAskOrg(orgName) : copy.cancelAgain(interval)}</p>
			</div>
		);
	const cancel = (
		<button
			// a held press posts nothing, with or without script.
			type={held ? 'button' : 'submit'}
			className="ds-btn ds-btn-destructive"
			aria-disabled={held || undefined}
			aria-busy={sending || undefined}
			aria-describedby={beside === null ? undefined : `${id}-beside`}
		>
			{copy.cancelCommitment(interval)}
		</button>
	);
	const form = {
		method: 'post',
		// a refusal leaves the page where the donor pressed; a cancel that lands moves them itself.
		preventScrollReset: true,
		onSubmit: (event: FormEvent) => {
			if (!press.claim()) event.preventDefault();
		}
	} as const;

	if (onPage) {
		return (
			<section className="gift-card gift-end" id={CANCEL_ID} aria-labelledby={`${id}-title`}>
				<div>
					<h2 className="gift-card-title" id={`${id}-title`}>
						{question}
					</h2>
					{lines}
					<div className="gift-ask-answer">
						{beside}
						<Form {...form} action={`?confirm=cancel#${CANCEL_ID}`} className="gift-presses">
							<input type="hidden" name="intent" value="cancel" />
							{cancel}
							<Link
								to="."
								className="ds-btn ds-btn-secondary"
								preventScrollReset
								aria-disabled={sending || undefined}
								onClick={(event) => {
									if (sending) event.preventDefault();
								}}
							>
								{copy.keepCommitment(interval)}
							</Link>
						</Form>
					</div>
				</div>
			</section>
		);
	}

	return (
		<>
			<form
				className="gift-end"
				action={`#${CANCEL_ID}`}
				onSubmit={(event) => {
					event.preventDefault();
					setOpen(true);
				}}
			>
				<input type="hidden" name="confirm" value="cancel" />
				<button ref={opener} type="submit" className="ds-btn ds-btn-destructive-outline">
					{copy.cancelCommitment(interval)}
				</button>
			</form>
			{open ? (
				<Modal
					role="alertdialog"
					labelledBy={`${id}-title`}
					// a failure is announced as it lands, so only a hold that nobody announces is read here.
					describedBy={held && failure === null ? `${id}-lines ${id}-beside` : `${id}-lines`}
					onDismiss={close}
					held={sending}
					initialFocus={keep}
					fallbackFocus={[opener, cancelledRef]}
					className="ds-dialog-panel gift-dialog"
				>
					<h2 className="ds-dialog-title" id={`${id}-title`}>
						{question}
					</h2>
					{lines}
					<div className="gift-ask-answer">
						{beside}
						<div className="ds-dialog-foot">
							<Form {...form} className="ds-dialog-actions">
								<input type="hidden" name="intent" value="cancel" />
								<button
									ref={keep}
									type="button"
									className="ds-btn ds-btn-secondary"
									aria-disabled={sending || undefined}
									onClick={close}
								>
									{copy.keepCommitment(interval)}
								</button>
								{cancel}
							</Form>
						</div>
					</div>
				</Modal>
			) : null}
		</>
	);
}
