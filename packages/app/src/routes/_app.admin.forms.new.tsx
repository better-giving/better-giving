import { Button } from '@better-giving/operator/components/controls/Button';
import { Column, Section } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { getFormProps } from '@conform-to/react';
import type { MouseEvent } from 'react';
import { Form, href, Link, redirect, useNavigation } from 'react-router';
import { FormGivingFields } from '$lib/admin/forms/giving-fields';
import { FormNameFields } from '$lib/admin/forms/name-fields';
import { FormOriginsFields } from '$lib/admin/forms/origins-fields';
import { FormProgramFields } from '$lib/admin/forms/program-fields';
import { FormsReadiness } from '$lib/admin/forms/readiness';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { type CrumbHandle, ScreenHeading } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { insertWhenValid, useAdminForm } from '$lib/admin/use-admin-form';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { defineForm } from '$lib/forms/definition';
import { FORM_TEXT_FIELDS } from '$lib/forms/fields';
import { FORM_INPUT_FORM, FORM_INPUT_FORM_TICKED } from '$lib/forms/input-schema';
import { NEW_FORM } from '$lib/forms/new-form';
import { anyBlocker, LIVE_WITHHELD } from '$lib/forms/readiness';
import { STAFF_USER_ID } from '$lib/server/auth';
import { readConfigEnv } from '$lib/server/config/env';
import { invalid, parseForm } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import { CREATED_FLASH, redirectWithFlash } from '$lib/server/flash';
import { formInputValues, newSitesIn, parseFormInput } from '$lib/server/forms/form-input';
import { createForm, readFormSites } from '$lib/server/forms/queries';
import { formsReadiness } from '$lib/server/forms/readiness';
import { readOrgProfile } from '$lib/server/org/queries';
import { readActivePrograms } from '$lib/server/programs/queries';
import { levelFormWallets } from '$lib/server/payments/form-wallets';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.forms.new';

// making a donation form: read as a loader, written by an action. no client-side mutation path,
// per CLAUDE.md — what reaches the database goes through the action below and nothing else.
//
// this file and the screen that edits a form are the same screen read in two directions, and both
// are deliberately thin. what a form may be lives in `$lib/forms/input-schema.ts` and
// `$lib/server/forms/form-input.ts`, and what reaches the database lives in that folder's
// `queries.ts`; the only job here is turning a request into the first and a failure into a
// sentence.
//
// the schema and the parser run one after the other rather than one instead of the other, and the
// order is not interchangeable. the schema states every rule about a box that can be keyed to a box
// — every field rule, plus the two cross-field rules checked at the object level because each reads
// more than one box: the giving group's three, and the program group's pair;
// `parseFormInput` is the authority on what may be written and
// owns the rules that are left, which are the floor under the smallest gift and the two bounds being
// the right way round. its messages are merged onto the same rejection, so an operator meets every
// offending box in one pass whichever of the two refused it.

/**
 * the create form, stated once for the action that reads a body against it and the screen that
 * submits to it.
 *
 * the id is a literal and never derived — see `$lib/server/conform.ts`'s header. it matters here
 * rather than in principle: the screen that edits a form validates the same rules in four groups,
 * and an id derived from a schema's shape would make two structurally identical forms one form.
 */
const FORM_CREATE = defineForm({ id: 'form-create', schema: FORM_INPUT_FORM });
// what a member's body is read against: the same id, so the reply lands on the same form, and no
// add box, which a member's screen does not draw.
const FORM_CREATE_TICKED = defineForm({ id: 'form-create', schema: FORM_INPUT_FORM_TICKED });

/** what a write that failed says, keyed to no box. */
const WRITE_FAILED = 'Making this form failed and nothing was saved. Try again.';

/**
 * what a create pinned to a cause this deployment no longer offers says, keyed to the program box.
 *
 * no schema states it — what a deployment still offers is a table, and the schema runs in a
 * browser — so the write is where it is settled and this is the sentence it comes back as. on this
 * screen it is only ever a stale tab or a hand-built body: the select is drawn from the active
 * list, and a form that does not exist yet cannot already be pinned to a retired cause.
 *
 * keyed to the box the operator picks in, because that is where the answer is. it is the same
 * sentence the editor's own refusal carries (./_app.admin.forms.$id.tsx), so a screen cannot word
 * one state two ways.
 */
const NO_SUCH_PROGRAM = 'Choose an active program.';

/**
 * the body of a member's not-found when a create carries a site no form is on yet. the panel
 * ../root.tsx draws does not show it; an agent reads it.
 */
const NOT_HERE =
	'No new sites on a form made from a member’s session. A member ticks the sites a form already ' +
	'uses; a new site is added from the deployer’s session: sign in with `ADMIN_PASSWORD` at /login.';

/**
 * the ticked sites, as conform holds them after a submission.
 *
 * a group of one ticked box arrives as the bare string rather than as a list of one, and a group
 * with none arrives absent — so both are read back as the list the boxes are drawn from.
 */
function tickedSites(value: string | (string | undefined)[] | undefined): string[] {
	if (value === undefined) return [];
	if (typeof value === 'string') return [value];
	return value.filter((site): site is string => typeof site === 'string');
}

/**
 * whether a field the parser rejected is one this action keys a message by.
 *
 * the two list fields are skipped, and with conform that is a decision rather than a limit: a
 * repeated input's message is keyed by the input's own name (`$lib/server/conform.ts`), so either
 * one *could* be keyed. what it would cost is the amounts.
 *
 * each list field's rule in the parser is the same one the schema states — `readOriginList` for the
 * sites and `readSuggestedAmounts` for the amounts — over the same rows: the parser's clean stage
 * trims and takes nothing out, so neither reader is handed a list the other did not see. the parser
 * therefore objects to a list in a subset of the cases the schema already objected to, and the
 * schema's message is already on the rejection when it does.
 * the amounts are the one list where the schema is silent and the parser is not — zod skips an
 * object check over a value whose bound aborted, while `parseFormGiving` measures every amount
 * whatever the bounds did — and in that case the ruler is the thing that could not be read, so
 * telling an operator their amounts are out of a range nobody set is a sentence about the wrong box.
 *
 * read off `FORM_TEXT_FIELDS` rather than written out, so a field added as a list in
 * `$lib/forms/fields.ts` is skipped here without anyone having to remember to.
 */
function isTextField(field: string): field is (typeof FORM_TEXT_FIELDS)[number] {
	return (FORM_TEXT_FIELDS as readonly string[]).includes(field);
}

/** the screen's name, rendered as the document title and as the heading. */
const SCREEN_TITLE = 'Add a donation form';

export const handle = {
	crumbs: ({ pathname }) => [
		{ href: href('/admin/forms'), label: 'Donation forms' },
		{ href: pathname, label: SCREEN_TITLE }
	]
} satisfies CrumbHandle;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const db = context.get(database);

	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	let sites: string[];
	let programs: Awaited<ReturnType<typeof readActivePrograms>>;

	try {
		// three independent reads, so they go together: none is an input to another, and awaiting
		// them in turn pays three round trips for one screen. both are this deployment's own database —
		// nothing on this screen leaves the deployment, because neither of the two values that would
		// need the processor is a form's to answer and both are the deployment's.
		//
		// the second is every site any form of this deployment is on, which the tick boxes are drawn
		// from. an empty one gates nothing: a form made ahead of the site it goes on is ordinary.
		[profile, sites, programs] = await Promise.all([
			readOrgProfile(db),
			readFormSites(db),
			readActivePrograms(db)
		]);
	} catch (e) {
		// the diagnostic lives on the loader rather than the save: this runs before the form is ever
		// drawn, so a save that tried to say "check your migrations" could never be the thing anyone
		// read.
		//
		// one catch over both, so the message names neither: `Promise.all` rejects with whichever
		// failed, and a line blaming the sites for an `org_profile` failure sends whoever reads the
		// log to the wrong table.
		console.error('loading the screen that makes a donation form failed:', e);
		loadFailed('This page');
	}

	return {
		// what stops the form about to be made from serving, in the same block the screen that edits
		// one carries. the forms list carries none of this block — it makes no form, so it gates
		// nothing, and a live row there says Not taking gifts while a blocker stands.
		//
		// a blocker withholds Live and nothing else. a missing identity or a processor that cannot
		// settle leaves `publishedConfig` serving nothing. a notice variable left unset is the case
		// `formsReadiness` in `$lib/server/forms/readiness.ts` states. the form is still made, as a
		// draft.
		//
		// `null` when there is nothing to say, which is what keeps the condition in one place rather
		// than in each page's markup.
		readiness: formsReadiness(profile, readConfigEnv(context.get(platform).env)),
		// whether the viewer deployed the site, the predicate ./_app.tsx reads: the readiness block
		// is worded for who can fix each line, and only the deployer adds a site no form is on yet — a
		// member makes a form on the sites some form already holds, and the action below refuses a
		// member's body that carries any other.
		deployer: context.get(staff).id === STAFF_USER_ID,
		// every site any form of this deployment is on, sorted — one tick box each, with none of them
		// ticked on a form that does not exist yet.
		//
		// an empty list is a complete state rather than a fault: a form made ahead of the site it goes
		// on is ordinary, so the group warns about nothing and the submit stays on.
		sites,
		// the deployment's own address, which the boxes lead with ticked and locked: a form loads
		// there whatever it holds.
		ownSite: url.origin,
		// every cause this deployment still offers, as the two values the picker draws: the id a
		// gift is recorded against and the name a fundraiser gave it. the archived ones are out —
		// nothing newly pins to a retired cause, and `createForm` refuses one anyway.
		//
		// an empty list is an ordinary state and not a fault: a deployment that has made no cause
		// has none, and the group says where one is made rather than refusing anything.
		programs: programs.map((cause) => ({ value: cause.id, label: cause.name })),
		// what a new form starts as, handed over like any other value this screen is drawn from:
		// conform seeds the boxes from it and reports nothing about it until a submit, so a create
		// screen never opens telling an operator to fill in a box they have not touched
		// (`$lib/admin/use-admin-form.ts`).
		values: NEW_FORM,
		// stated rather than left off the screen. it is not an input — v0 is USD-only by decision —
		// and an operator who cannot see the currency cannot tell what their form charges in.
		currency: FORM_CURRENCY
	};
}

/**
 * make a form.
 *
 * **the request body is read exactly once, here, by the action that owns it** — `parseForm` is what
 * reads what it returns, and nothing above this route may.
 */
export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();

	// every box this form states has to arrive, and the sharp one is `status`: absent, the schema
	// would stand it in as its first member — `draft` — so a bare `curl -X POST` would arrive as a
	// draft form nobody chose the status of rather than as a refusal. `$lib/server/conform.ts`'s
	// header is where that rule is argued.
	const deployer = context.get(staff).id === STAFF_USER_ID;
	const submission = deployer ? parseForm(body, FORM_CREATE) : parseForm(body, FORM_CREATE_TICKED);

	// run whether or not the schema was happy, so that a box the schema refused and an origin the
	// parser refuses come back together.
	const values = formInputValues(body, new URL(request.url).origin);
	const parsed = parseFormInput(values);

	// a member ticks from the sites a form already uses and is drawn no add box, so a member's body
	// carrying any other site is a body this screen could not have sent: the not-found, the same
	// answer the editor's sites save gives (./_app.admin.forms.$id.tsx).
	if (!deployer && (values.allowed_origins ?? []).length > 0) {
		let known: string[];
		try {
			known = await readFormSites(context.get(database));
		} catch (e) {
			console.error('reading the sites a member may tick failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}
		if (newSitesIn(values.allowed_origins ?? [], known).length > 0) notFound(NOT_HERE);
	}

	// `!submission.ok` is half of this condition and it is not redundant, which is the trap worth
	// naming: the parser reads a blank box and an absent one alike, so a body carrying no `status` at
	// all reaches it as nothing to refuse only because the schema has already refused it. testing the
	// parser alone would let a submission through that never carried the form.
	if (!parsed.ok || !submission.ok) {
		// one sentence per box. conform replaces a key rather than adding to it, so a field the
		// schema and the parser both refused carries the parser's message alone — one thing to fix
		// per input is the rule both of them already keep on their own.
		const fieldErrors: Record<string, string[]> = {};
		if (!parsed.ok) {
			for (const [field, sentence] of Object.entries(parsed.errors)) {
				if (isTextField(field)) fieldErrors[field] = [sentence];
			}
		}
		// what was typed goes back inside the rejection, so the boxes re-render rather than clearing
		// — the seam carries it without this route having to.
		return invalid(400, submission.reject({ fieldErrors }));
	}

	const db = context.get(database);

	// the readiness block withholds Live, and this is the control behind it: markup is not what
	// stops a POST. read here rather than carried from the loader, because what a page was drawn
	// against is not what is true when the button is pressed — a row can be emptied in between.
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	try {
		profile = await readOrgProfile(db);
	} catch (e) {
		// the same banner a failed create gets, and it is the truthful one: nothing was made and
		// nothing an operator can do to a box would change that.
		console.error('reading what a new donation form is checked against failed:', e);
		return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
	}

	const blocked = anyBlocker(formsReadiness(profile, readConfigEnv(context.get(platform).env)));
	if (blocked && parsed.value.status === 'live') {
		// keyed to the status box, which is the one an operator can change: the same form saves as a
		// draft.
		return invalid(400, submission.reject({ fieldErrors: { status: [LIVE_WITHHELD] } }));
	}

	let record: Awaited<ReturnType<typeof createForm>>;
	try {
		record = await createForm(db, parsed.value);
	} catch (e) {
		// nothing here is a user error — `parseFormInput` has accepted the values — which makes this
		// the write itself failing. the cause goes to the log; the page gets a fixed string, so no
		// detail leaks and no field is blamed for it. keyed to no box, deliberately: a write that
		// failed is not something an operator can fix by editing an input, and rendering it under one
		// tells them the field is wrong.
		console.error('making a donation form failed:', e);
		return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
	}

	// a pin to a cause this deployment no longer offers, which is the one refusal `createForm` has:
	// the write reads the cause before it pins to one, because the foreign key answers only half of
	// it — a retired cause is still a row.
	if (record === null) {
		return invalid(400, submission.reject({ fieldErrors: { program_id: [NO_SUCH_PROGRAM] } }));
	}

	// a new form on a site may be the first form on it, so the processor's wallet registrations are
	// brought level behind every form's sites — after the write, which stands whatever the processor
	// says. a form on no site changes nothing to register.
	if (parsed.value.allowedOrigins.length > 0) {
		await levelFormWallets(context.get(platform).env, db, request.url);
	}

	// POST-redirect-GET, to the list. a re-post of a create is not an overwrite, it is a second form
	// — the worse half of the hazard the redirect exists for.
	//
	// the list rather than the new form's own editor: an operator who has just filled this screen in
	// has said everything they have to say about the form, and the screen that answers "did that
	// work" is the one showing every form this deployment has, with the new one's snippet on it.
	//
	// the id travels in a one-shot cookie rather than in the address: a record key in an address bar
	// is one that gets bookmarked, shared and read back by an operator who never asked to see one,
	// and the banner would re-announce itself on every reload. `$lib/server/flash.ts` is what makes
	// it reach exactly the GET that lands.
	//
	// a form made while a blocker stands lands on its own page instead, which carries the same block:
	// the list's banner would hand over a snippet for a form that serves nothing yet.
	if (blocked) return redirect(href('/admin/forms/:id', { id: record.id }), 303);
	return redirectWithFlash(request, CREATED_FLASH, href('/admin/forms'), record.id);
}

// what this page owes is one form, and a rejected save that comes back with what was typed still in
// the boxes.
//
// one form and one submit, which is the whole of what makes this screen different from the one that
// edits a form: that screen saves a group at a time, and a form that does not exist yet cannot have
// a group saved against it. so the four group components are mounted inside one `<Form>` here and
// none of them is given a footer — the single submit sits at the foot of all four, which is still
// the foot of the form it submits.
export default function NewDonationForm({ loaderData, actionData }: Route.ComponentProps) {
	const { readiness, deployer, sites, ownSite, programs, values, currency } = loaderData;
	const [form, fields] = useAdminForm(FORM_CREATE, actionData, { defaultValue: values });
	const navigation = useNavigation();
	// the whole navigation this form started, and not its `submitting` half: the action answers with
	// a redirect to the list, so `submitting` ends seconds before the list renders and leaves the
	// button back at rest, unpressed-looking and pressable again, in the middle of its own write.
	// `formAction` is what makes it this form's navigation rather than any other, and it stays on the
	// navigation through the loading phase the redirect starts.
	const adding = navigation.state !== 'idle' && navigation.formAction === href('/admin/forms/new');

	// a blocker means `publishedConfig` serves nothing, so the status box withholds Live while one
	// stands and the form is made as a draft. the action re-checks the same condition: a filtered
	// `<option>` list is markup, and markup is not what stops a POST.
	const blocked = anyBlocker(readiness);

	// the amount boxes as conform holds them: one field per row, each with a name of its own, and the
	// two intents that add and drop one. adding a row is form state rather than a write, so it is the
	// form's own control and reaches no action — which is why this screen has one action where the
	// retired one had three.
	const amountRows = fields.suggested_amounts.getFieldList();

	// what a refused attempt says about the attempt as a whole. the sentences about the boxes are
	// under the boxes and are each field's own.
	const refusal = form.errors?.[0];

	return (
		// one column and the column is what spaces it: every block below carries no margin of its
		// own, so one that is not rendered leaves no space behind it.
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />

			{/* first thing under the heading, because the status box on this screen offers Live: a form
			    published in the click that creates it, while any line in this block is unresolved, is
			    a form that renders nothing on the org's own site or takes money that is not real.
			    below the heading and not above it, so the h1 is the first heading on the page and a
			    reader who jumps to it lands in front of this block rather than past it. */}
			<FormsReadiness lines={readiness} deployer={deployer} context="new" />

			{/* no `action` attribute, so this posts to the current url. conform's `getFormProps` puts
			    the form's own id on the element, which is what its focus move looks the form up by —
			    see the header of `$lib/admin/use-admin-form.ts`. */}
			<Form method="post" {...getFormProps(form)}>
				{/* a plain section around each group, because a group draws its heading, its boxes
				    and its footer and nothing around them: the frame is the mounting screen's, and
				    this screen's four divisions are one form read down. */}
				<Section>
					{/* no note on the status box: the draft banner's hint above
					    ($lib/admin/forms/readiness.tsx) already says Live waits on those items. */}
					<FormNameFields
						boxes={{ name: fields.name, status: fields.status }}
						liveOffered={!blocked}
						liveNote={false}
					/>
				</Section>
				<Section>
					{/* between the name and what a donor may give, because it is a fact about the form
					    rather than about a gift: it is the second thing an operator decides and the
					    first thing that is not the form's own name. no `retired` prop — a form that
					    does not exist yet is pinned to nothing, so there is no retired cause it could
					    be holding. */}
					<FormProgramFields
						boxes={{ program_mode: fields.program_mode, program_id: fields.program_id }}
						programs={programs}
					/>
				</Section>
				<Section>
					<FormGivingFields
						boxes={{ min_minor: fields.min_minor, max_minor: fields.max_minor }}
						amounts={{
							id: fields.suggested_amounts.id,
							errors: fields.suggested_amounts.errors,
							rows: amountRows,
							add: insertWhenValid(form, FORM_CREATE, fields.suggested_amounts.name),
							remove: (index) =>
								form.remove.getButtonProps({ name: fields.suggested_amounts.name, index })
						}}
						currency={currency}
					/>
				</Section>
				<Section>
					{/* a member ticks from the sites a form already uses and is drawn no add box: the
					    action refuses a member's body that carries any other site. */}
					<FormOriginsFields
						box={{
							id: fields.allowed_origins.id,
							name: fields.allowed_origins.name,
							errors: fields.allowed_origins.errors,
							// a repeated input's value arrives as a list, and as the bare string where
							// exactly one box was ticked — so it is read back as a list either way rather
							// than asserted to be one.
							ticked: tickedSites(fields.allowed_origins.initialValue)
						}}
						newSite={
							deployer
								? {
										id: fields.new_site.id,
										name: fields.new_site.name,
										errors: fields.new_site.errors,
										initialValue: fields.new_site.initialValue
									}
								: null
						}
						sites={sites}
						ownSite={ownSite}
					/>
				</Section>

				{/* keyed to no field, deliberately: a write that failed is not something an operator
				    can fix by editing an input, and rendering it under one tells them the input is
				    wrong. it stands with the submit rather than at the top of the page: four
				    groups' worth of boxes lie between the two, so a refusal up there is a page that
				    looks unchanged from where the operator is standing and a button that went
				    quiet.

				    rendered through `MarkedText` rather than printed, because a sentence written in
				    this file marks what an operator has to act on with backticks. */}
				{refusal ? (
					<Banner tone="blocker" word="Not added">
						<MarkedText text={refusal} />
					</Banner>
				) : null}

				{/* no hint under the submit — the readiness block above names the blocker where the
				    operator can act.

				    the row takes no step of its own: each group is a `.adm-section`, whose own block
				    padding is what sets the submit off the last question above it. */}
				<div className="adm-actions">
					{/* the write being in flight is not a gate, and `disabled` for it would be wrong:
					    a disabled control is not focusable, so the attribute takes focus off the
					    button an operator has this moment pressed and drops it on `<body>` for the
					    whole of the write — and the dots underneath, which are what say the press
					    was heard, are then a change nobody is standing on to hear
					    (WCAG 2.4.3).

					    the press is closed in the handler instead, which is what `aria-disabled`
					    stops doing once it is only advisory: a second press while the first
					    navigation is still going is one operator intent and two donation forms
					    made. */}
					<Button
						variant="primary"
						aria-disabled={adding}
						aria-busy={adding}
						onClick={(event: MouseEvent<HTMLButtonElement>) => {
							if (adding) event.preventDefault();
						}}
					>
						{/* while a blocker stands the status box offers Draft alone, so the press says what
						    it will make. */}
						{blocked ? 'Save as draft' : 'Add donation form'}
					</Button>
					{/* a link rather than a button, because it writes nothing: it leaves. */}
					<Link to={href('/admin/forms')}>Cancel</Link>
				</div>
			</Form>
		</Column>
	);
}
