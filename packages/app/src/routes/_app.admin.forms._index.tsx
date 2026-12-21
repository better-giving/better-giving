import { elementSnippet, runtimeSnippet } from '@better-giving/form/embed/snippet';
import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { CreateCard } from '@better-giving/operator/components/data/CreateCard';
import { Column, List } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { siteLabel } from '@better-giving/operator/origins';
import { formStatusWord } from '$lib/admin/status-tones';
import { useEffect, useRef } from 'react';
import { data, href, Link, useNavigate } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { anyBlocker } from '$lib/forms/readiness';
import { readConfigEnv } from '$lib/server/config/env';
import { loadFailed } from '$lib/server/db/load-failure';
import { CREATED_FLASH, takeFlash } from '$lib/server/flash';
import { readForms } from '$lib/server/forms/queries';
import { formsReadiness } from '$lib/server/forms/readiness';
import { readOrgProfile } from '$lib/server/org/queries';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.forms._index';

// the forms a deployment has, the sites each one is on, and the snippet an operator pastes into
// their own site. nothing is written here — every change to a form, its sites included, is made on
// the screens under `new` and `[id]`.
//
// **every form on this list gets its snippet, and none is withheld over what this deployment can
// charge.** a snippet is markup naming a form id; whether the key behind it can take a card is a
// fact about the deployment, and Payments is where it is read: each processor's card asks the
// account with the deployment's own keys and says which read failed (`unreadable` in
// $lib/server/payments/processor-cards.ts). a screen here could only ever withhold the snippet and
// point somewhere else, and the pointer is the half that goes stale.
//
// the residue is accepted rather than overlooked. a deployment whose payments are misconfigured
// hands out a snippet that looks right and says nothing on the org's own site: a broken deployment
// is quiet on the live site, and Payments is where you find out.
//
// a form stored `live` while `anyBlocker` is true says Not taking gifts. `publishedConfig` in
// `$lib/server/forms/published-config.ts` serves nothing in that state, and Live would say the
// form is taking gifts. the boolean is `formsReadiness` in `$lib/server/forms/readiness.ts` read
// through `anyBlocker` in `$lib/forms/readiness.ts`, and it is the only reading of that block this
// list publishes. the block itself stays on the screens that write a form: this list writes none,
// gates none, and withholds no snippet. the card that leads the list is a link that never gates.
//
// this file is deliberately thin. what reaches the database lives in
// `$lib/server/forms/queries.ts`; the only job here is a projection. neither the database's
// type (`Db` in $lib/server/db/client.ts) nor the `form` table object is named anywhere in this
// route, and neither may be.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donation forms';

/** the address this screen answers on, which is also where its own question is asked and dropped. */
const SCREEN = href('/admin/forms');

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	// the forms and the organisation row `formsReadiness` reads for the status word.
	// a missing row is a blocker, not a failed load: `readOrgProfile` answers null. the cause itself
	// is logged, and the diagnostic is about the database rather than about the table, because what a
	// fresh deployment actually hits here is a schema that was never migrated.
	const db = context.get(database);
	let forms: Awaited<ReturnType<typeof readForms>>;
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	try {
		[forms, profile] = await Promise.all([readForms(db), readOrgProfile(db)]);
	} catch (e) {
		console.error('loading the donation forms page failed:', e);
		loadFailed('This page');
	}

	// the form made by the redirect that landed here, if any — the one ./_app.admin.forms.new.tsx
	// sends after a successful write, so the outcome survives its POST-redirect-GET. it arrives as a
	// one-shot marker rather than in the address, and the header that comes back with it is what
	// clears it: this banner is drawn on the response that lands and on no reload after it.
	//
	// taken after the read above rather than before it, so a loader that could not reach the
	// database does not burn a marker no screen ever drew.
	//
	// matched against the list rather than rendered, so the id itself never reaches the page: an id
	// no row answers to puts no text of its own on the screen. a form that has since been archived
	// is off this list and reports nothing for the same reason.
	const landed = await takeFlash(request, CREATED_FLASH);
	const created = landed === null ? null : (forms.find((f) => f.id === landed.marker) ?? null);

	const burned = new Headers();
	if (landed !== null) burned.append('Set-Cookie', landed.clear);

	const origin = new URL(request.url).origin;

	// an explicit projection rather than the rows. `revenue_account_id`, the timestamps and the two
	// other JSON columns are none of this page's business — the screen that edits one reads those.
	const listed = forms.map((form) => ({
		id: form.id,
		name: form.name,
		// the value, not a word: `FORM_STATUS_LABELS` in `$lib/forms/statuses.ts` is importable by a
		// component, so the page puts words to it and there is one copy of them.
		//
		// the status is shown and the embed is not gated on it. a form is born `draft`, so
		// `status === 'live'` as a condition on the Embed control would render nothing at all on a
		// deployment whose forms are all new — which is the step this page exists to deliver.
		status: form.status,
		// neither what a donor may pay by nor how often a gift may repeat is on this list, and
		// neither is a fact about a form: every form offers whatever `offeredRails` in
		// `$lib/server/forms/offered-rails.ts` and `offeredCadences` beside it read off the
		// processor's account, so a per-form answer here would be a column read back as a decision
		// nobody made.
		origins: form.allowedOrigins
	}));

	// the form whose snippet the operator has asked to see, if any. the question is on the address
	// because a card an operator reloads, shares and backs out of belongs there — the same shape
	// ./_app.admin.members.tsx's removal asks its own question in.
	//
	// picked out of the projection above rather than read a second time, and matched the way the
	// marker is: an id no row answers to, a form archived since the address was copied and no
	// parameter at all all leave this `null`, so the card is never drawn over a form this screen is
	// not showing.
	const asked = url.searchParams.get('embed');
	const embedded = listed.find((form) => form.id === asked) ?? null;

	// the site that form's card is aimed at, named by the press the operator made at the foot of the
	// record. kept only when the matched form's own origins hold that exact string: the address is
	// anybody's to type, and a card naming a site the form does not list would be telling an operator
	// to paste into a page the served config refuses.
	//
	// taken off the row already in hand rather than read again, and the exact string rather than a
	// parsed host — what the served config matches an `Origin` against is the stored string.
	const aimed = url.searchParams.get('site');
	const site = embedded?.origins.find((origin) => origin === aimed) ?? null;

	return data(
		{
			// the outcome of the create next door: the new form's name, so the banner names it. `null`
			// on a plain visit. the name only — the record below is what says everything else about
			// it.
			created: created && { id: created.id, name: created.name },
			// what the embed card is drawn from: the name it is titled with, the id the link out of it
			// points at, the two placements the card hands over and the site it is aimed at — the row
			// itself, so the card and the list can only ever agree about the form they are both naming.
			//
			// built here rather than on the projection above, because the card is drawn over one form
			// and a string on every row is a string the browser is sent once per form to draw none of.
			// both halves come from `@better-giving/form/embed/snippet` and neither is spelled here:
			// what is pasted into an org's own HTML is a permanent contract, and a second spelling of
			// either half is where the surfaces that agree on it start to disagree.
			embedding: embedded && {
				id: embedded.id,
				name: embedded.name,
				runtime: runtimeSnippet(origin),
				element: elementSnippet(embedded.id),
				// the one site the card names in its closing sentence, or `null` for the sentence that
				// names the form's list instead.
				site
			},
			forms: listed,
			// one boolean for the list: a stored live form says Not taking gifts while this holds.
			// `anyBlocker` is the ladder the screens that write a form already use.
			giftsBlocked: anyBlocker(formsReadiness(profile, readConfigEnv(context.get(platform).env)))
		},
		// the header that burns the marker rides on the response that publishes it, so a reload of
		// this list announces nothing. a `Set-Cookie` from a loader is sent without this route
		// exporting `headers` — react router preserves that one header on its own
		// (react-router/docs/how-to/headers.md).
		{ headers: burned }
	);
}

/* the shape a form takes on this list, drawn hidden inside the create card so that card stands as
   tall as a record whether or not the deployment has one yet. it carries no link and no heading:
   the card is one press, and either would be a focusable node inside an `aria-hidden` subtree —
   `CreateCard`'s `ghost` prop says the rest. the presses in it are plain elements wearing the
   press's classes for that same reason. */
const SAMPLE = (
	<div className="adm-record">
		<div className="adm-record__head adm-record__head--marked">
			<span className="adm-record__mark">
				<Mark name="form" />
			</span>
			<span className="adm-record__title">Form name</span>
			<StatusWord tone="done">Live</StatusWord>
		</div>
		<ul className="adm-record__origins adm-record__foot adm-record__foot--sites">
			<li>
				<Button as="span" variant="soft" size="sm">
					example.org
				</Button>
			</li>
		</ul>
	</div>
);

// what this page owes is the forms this deployment has, the snippet an operator pastes into their
// own site, and a way to reach the screen that configures one. it writes no form: every change to a
// form happens on its own page.
//
// each record ends in the sites an operator has selected for that form, and every one of them is a
// press. a site's press opens the embed card aimed at that site, because what an operator came for
// is the block to paste into that page rather than a list of where the form is allowed. what the
// card hands over is two placements rather than one block — the runtime, once per page, and the
// element, wherever the form appears — because that is the instruction an integrator is following,
// and both are a value somebody takes away rather than one they read down a list.
//
// because it writes no form, it gates nothing. a live form whose deployment has a blocker says
// Not taking gifts beside its name, which is the one report this list makes of that state. the
// block that says which line stands stays on the screens under `new` and `[id]`, and the card
// that leads the list is a plain link that is never switched off.
//
// a value a form has not been given is stated as a fact about that form and never as a warning
// about it. a form nobody has selected a site on has no foot and no sentence about it, because a
// line that reads as a blocker on the one screen that cannot act on one sends an operator looking
// for the button that clears it.
export default function DonationForms({ loaderData }: Route.ComponentProps) {
	const { created, embedding, forms, giftsBlocked } = loaderData;

	// the notice arrives already holding its text, and a live region that arrives carrying its own
	// text is one insertion rather than a change: no reader announces it, and focus is still on
	// `<body>` after the press made next door. so a reader is moved to it, which reads it out on
	// arrival and puts them at the head of the list the new form is now on (WCAG 4.1.3).
	//
	// the attributes are on a block around the banner because `Banner` states its own role from its
	// tone and takes neither a ref nor a `tabIndex`. the block is what focus lands on and the
	// `role="status"` it wraps is what is read from it.
	//
	// keyed to the flag rather than to mount: the marker is one-shot, so it is true on the GET the
	// create redirected to and false on every visit after, and a revalidation that clears it moves
	// nobody.
	const announcing = created !== null;
	const notice = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (announcing) notice.current?.focus();
	}, [announcing]);

	return (
		// one column and the column is what spaces it: every block below carries no margin of its
		// own, so one that is not rendered leaves no space behind it.
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			{/* the outcome of the create next door, which redirected here with the new form's id. it
			    is the only outcome about a form this page reports and the only one it can: this page
			    writes no form, so every other thing that happens to one is reported on the screen
			    that did it.

			    one word and one name: what is worth saying about a form that has just been made is
			    that it is made and which one it is. the record below says everything else.

			    no guard against a rejected write sitting under it, and none is needed: this route
			    takes no write. */}
			{created ? (
				<div ref={notice} tabIndex={-1}>
					<Banner tone="done" word="Added">
						{created.name}.
					</Banner>
				</div>
			) : null}

			{/* no opening sentence, and the page is not missing one: what a snippet is for is said
			    where one is handed over — on the form's own page, over that form's slab, and in the
			    card a site's press opens — so an instruction here would be the same instruction read
			    before there is anything to act on. */}

			<List>
				{/* the way to add a form leads the list rather than standing over it, so an empty
				    deployment meets the same screen a full one does with one card fewer on it. the word
				    names what is created; `Add` stays the verb for the act, on the screen this opens
				    and in the banner that reports the write. */}
				<CreateCard as={Link} to={href('/admin/forms/new')} ghost={SAMPLE}>
					Create donation form
				</CreateCard>

				{forms.map((form) => {
					const standing = formStatusWord(form.status, giftsBlocked);
					return (
						// a form is a record rather than a run of paragraphs: its name and its status on one
						// baseline, then the places it is used, each one a press.
						//
						// the record is written out of the classes packages/operator/src/styles/adm.css
						// already draws rather than mounted from the library's `RecordCard`, which draws all
						// of this: the level is the caller's, the status word takes its tone, the mark is a
						// name from the closed set, and the origins are a foot of presses. adopting it is a
						// screen's change rather than a part's.
						//
						// the id is not a value on the card and must not become one. every press is already
						// built from it — the name links to the form's own page, and the foot carries it in
						// the addresses it points at — so a row printing it would be one string said again
						// with no job.
						<section className="adm-record" key={form.id}>
							<div className="adm-record__head adm-record__head--marked">
								{/* the glyph the rail carries for Donation forms ($lib/admin/destinations.ts),
							    so a card and the destination that reached it agree on sight. */}
								<span className="adm-record__mark">
									<Mark name="form" />
								</span>
								{/* the name is a plain link and takes the title's own type role, rather than
							    arriving at a button's and being pushed back out of it.

							    level 2, because a record on this list stands directly under the page's
							    `<h1>` the screen's heading draws, and nothing sits between them. how
							    loud the words are is `.adm-record__title`'s to say. */}
								<h2 className="adm-record__title">
									<Link to={href('/admin/forms/:id', { id: form.id })}>{form.name}</Link>
								</h2>
								{/* Live is the accent and Draft is the ochre of a form still waiting. a live
							    form this deployment cannot serve says Not taking gifts.
							    `formStatusWord` in $lib/admin/status-tones.ts. `readForms` leaves an
							    archived form off this list. */}
								<StatusWord tone={standing.tone}>{standing.word}</StatusWord>
							</div>

							{/* the foot: the sites an operator selected, in the form's own order.

						    each site is the registry's small soft button, as the forms list frame in the
						    design draws it, and its `<li>` is written here, one per site.

						    every press is drawn on a draft as well. a draft's pasted snippet loads nothing —
						    the served config refuses a draft — and that is not a state this screen can
						    repair: publishing is a press on the form's own page.

						    the role is stated for the reason `RecordCard` states it on the foot it draws:
						    no marker and a flex row, either of which stops a browser reporting this as a
						    list. removing the attribute re-opens the defect. */}
							{form.origins.length === 0 ? null : (
								<ul
									// biome-ignore lint/a11y/noRedundantRoles: no marker and a flex row, as above.
									role="list"
									aria-label="Sites"
									className="adm-record__origins adm-record__foot adm-record__foot--sites"
								>
									{form.origins.map((origin) => (
										// the site is what is pressed and the card it opens is aimed at it, so the
										// snippet an operator is about to paste names the page it is going into.
										//
										// named for the record it acts on, for the reason the members list names its
										// per-row control: a screenful of presses all reading as the same act is a
										// list a reader has to walk to reach the one they came for. the site is in
										// the name as well as in the press, so what is read out holds what is seen.
										<li key={origin}>
											<Button
												as={Link}
												variant="soft"
												size="sm"
												to={`${SCREEN}?embed=${encodeURIComponent(form.id)}&site=${encodeURIComponent(origin)}`}
												aria-label={`Embed ${form.name} on ${siteLabel(origin)}`}
											>
												{siteLabel(origin)}
											</Button>
										</li>
									))}
								</ul>
							)}
						</section>
					);
				})}
			</List>

			{embedding ? <EmbedCard form={embedding} /> : null}
		</Column>
	);
}

/**
 * one form's embed, in the top layer, drawn because the address says so.
 *
 * it is the first thing on this dashboard to spend the top layer on something that destroys
 * nothing: the operator asked for it and can leave it with a key, and what it holds is two values
 * to take away plus the one requirement they carry. ./_app.admin.members.tsx's removal is what the
 * layer is otherwise spent on.
 *
 * two numbered steps, one slab each, because the two halves go in different places: the runtime once
 * per page and the element wherever the form is to appear. a page already carrying the runtime — a
 * second form further down, a site-wide template — needs only the second, and one slab holding both
 * hid that.
 *
 * the numbers are text inside the sentences rather than an `<ol>`, so the card stays one flat stack
 * of prose and slabs under the dialog's own spacing. `.adm-steps` in
 * packages/operator/src/styles/adm.css is the ordered list an operator screen draws markers on, and
 * taking it here would put each slab inside a list item and the closing sentence — which is no step
 * — outside them.
 *
 * neither string is spelled on this screen. both are built in the loader from `runtimeSnippet` and
 * `elementSnippet` in `@better-giving/form/embed/snippet`, which is where the pasted block lives
 * because it is a permanent contract three surfaces agree on.
 *
 * no `<form>` around it — nothing in this card posts, and the way out is a link back to the
 * address the card was opened from.
 *
 * the requirement is stated rather than checked: the snippet loads on the sites the form lists, and
 * this card writes nothing, so the sentence points at the page that does.
 *
 * the site is named in that sentence when the press that opened the card carried one, and the
 * loader keeps it only when the form lists it: a card telling an operator to paste into a page the
 * served config refuses would be worse than one naming no page at all.
 */
function EmbedCard({
	form
}: {
	readonly form: NonNullable<Route.ComponentProps['loaderData']['embedding']>;
}) {
	const navigate = useNavigate();

	const ownPage = (
		<Link to={href('/admin/forms/:id', { id: form.id })}>the form&rsquo;s own page</Link>
	);

	// the site the press carried, said back: an operator with three sites reads where this paste is
	// going rather than checking the address bar for it. with no site — the address typed, the card
	// reloaded off a bookmark — the sentence names what the form is allowed on and where to widen
	// that.
	const closing =
		form.site === null ? (
			<>It loads only on the sites this form lists. Add the site on {ownPage}.</>
		) : (
			<>
				Paste this into <InlineCode>{form.site}</InlineCode>. It loads only on the sites this form
				lists. Add another on {ownPage}.
			</>
		);

	return (
		<Modal
			// the form is the card's subject, so its name is the whole title; the numbered steps under
			// it say what the card is for.
			title={form.name}
			// a `Link` rather than an anchor, so leaving the card is a navigation the router handles
			// rather than a full document load.
			exitProps={{ as: Link, to: SCREEN }}
			// Escape and a press on the ground mean what the way out means, and the state they are
			// dismissing is on the address rather than in this component.
			onDismiss={() => navigate(SCREEN)}
		>
			<p className="adm-prose">
				1. Add this once per page, just before <InlineCode>&lt;/body&gt;</InlineCode>.
			</p>
			{/* the two slabs are told apart by what each takes rather than by the record they are both
			    under: `CodeSlab` names its copy control `Copy the {label} for {record}`, so the caption
			    is what a reader meeting either control out of context has to go on. */}
			<CodeSlab label="script" record={form.name} content={form.runtime} copyable />
			<p className="adm-prose">2. Put this where the form should appear.</p>
			<CodeSlab label="element" record={form.name} content={form.element} copyable />
			<p className="adm-prose">{closing}</p>
		</Modal>
	);
}
