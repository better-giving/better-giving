import { elementSnippet, runtimeSnippet } from '@better-giving/form/embed/snippet';
import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { CreateCard } from '@better-giving/operator/components/data/CreateCard';
import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { Column, List } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { getFormProps } from '@conform-to/react';
import { type MouseEvent, useEffect } from 'react';
import { data, Form, href, Link, useNavigate, useNavigation } from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { formStatusWord } from '$lib/admin/status-tones';
import { Tip } from '$lib/admin/tip';
import { formPress } from '$lib/admin/unreached';
import {
	type AdminActionData,
	boxProps,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { useTips } from '$lib/admin/use-tips';
import { formatMinor } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { defineForm, type RejectionStatus, WHICH_FORM } from '$lib/forms/definition';
import { ORIGINS_FORM_ID } from '$lib/forms/fields';
import { NEW_FORM_INPUT } from '$lib/forms/input-schema';
import { NEW_FORM } from '$lib/forms/new-form';
import { takesNoGifts } from '$lib/forms/readiness';
import { publishedOrigin, readAuthEnv, readPin } from '$lib/server/auth';
import { readConfigEnv } from '$lib/server/config/env';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { parseFormInput } from '$lib/server/forms/form-input';
import {
	createForm,
	disableForm,
	mintFormId,
	readForm,
	readForms,
	readOwningPage
} from '$lib/server/forms/queries';
import { formsReadiness } from '$lib/server/forms/readiness';
import { NO_SUCH_PROGRAM, pageOwnedRefusal } from '$lib/server/forms/refusals';
import { readGiftsThroughForms } from '$lib/server/ledger/queries';
import { readOrgProfile } from '$lib/server/org/queries';
import { readActivePrograms } from '$lib/server/programs/queries';
import { giftCount } from '$lib/supporter/area/copy';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.forms._index';

// the forms a deployment has, what each one has raised, and the snippet an operator pastes into
// their own site. the leading card asks for a new form in a dialog on `?new` and opens the form it
// makes; Disable asks on `?disable={id}`. every other change to a form is made on its own page.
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
// a form stored `live` while `takesNoGifts` is true says Not taking gifts. `publishedConfig` in
// `$lib/server/forms/published-config.ts` serves nothing in that state, and Active would say the
// form is taking gifts. the boolean is `formsReadiness` in `$lib/server/forms/readiness.ts` read
// through `takesNoGifts` in `$lib/forms/readiness.ts`, and it is the only reading of that block this
// list publishes. the block itself stands on the form's own page, where a form just made opens.
//
// an inactive form keeps its card, since this list is the way back to the page that turns it on.
//
// neither the database's type nor the `form` table is named in this route, and neither may be.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donation forms';

/** the address this screen answers on, which is also where its own question is asked and dropped. */
const SCREEN = href('/admin/forms');

const NEW_PARAM = 'new';
const DISABLE_PARAM = 'disable';

const CREATE_FORM_ID = 'form-create';
const DISABLE_FORM_ID = 'form-disable';
const FORM_IDS = [CREATE_FORM_ID, DISABLE_FORM_ID] as const;

/** the box Disable names its form in. */
const FORM_ID = 'form_id';

const FORM_CREATE = defineForm({ id: CREATE_FORM_ID, schema: NEW_FORM_INPUT });
const FORM_DISABLE = defineForm({
	id: DISABLE_FORM_ID,
	schema: z.object({ [FORM_ID]: z.string() })
});

const CREATE_UNREADABLE =
	'Nothing was created: this page did not submit an id for the form. Reload it, then try again.';
const CREATE_FAILED = 'Creating this form failed and nothing was saved. Try again.';
const DISABLE_FAILED = 'Disabling this form failed and nothing was changed. Try again.';
const DISABLE_GONE = 'Nothing was disabled: this form has been archived, or it no longer exists.';
const DISABLE_INACTIVE = 'Nothing was disabled: this form is already inactive.';

const DISABLED = 'disabled';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	// the forms, what each has raised, and the organisation row `formsReadiness` reads for the status
	// word.
	// a missing row is a blocker, not a failed load: `readOrgProfile` answers null. the cause itself
	// is logged, and the diagnostic is about the database rather than about the table, because what a
	// fresh deployment actually hits here is a schema that was never migrated.
	const db = context.get(database);
	let forms: Awaited<ReturnType<typeof readForms>>;
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	let given: Awaited<ReturnType<typeof readGiftsThroughForms>>;
	let programs: Awaited<ReturnType<typeof readActivePrograms>>;
	let named: Awaited<ReturnType<typeof readForm>>;
	let owner: Awaited<ReturnType<typeof readOwningPage>>;
	const creating = url.searchParams.has(NEW_PARAM);
	const disable = url.searchParams.get(DISABLE_PARAM);
	try {
		[forms, profile, programs, named, owner] = await Promise.all([
			readForms(db),
			readOrgProfile(db),
			creating ? readActivePrograms(db) : [],
			disable === null ? null : readForm(db, disable),
			disable === null ? null : readOwningPage(db, disable, Date.now())
		]);
		given = await readGiftsThroughForms(
			db,
			forms.map((form) => form.id)
		);
	} catch (e) {
		console.error('loading the donation forms page failed:', e);
		loadFailed('This page');
	}

	// taken after the reads, so a list that could not load burns no marker.
	const flash = await takeFlash(request, SAVED_FLASH);
	const [word, landedId] = flash?.marker.split(' ') ?? [];

	// where `BETTER_AUTH_URL` pins an address, the pasted block names it, whichever host this list is
	// read at.
	const origin = publishedOrigin(url, readPin(readAuthEnv(context.get(platform).env)));

	// an explicit projection rather than the rows. `revenue_account_id`, the timestamps and the
	// three JSON columns are none of this page's business — the screen that edits one reads those.
	const through = new Map(given.map((row) => [row.formId, row]));
	const listed = forms.map((form) => ({
		id: form.id,
		name: form.name,
		// the value, not a word: `FORM_STATUS_LABELS` in `$lib/forms/statuses.ts` is importable by a
		// component, so the page puts words to it and there is one copy of them.
		//
		// the status is shown and the snippet is not gated on it: a snippet pasted while its form is
		// inactive draws the form once it is active again.
		status: form.status,
		// neither what a donor may pay by nor how often a gift may repeat is on this list, and neither
		// is a column on a form: every form offers what `offeredRails` in
		// `$lib/server/forms/offered-rails.ts` and `offeredCadences` beside it read off the processor's
		// account, and the pledge rails Payments has on, stock once a ticker list is held, less what a
		// form that gives something back can't take (`$lib/server/forms/published-config.ts`), so a
		// per-form answer here would be a column read back as a decision nobody made.
		raisedMinor: through.get(form.id)?.raisedMinor ?? 0,
		gifts: through.get(form.id)?.gifts ?? 0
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

	return data(
		{
			creating: creating
				? {
						newId: mintFormId(),
						programs: programs.map(({ id, name }) => ({ value: id, label: name }))
					}
				: null,
			disabling:
				named !== null && named.status === 'live' && owner === null
					? { id: named.id, name: named.name }
					: null,
			undisabled: disable === null ? null : undisabled(disable),
			landed: word === DISABLED && landedId !== undefined ? { id: landedId } : null,
			// what the embed card is drawn from: the name it is titled with, the id the link out of it
			// points at and the two placements the card hands over — the row itself, so the card and
			// the list can only ever agree about the form they are both naming.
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
				element: elementSnippet(embedded.id)
			},
			forms: listed,
			// one boolean for the list: a stored live form says Not taking gifts while this holds.
			giftsBlocked: takesNoGifts(formsReadiness(profile, readConfigEnv(context.get(platform).env)))
		},
		flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } }
	);

	/** why the form asked about can't be disabled; null where it can. */
	function undisabled(id: string) {
		if (owner !== null) return { id, refusal: pageOwnedRefusal(owner) };
		if (named?.status === 'live') return null;
		return { id, refusal: named?.status === 'draft' ? DISABLE_INACTIVE : DISABLE_GONE };
	}
}

export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	switch (submittedForm(body, FORM_IDS)) {
		case CREATE_FORM_ID:
			return create();
		case DISABLE_FORM_ID:
			return disable();
	}

	async function create() {
		const submission = parseForm(body, FORM_CREATE);
		if (!submission.ok) {
			const id = FORM_CREATE.schema.shape.new_id.safeParse(body.get('new_id'));
			return invalid(400, submission.reject(id.success ? {} : { formErrors: [CREATE_UNREADABLE] }));
		}
		const { name, program_id, new_id: id } = submission.value;
		const parsed = parseFormInput({
			...NEW_FORM,
			name,
			status: 'live',
			program_mode: program_id === null ? 'none' : 'pinned',
			program_id: program_id ?? ''
		});
		if (!parsed.ok) {
			const refused = parsed.errors.name;
			return invalid(
				400,
				submission.reject(refused === undefined ? {} : { fieldErrors: { name: [refused] } })
			);
		}

		let made: Awaited<ReturnType<typeof createForm>>;
		try {
			made = await createForm(db, parsed.value, id);
		} catch (e) {
			console.error('making a donation form failed:', e);
			return invalid(500, submission.reject({ formErrors: [CREATE_FAILED] }));
		}
		if (made === null) {
			return invalid(400, submission.reject({ fieldErrors: { program_id: [NO_SUCH_PROGRAM] } }));
		}
		return redirectWithFlash(request, SAVED_FLASH, href('/admin/forms/:id', { id }), 'created');
	}

	async function disable() {
		const submission = parseForm(body, FORM_DISABLE);
		if (!submission.ok) return invalid(400, submission.reject());
		const id = submission.value[FORM_ID];
		const refuse = (status: RejectionStatus, text: string) =>
			invalid(status, submission.reject({ formErrors: [text] }));

		let disabled: Awaited<ReturnType<typeof disableForm>>;
		try {
			disabled = await disableForm(db, id);
		} catch (e) {
			console.error('disabling a donation form failed:', e);
			return refuse(500, DISABLE_FAILED);
		}
		if (typeof disabled === 'object') return refuse(404, pageOwnedRefusal(disabled.ownedBy));
		if (disabled === 'gone') {
			return refuse(400, `${DISABLE_GONE} Reload the page to see how it stands.`);
		}
		return redirectWithFlash(request, SAVED_FLASH, SCREEN, `${DISABLED} ${id}`);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

const asksDisable = (id: string) => `${SCREEN}?${DISABLE_PARAM}=${encodeURIComponent(id)}`;

type Data = Route.ComponentProps['loaderData'];

/** a card's name, where focus goes when a press left the form on the list. */
const nameId = (id: string) => `form-name-${id}`;

/** what the last press of `form` was refused with; nothing where it was not. */
const refusalOf = (form: { readonly id: string }, actionData: AdminActionData) =>
	resultFor(form, actionData)?.error?.['']?.at(-1);

/** a submit held while its own press is in flight, through the redirect's load as well. */
function useHeld(form: { readonly id: string }) {
	const navigation = useNavigation();
	const pressing =
		navigation.state !== 'idle' &&
		navigation.formAction?.split('?')[0] === SCREEN &&
		navigation.formData?.get(WHICH_FORM) === form.id;
	return {
		'aria-disabled': pressing,
		'aria-busy': pressing,
		onClick: (event: MouseEvent<HTMLButtonElement>) => {
			if (pressing) event.preventDefault();
		}
	};
}

/* the shape a form takes on this list, drawn hidden inside the create card so that card stands as
   tall as a record whether or not the deployment has one yet. it carries no link and no heading:
   the card is one press, and either would be a focusable node inside an `aria-hidden` subtree —
   `CreateCard`'s `ghost` prop says the rest. the press in it is a plain element wearing the press's
   classes for that same reason. */
const SAMPLE = (
	<div className="adm-record adm-record--raised">
		<div className="adm-record__head">
			<span className="adm-record__title">Form name</span>
			<div className="adm-record__end">
				<StatusWord tone="done">Active</StatusWord>
				<span className="ds-icon-bare ds-icon-bare-sm">
					<Mark name="code" />
				</span>
			</div>
		</div>
		<p className="adm-record__raised">
			<span className="adm-record__money">$0.00</span>
			<span>0 gifts</span>
		</p>
	</div>
);

// each record says what its form has raised. where a form is allowed is read on the form's own page:
// the deployment's own address is on every form (`formSites` in $lib/forms/sites.ts), so a list of
// sites here would open every record with the same one. the press beside the status opens the embed
// card, and what the card hands over is two placements rather than one block — the runtime, once per
// page, and the element, wherever the form appears — because that is the instruction an integrator is
// following, and both are a value somebody takes away rather than one they read down a list.
export default function DonationForms({ loaderData, actionData }: Route.ComponentProps) {
	const { creating, disabling, embedding, forms, giftsBlocked, landed, undisabled } = loaderData;
	const disableRefusal = refusalOf(FORM_DISABLE, actionData) ?? undisabled?.refusal;
	useTips();

	// the card's Disable is gone once its form is inactive, so focus goes to the form's name.
	useEffect(() => {
		if (landed === null) return;
		(document.getElementById(nameId(landed.id)) ?? document.querySelector('h1'))?.focus();
	}, [landed]);
	// a card drawn before the form was turned off elsewhere may still offer the Disable the loader
	// refuses, and the redraw takes that press away.
	const refused = undisabled?.id;
	useEffect(() => {
		if (refused !== undefined) document.querySelector('h1')?.focus();
	}, [refused]);
	useLandedToast(landed, landed === null ? null : 'Form deactivated');

	return (
		// one column and the column is what spaces it: every block below carries no margin of its
		// own, so one that is not rendered leaves no space behind it.
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			{disableRefusal === undefined || disabling !== null ? null : (
				<NotDisabled refusal={disableRefusal} />
			)}

			{/* no opening sentence, and the page is not missing one: what a snippet is for is said
			    where one is handed over — on the form's own page, over that form's slab, and in the
			    card a record's press opens — so an instruction here would be the same instruction read
			    before there is anything to act on. */}

			<List>
				{/* the way to add a form leads the list rather than standing over it, so an empty
				    deployment meets the same screen a full one does with one card fewer on it. */}
				<CreateCard as={Link} to={`${SCREEN}?${NEW_PARAM}`} preventScrollReset ghost={SAMPLE}>
					Create donation form
				</CreateCard>

				{forms.map((form) => {
					const standing = formStatusWord(form.status, giftsBlocked);
					return (
						// a form is a record rather than a run of paragraphs: its name against its status and
						// the press for its snippet, then what it has raised.
						//
						// the record is written out of the classes packages/operator/src/styles/adm.css
						// draws rather than mounted from the library's `RecordCard`, which holds no press
						// beside its status.
						//
						// the id is not a value on the card and must not become one. both presses are
						// already built from it — the name links to the form's own page, and the snippet's
						// carries it in the address it points at — so a row printing it would be one string
						// said again with no job.
						<section className="adm-record adm-record--raised" key={form.id}>
							<div className="adm-record__head">
								{/* the name is a plain link and takes the title's own type role, rather than
							    arriving at a button's and being pushed back out of it.

							    level 2, because a record on this list stands directly under the page's
							    `<h1>` the screen's heading draws, and nothing sits between them. how
							    loud the words are is `.adm-record__title`'s to say. */}
								<h2 className="adm-record__title">
									<Link id={nameId(form.id)} to={href('/admin/forms/:id', { id: form.id })}>
										{form.name}
									</Link>
								</h2>
								<div className="adm-record__end">
									{/* an active form this deployment cannot serve says Not taking gifts
								    (`formStatusWord` in $lib/admin/status-tones.ts). `readForms` leaves an
								    archived form off this list and keeps an inactive one on it. */}
									<StatusWord tone={standing.tone}>{standing.word}</StatusWord>
									{/* drawn on an inactive form as well, whose pasted snippet loads nothing until
								    the form is active again.

								    named for the record it acts on, for the reason the members list names
								    its per-row control: a screenful of presses all reading as the same act
								    is a list a reader has to walk to reach the one they came for. the tip
								    under the list is the same words for a pointer, so it is hidden. */}
									<Link
										className="ds-icon-bare ds-icon-bare-sm adm-record__snippet"
										to={`${SCREEN}?embed=${encodeURIComponent(form.id)}`}
										aria-label={`Get the snippet for ${form.name}`}
										data-ds-tip="tip-snippet"
									>
										<Mark name="code" />
									</Link>
								</div>
							</div>
							{/* net of what was given back, and a gift given back in full is not counted:
							    `readGiftsThroughForms` in $lib/server/ledger/queries.ts. */}
							<div className="adm-record__foot">
								<p className="adm-record__raised">
									{form.gifts === 0 ? (
										'No gifts yet'
									) : (
										<>
											<span className="adm-record__money">
												{formatMinor(form.raisedMinor, FORM_CURRENCY)}
											</span>
											<span>{giftCount(form.gifts)}</span>
										</>
									)}
								</p>
								{form.status === 'live' ? (
									<Link
										className="ds-text-btn ds-text-btn-destructive ds-text-btn-xs"
										to={asksDisable(form.id)}
										preventScrollReset
										aria-label={`Disable ${form.name}`}
									>
										Disable
									</Link>
								) : null}
							</div>
						</section>
					);
				})}
			</List>
			<Tip id="tip-snippet" hidden>
				Get the snippet
			</Tip>

			{embedding ? <EmbedCard form={embedding} /> : null}
			{creating === null ? null : <NewFormCard {...creating} actionData={actionData} />}
			{disabling === null ? null : <DisableConfirm form={disabling} refusal={disableRefusal} />}
		</Column>
	);
}

/**
 * one form's embed, in the top layer, drawn because the address says so.
 *
 * two numbered steps, one slab each, because the two halves go in different places: the runtime once
 * per page and the element wherever the form is to appear. a page already carrying the runtime — a
 * second form further down, a site-wide template — needs only the second, and one slab holding both
 * hid that.
 *
 * the numbers are text inside the sentences rather than an `<ol>`, so the card stays one flat stack
 * of prose and slabs under the dialog's own spacing. `.adm-steps` in
 * packages/operator/src/styles/adm.css is the ordered list an operator screen draws markers on, and
 * taking it here would put each slab inside a list item and the opening sentence — which is no step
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
 * this card writes nothing, so the sentence points at the page that does. it stands before the steps,
 * because a block pasted on a site the form does not list says only that it could not be loaded.
 */
function EmbedCard({
	form
}: {
	readonly form: NonNullable<Route.ComponentProps['loaderData']['embedding']>;
}) {
	const navigate = useNavigate();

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
				This form loads only on the sites it lists. Add another on{' '}
				<Link to={`${href('/admin/forms/:id', { id: form.id })}#${ORIGINS_FORM_ID}`}>
					the form&rsquo;s own page
				</Link>
				.
			</p>
			<p className="adm-prose">
				1. Add this once per page, just before <InlineCode>&lt;/body&gt;</InlineCode>.
			</p>
			{/* the two slabs are told apart by what each takes rather than by the record they are both
			    under: `CodeSlab` names its copy control `Copy the {label} for {record}`, so the caption
			    is what a reader meeting either control out of context has to go on. */}
			<CodeSlab label="script" record={form.name} content={form.runtime} copyable />
			<p className="adm-prose">2. Put this where the form should appear.</p>
			<CodeSlab label="element" record={form.name} content={form.element} copyable />
		</Modal>
	);
}

/** Create donation form's question, in the top layer while the address asks it. */
function NewFormCard({
	newId,
	programs,
	actionData
}: NonNullable<Data['creating']> & {
	readonly actionData: Route.ComponentProps['actionData'];
}) {
	const navigate = useNavigate();
	const held = useHeld(FORM_CREATE);
	const [form, fields] = useAdminForm(FORM_CREATE, actionData, {
		defaultValue: { program_id: '', name: '', new_id: newId }
	});
	const programError = fields.program_id.errors?.[0];
	const nameError = fields.name.errors?.[0];
	const refusal = form.errors?.[0];

	return (
		// stated, because the router's default is built from the address, which the server holds as
		// `?new=` and the browser as `?new`. still asking, so a refusal is drawn in the dialog.
		<Form
			method="post"
			action={`${SCREEN}?${NEW_PARAM}&index`}
			preventScrollReset
			{...getFormProps(form)}
		>
			<input {...whichForm(FORM_CREATE.id)} />
			<input type="hidden" name={fields.new_id.name} value={newId} />
			<Modal
				title="Create donation form"
				commit="Submit"
				commitProps={{ type: 'submit', ...held }}
				cancel="Cancel"
				cancelProps={{ as: Link, to: SCREEN, preventScrollReset: true }}
				onDismiss={() => navigate(SCREEN, { preventScrollReset: true })}
			>
				<div className="adm-stack">
					{programs.length === 0 ? (
						<input type="hidden" name={fields.program_id.name} value="" />
					) : (
						<SelectWithNote
							id={fields.program_id.id}
							name={fields.program_id.name}
							label={
								<>
									Select program<span className="adm-field__optional"> (optional)</span>
								</>
							}
							defaultValue={fields.program_id.defaultValue}
							options={[{ value: '', label: 'Select a program' }, ...programs]}
							error={programError === undefined ? undefined : <MarkedText text={programError} />}
						/>
					)}
					<Field
						label="Tag"
						required
						hint="A meaningful label to help you identify this form."
						placeholder="e.g. in mywebsite.com"
						{...boxProps(fields.name)}
						error={nameError === undefined ? undefined : <MarkedText text={nameError} />}
					/>
					{refusal === undefined ? null : (
						<Banner tone="blocker" word="Not created">
							<MarkedText text={refusal} />
						</Banner>
					)}
				</div>
			</Modal>
		</Form>
	);
}

/** Disable's question about one form, in the top layer while the address asks it. */
function DisableConfirm({
	form,
	refusal
}: {
	readonly form: NonNullable<Data['disabling']>;
	readonly refusal: string | undefined;
}) {
	const navigate = useNavigate();
	const held = useHeld(FORM_DISABLE);
	return (
		<Form method="post" action={`${asksDisable(form.id)}&index`} replace preventScrollReset>
			<input {...whichForm(FORM_DISABLE.id)} />
			<input type="hidden" name={FORM_ID} value={form.id} />
			<Modal
				title="Disable form"
				danger="Proceed"
				dangerProps={{ type: 'submit', ...held }}
				cancel="Cancel"
				cancelProps={{ as: Link, to: SCREEN, preventScrollReset: true }}
				onDismiss={() => navigate(SCREEN, { preventScrollReset: true })}
			>
				<div className="adm-stack">
					<p className="adm-prose">
						Are you sure you want to disable this form? It will no longer accept donations.
					</p>
					{refusal === undefined ? null : <NotDisabled refusal={refusal} />}
				</div>
			</Modal>
		</Form>
	);
}

const NotDisabled = ({ refusal }: { readonly refusal: string }) => (
	<Banner tone="blocker" word="Not disabled">
		<MarkedText text={refusal} />
	</Banner>
);
