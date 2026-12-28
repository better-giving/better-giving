import { getFormProps } from '@conform-to/react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Form } from 'react-router';
import { heldFor } from '$lib/admin/held-press';
import { useAdminForm } from '$lib/admin/use-admin-form';
import { SETTLE_MS } from '$lib/donate/sections/share';
import { FORM_CURRENCY, groupedEntry } from '$lib/forms/amounts';
import { defineForm } from '$lib/forms/definition';
import { SUPPORTER_STORY_MAX } from '$lib/supporters/input';
import { NoticeCard } from './cards';
import {
	giftCount,
	longDay,
	money,
	PHOTO_NOT_STORED,
	PUBLISH_PRESS,
	pageState,
	statusBadge
} from './copy';
import { CopyLink } from './copy-link';
import { EndDialog, endConsequence } from './end-dialog';
import { StoryField, TextField } from './field';
import { EDIT_FORM, INTENT, INTENTS } from './forms';
import { Mark } from './glyph';
import { PhotoField } from './photo-field';
import { type SupporterAccount, SupporterShell, type SupporterOrg } from './shell';
import { answered, boxOf, type FormResult } from './supporter-form';
import { usePressOnce } from './use-press-once';

// /fundraise/pages/:id: the one screen a supporter has for a page of theirs, and it is the form that
// edits it: their name, which signs every page of theirs, and this page's name, story, photo and
// goal. the address never changes once a page is out, so it is no box here.
//
// Save posts `intent=save` and the screen stays: the press reads Saved for `SETTLE_MS`, as Copy link
// reads Copied, and focus stays on it. a page not published yet has Publish too, which posts the
// same boxes, so what was typed is what goes out, and a line beside the presses says the page is
// hidden until then and when it is deleted. Enter in a box presses the first submit in the form, so
// Save stands before Publish: a publish can't be taken back. while staff have the page hidden, or
// the organisation has switched supporter campaigns off, Publish is held and that line says why.
// Cancel goes to My campaigns without saving.
//
// a badge by the heading says how the page stands, or one notice under it does: just published,
// closed to visitors because the organisation can take no gift, or hidden by staff, with staff's
// note word for word. a draft staff have hidden shows both. View page stands only where a visitor
// is shown the page (`opens`), and opens in a new tab, since this screen may hold words not saved
// yet. End campaign is last at every width, and its dialog says what an end does.

/** the form both presses post, as the route's action parses it. */
const EDIT = defineForm({ id: EDIT_FORM.id, schema: EDIT_FORM.schema });

/** one of the supporter's pages as the screen is seeded from it (`readOwnFundraiser`). */
export type EditedPage = {
	readonly name: string;
	readonly title: string;
	readonly goalMinor: number;
	readonly story: string;
	readonly photoId: string | null;
	/** an ended page has no edit screen. */
	readonly status: 'pending' | 'live';
	readonly hidden: boolean;
	/** the note staff left when they hid the page, passed on as written; null with none. */
	readonly hiddenNote: string | null;
	readonly raisedMinor: number;
	readonly gifts: number;
	readonly currency: string;
	/** ISO 8601: a time on the day a page not published yet is kept through; null for a live one. */
	readonly deletedAt: string | null;
	/**
	 * whether a visitor at `address` is shown the page (`visitorsCanOpen` in
	 * $lib/server/supporters/area.ts).
	 */
	readonly opens: boolean;
	/** the page's public path, `/f/…`. */
	readonly address: string;
	/** the page's whole address, what Copy link carries. */
	readonly url: string;
};

export type EditFundraiserProps = {
	readonly org: SupporterOrg;
	readonly account: SupporterAccount;
	readonly page: EditedPage;
	/** where to write about a hidden page; null leaves that sentence out. */
	readonly orgContactEmail: string | null;
	/** this visit is the first since the page was published. */
	readonly justPublished: boolean;
	/** whether the organisation takes supporter campaigns now, so a pending page may be published. */
	readonly publishOpen: boolean;
	/** where Cancel goes: My campaigns. */
	readonly listHref: string;
	readonly uploadUrl: string;
	readonly lastResult?: FormResult;
	/** the photo posted is one no stored image carries (`OwnEdit`'s `photo_missing`). */
	readonly photoMissing: boolean;
	/**
	 * when the last save landed (ms since the epoch, the route's clock), or null. each new value
	 * has the press read Saved.
	 */
	readonly savedAt: number | null;
	/** an `intent=save` post is in flight. */
	readonly saving: boolean;
	/** the last `intent=publish` failed. */
	readonly publishRefused: boolean;
	/** an `intent=publish` post is in flight. */
	readonly publishing: boolean;
	/** the last `intent=end` was refused. */
	readonly endRefused: boolean;
	/** an `intent=end` post is in flight. */
	readonly ending: boolean;
};

export function EditFundraiser({
	org,
	account,
	page,
	orgContactEmail,
	justPublished,
	publishOpen,
	listHref,
	uploadUrl,
	lastResult,
	photoMissing,
	savedAt,
	saving,
	publishRefused,
	publishing,
	endRefused,
	ending
}: EditFundraiserProps) {
	const [form, fields] = useAdminForm(EDIT, answered(EDIT, lastResult), {
		defaultValue: {
			name: page.name,
			title: page.title,
			goal: groupedEntry(page.goalMinor, FORM_CURRENCY),
			story: page.story,
			photo_id: page.photoId ?? ''
		}
	});
	const [photoWorking, setPhotoWorking] = useState(false);
	const onPhotoWorking = useCallback((working: boolean) => setPhotoWorking(working), []);
	const saved = useSaved(savedAt);
	const press = usePressOnce(saving || publishing, lastResult ?? savedAt);
	const state = pageState(page.status, page.hidden);
	const pending = page.status === 'pending';
	const held = !pending
		? null
		: page.hidden
			? `${org.name} has hidden this page.`
			: publishOpen
				? null
				: `${org.name} isn’t taking supporter campaigns right now.`;
	const publishable = pending && held === null;
	const publishFailed = publishable && publishRefused && !publishing;
	// a save reads the page again without the flash, and the link to share stays for the visit.
	const [published, setPublished] = useState(justPublished);
	if (justPublished && !published) setPublished(true);
	const live = published && state === 'live' && page.opens;
	// a draft keeps its badge, since no notice says it is one.
	const noticed = !pending && (page.hidden || live || !page.opens);
	const badge = statusBadge(page.status);
	const whyId = useId();
	const formProps = getFormProps(form);

	// a publish that lands while the screen is up takes its press away, so the reader goes to the
	// notice saying how the page stands.
	const liveNotice = useRef<HTMLElement>(null);
	const wasPublished = useRef(justPublished);
	useEffect(() => {
		if (justPublished && !wasPublished.current) liveNotice.current?.focus();
		wasPublished.current = justPublished;
	}, [justPublished]);

	const [asking, setAsking] = useState(false);
	const endPress = useRef<HTMLButtonElement>(null);

	return (
		<SupporterShell org={org} account={account}>
			<div className="sa-head sa-wide">
				<div className="sa-title">
					<h1 className="sa-h1">Edit campaign</h1>
					{noticed ? null : <span className={`ds-badge ds-badge-${badge.tone}`}>{badge.word}</span>}
				</div>
				{page.opens ? (
					<a
						className="ds-btn ds-btn-secondary"
						href={page.address}
						target="_blank"
						rel="noopener"
						aria-label="View page, opens in a new tab"
					>
						View page
						<Mark name="external-link" />
					</a>
				) : null}
			</div>

			<div className="sa-stack sa-wide">
				{state === 'live' && !page.opens ? (
					<NoticeCard
						tone="warning"
						title="Visitors can’t open your page right now"
						ref={liveNotice}
					>
						It opens once {org.name} can take gifts online.
					</NoticeCard>
				) : live ? (
					<NoticeCard
						tone="success"
						ref={liveNotice}
						title="Your page is live"
						className="ds-notice-card-inline"
						actions={<CopyLink url={page.url} className="ds-btn ds-btn-primary" />}
					>
						<span className="sa-address">{page.url}</span>
					</NoticeCard>
				) : null}
				{state === 'hidden' ? (
					<NoticeCard tone="warning" title={`${org.name} has hidden this page`}>
						<p>
							{pending
								? 'You can publish it once they show it again.'
								: 'It stays hidden until they show it again.'}
						</p>
						{page.hiddenNote === null ? null : <p>Note from staff: “{page.hiddenNote}”</p>}
						{orgContactEmail === null ? null : (
							<p>
								To ask about it, write to{' '}
								<a href={`mailto:${orgContactEmail}`}>{orgContactEmail}</a>.
							</p>
						)}
					</NoticeCard>
				) : null}

				<Form
					method="post"
					{...formProps}
					onSubmit={(event) => {
						if (photoWorking || !press.claim()) {
							event.preventDefault();
							return;
						}
						formProps.onSubmit(event);
						if (event.defaultPrevented) press.release();
					}}
					aria-label="Edit campaign"
					className="sa-plane sa-form"
				>
					<TextField box={boxOf(fields.name)} label="Your name" autoComplete="name" />
					<TextField box={boxOf(fields.title)} label="Campaign name" />
					<StoryField box={boxOf(fields.story)} label="Story" max={SUPPORTER_STORY_MAX} />
					<PhotoField
						id={fields.photo_id.id}
						name={fields.photo_id.name}
						photoId={page.photoId}
						uploadUrl={uploadUrl}
						error={photoMissing ? PHOTO_NOT_STORED : undefined}
						onWorking={onPhotoWorking}
					/>
					<TextField
						box={boxOf(fields.goal)}
						label="Amount to raise"
						prefix="$"
						inputMode="decimal"
					/>
					<div className="sa-foot">
						{page.deletedAt === null ? null : held === null ? (
							<p className="sa-quiet">
								Your page stays hidden until you publish it. We’ll delete it on{' '}
								<span className="sa-date">{longDay(page.deletedAt)}</span> if you don’t.
							</p>
						) : (
							<p className="sa-quiet">
								<span id={whyId}>{held}</span> We’ll delete your page on{' '}
								<span className="sa-date">{longDay(page.deletedAt)}</span> unless it’s published.
							</p>
						)}
						{publishFailed ? (
							<p className="sa-refused" id={whyId} role="alert">
								Couldn’t publish it. Try again.
							</p>
						) : null}
						<div className="sa-press">
							<div className="sa-row">
								<a className="ds-btn ds-btn-ghost" href={listHref}>
									Cancel
								</a>
								<button
									type="submit"
									name={INTENT}
									value={INTENTS.save}
									className={`ds-btn ${pending ? 'sa-save' : 'sa-save-changes'} ${pending || live ? 'ds-btn-secondary' : 'ds-btn-primary'}`}
									aria-busy={saving || undefined}
									data-done={saved}
								>
									{saved ? (
										<>
											<Mark name="tick" />
											Saved
										</>
									) : pending ? (
										'Save'
									) : (
										'Save changes'
									)}
								</button>
								{pending ? (
									<button
										type={publishable ? 'submit' : 'button'}
										name={INTENT}
										value={INTENTS.publish}
										className="ds-btn ds-btn-primary"
										aria-busy={publishing || undefined}
										aria-describedby={publishFailed ? whyId : undefined}
										{...(publishable ? {} : heldFor(whyId))}
									>
										{PUBLISH_PRESS}
									</button>
								) : null}
							</div>
							<span className="vh" role="status">
								{saved ? 'Saved' : null}
							</span>
						</div>
					</div>
				</Form>
			</div>

			<button
				ref={endPress}
				type="button"
				className="ds-btn ds-btn-destructive-outline sa-end"
				onClick={() => setAsking(true)}
			>
				End campaign
			</button>
			{asking ? (
				<EndDialog
					title={page.title}
					raised={`${money(page.raisedMinor, page.currency)} from ${giftCount(page.gifts)}`}
					consequence={endConsequence(page.status === 'live' && !page.hidden)}
					refused={endRefused}
					sending={ending}
					onCancel={() => setAsking(false)}
					fallbackFocus={endPress}
				/>
			) : null}
		</SupporterShell>
	);
}

/** true for `SETTLE_MS` after each new `savedAt`. */
function useSaved(savedAt: number | null): boolean {
	const [shownFor, setShownFor] = useState<number | null>(null);
	useEffect(() => {
		if (savedAt === null) return;
		setShownFor(savedAt);
		const gone = setTimeout(() => setShownFor(null), SETTLE_MS);
		return () => clearTimeout(gone);
	}, [savedAt]);
	return shownFor !== null && shownFor === savedAt;
}
