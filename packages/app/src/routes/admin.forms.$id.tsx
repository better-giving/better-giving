import { elementSnippet, runtimeSnippet } from '@better-giving/form/embed/snippet';
import type { FormConfig } from '@better-giving/form/v1';
import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import {
	SaveButton,
	type SaveButtonState
} from '@better-giving/operator/components/controls/SaveButton';
import { CodeChip, CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { Groups, Section } from '@better-giving/operator/components/shell/Layout';
import { RouteProgress } from '@better-giving/operator/components/shell/RouteProgress';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { ToastProvider } from '@better-giving/operator/components/status/Toasts';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { siteLabel } from '@better-giving/operator/origins';
import { useSaveState } from '@better-giving/operator/save-state.react';
import { getFormProps } from '@conform-to/react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import {
	data,
	Form,
	href,
	Link,
	useFormAction,
	useLocation,
	useNavigate,
	useNavigation
} from 'react-router';
import { z } from 'zod';
import { PressAnswer } from '$lib/admin/refusal';
import { FormAppealFields } from '$lib/admin/forms/appeal-fields';
import { benefitLock } from '$lib/admin/forms/benefit-lock';
import { FormWaysToGive } from '$lib/admin/forms/form-ways-to-give';
import { FormGivingFields } from '$lib/admin/forms/giving-fields';
import { FormOriginsFields } from '$lib/admin/forms/origins-fields';
import { FormProgramFields } from '$lib/admin/forms/program-fields';
import { FormsReadiness } from '$lib/admin/forms/readiness';
import { heldFor } from '$lib/admin/held-press';
import { useLandedToast } from '$lib/admin/landed-toast';
import { operatorLinks } from '$lib/admin/operator-links';
import {
	amountsChanged,
	labelledAmountsChanged,
	originsChanged,
	programChanged,
	textsChanged
} from '$lib/admin/page-edit/changed';
import { buttonState } from '$lib/admin/save-button-state';
import { savedSection } from '$lib/admin/saved-section';
import { titleFor } from '$lib/admin/screen-title';
import { formStatusWord } from '$lib/admin/status-tones';
import { formPress, UNREACHED } from '$lib/admin/unreached';
import {
	type AdminActionData,
	type Box,
	boxProps,
	insertWhenValid,
	recordVersion,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { DonateForm } from '$lib/donate/donate-form';
import { formatMinor, formatMinorBrief } from '$lib/donations/money';
import { readAmount } from '$lib/forms/amounts';
import { benefitOf, readBenefit } from '$lib/forms/benefit';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import {
	FORM_FIELD_LABELS,
	FORM_TEXT_FIELDS,
	type FormInputFieldErrors,
	type FormInputValues,
	ORIGINS_FORM_ID
} from '$lib/forms/fields';
import {
	choiceOnForm,
	type GivingChoice,
	leavesNoGift,
	siteOffers
} from '$lib/forms/giving-choice';
import {
	choiceSaved,
	ownChoiceProblem,
	siteChoiceMoved,
	submittedChoice
} from '$lib/forms/giving-choice-input';
import {
	FORM_ORIGINS_INPUT,
	FORM_ORIGINS_MEMBER_INPUT,
	FORM_SETTINGS_INPUT
} from '$lib/forms/input-schema';
import { PROGRAM_MODE_LABELS } from '$lib/forms/program-modes';
import { LIVE_WITHHELD, liveOffered, takesNoGifts } from '$lib/forms/readiness';
import { formSites, OWN_SITE_LABEL } from '$lib/forms/sites';
import {
	EDITABLE_FORM_STATUSES,
	type EditableFormStatus,
	FORM_STATUS_LABELS
} from '$lib/forms/statuses';
import { publishedOrigin, readAuthEnv, readPin, STAFF_USER_ID } from '$lib/server/auth';
import { staffGate } from '$lib/server/auth/gate';
import { readConfigEnv } from '$lib/server/config/env';
import { invalid, parseForm, submittedForm, submittedVersion, unread } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import {
	formInputValues,
	formInputValuesFrom,
	newSitesIn,
	parseFormOrigins,
	parseFormSettings
} from '$lib/server/forms/form-input';
import { FORM_FILTERS } from '$lib/server/forms/list-filters';
import { filterSearch } from '$lib/table-filters';
import { readFormPreview } from '$lib/server/forms/preview';
import {
	archiveForm,
	disableForm,
	type FormSave,
	type ProgramSave,
	readForm,
	readFormSites,
	readOwningPage,
	readSiteUses,
	updateFormOrigins,
	updateFormSettings
} from '$lib/server/forms/queries';
import { formsReadiness } from '$lib/server/forms/readiness';
import { NO_SUCH_PROGRAM, ownedElsewhere, pageOwnedRefusal } from '$lib/server/forms/refusals';
import { readRaisedThroughForm } from '$lib/server/ledger/queries';
import { readOrgProfile } from '$lib/server/org/queries';
import { levelFormWallets } from '$lib/server/payments/form-wallets';
import { readGivingChoice } from '$lib/server/payments/giving-choice';
import { readSiteOffer } from '$lib/server/payments/site-offer';
import { readActivePrograms, readProgram } from '$lib/server/programs/queries';
import { database, platform, staff } from '../context';
import type { Route } from './+types/admin.forms.$id';

// one donation form: read as a loader, written by the action below. everything that
// reaches the database goes through that action and nothing else.
// `clientAction` only answers, as its form's refusal, a press whose request never reached it
// ($lib/admin/unreached.ts).
//
// the page stands outside ./_app.tsx, whose sidebar would be drawn around it, so it mounts that
// layout's session gate itself, links the operator sheets and draws its own toasts and the line a
// page load runs. an error under it is the root's unframed page.
//
// what a form may be lives in `$lib/forms/input-schema.ts`, `@better-giving/operator/origins` and
// `$lib/server/forms/form-input.ts`, and what reaches the database lives in that folder's
// `queries.ts`; the only job here is turning a request into the first and a failure into a
// sentence.
//
// **four submissions and one `action`, which is the whole of what react router gives a route.** the
// settings are one card and one write, all of it or none. the sites are a card and a write of their
// own, since saving them also registers them for Apple Pay and Google Pay. what tells them apart is
// the box `whichForm` writes into each `<form>` (`$lib/server/conform.ts`'s header).
//
// what a donor may pay by and how often a gift may repeat are the site's, chosen on /admin/payments,
// until this form is given its own of what the site offers. the sites are this form's own: the field
// suggests sites other forms use, and a save changes this form's list and no other
// (`$lib/admin/forms/origins-fields.tsx`).
//
// a landed write is told in a toast: a save's, and the create ./_app.admin.forms._index.tsx sends
// here with the form it made.

/**
 * the ids this screen's forms answer to: literals, since a screen carrying more than one form
 * matches every result by id, and each a `const` the action's switch narrows on.
 */
const SETTINGS_FORM_ID = 'form-edit-settings';
const DISABLE_FORM_ID = 'form-disable';
const ARCHIVE_FORM_ID = 'form-archive';

const FORM_EDIT_SETTINGS = defineForm({ id: SETTINGS_FORM_ID, schema: FORM_SETTINGS_INPUT });
const FORM_EDIT_ORIGINS = defineForm({ id: ORIGINS_FORM_ID, schema: FORM_ORIGINS_INPUT });
/**
 * the same group as a member submits it: the selected sites alone, since a member can only pick.
 * `saveOrigins` answers a member's site no form uses yet with not found.
 */
const FORM_EDIT_ORIGINS_MEMBER = defineForm({
	id: ORIGINS_FORM_ID,
	schema: FORM_ORIGINS_MEMBER_INPUT
});
const FORM_DISABLE = defineForm({ id: DISABLE_FORM_ID, schema: z.object({}) });
const FORM_ARCHIVE = defineForm({ id: ARCHIVE_FORM_ID, schema: z.object({}) });

const SCREEN_FORMS = [SETTINGS_FORM_ID, ORIGINS_FORM_ID, ARCHIVE_FORM_ID, DISABLE_FORM_ID] as const;

const SAVED_SECTIONS = ['settings', 'origins'] as const;

/** keeping these markers outside `SAVED_SECTIONS` prevents a save toast on disable or archive. */
const DISABLED = 'disabled';
const ARCHIVED = 'archived';

/** the marker the list's create leaves on the form it made. */
const CREATED = 'created';

/**
 * the sentence a save answers with when the row is not there to be written.
 *
 * one string for both saves: `updateForm*` refuses an archived row as well as a missing one at its
 * `where`, and the page never offers a save for either — so this is a tab that was open when the
 * form was archived, or a bookmark to one that is gone. it is a rejected save an operator can read
 * rather than an error page, and it is answered by the update's own `returning()` rather than by a
 * select ahead of it: `Db` has no `transaction()`, so a check-then-write would be two commits with a
 * race between them, and the write already knows.
 */
const ROW_GONE =
	'Nothing was saved: this form has been archived, or it no longer exists. Reload the page to ' +
	'see how it stands.';

/**
 * the sentence a save answers with when the form has been saved since its page was drawn.
 *
 * answered at a 409 and keyed to no box: nothing typed is wrong, and the same body is refused
 * until the page is redrawn, which is the one move it names.
 */
const STALE_SAVE =
	'Nothing was saved: this form has changed since this page was opened. Reload the page to see ' +
	'how it stands, then make this change again.';

/**
 * the sentence a save answers with when the write itself threw.
 *
 * nothing that reaches it is a user error — the values have been accepted — so the cause goes to
 * the log and the page gets a fixed string, keyed to no box.
 */
const WRITE_FAILED = 'Saving this form failed and nothing was changed. Try again.';

/**
 * the body of a member's not-found on a sites save, which the error page draws
 * ($lib/error-state.tsx).
 */
const NOT_HERE = 'Only whoever set up this site can add a new site to a form.';

/** what a refused archive says when the write threw. */
const ARCHIVE_FAILED = 'Archiving this form failed and nothing was changed. Try again.';

/**
 * what a refused archive says when there was nothing to archive.
 *
 * no such form, or one that already is. the second is a double click or a stale tab, and refusing
 * it is what keeps the timestamp that records when it happened from being overwritten.
 */
const ARCHIVE_GONE =
	'Nothing was archived: this form is already archived, or it no longer exists. Reload the page ' +
	'to see how it stands.';

/**
 * whether a field a parser rejected is one this action keys a message by.
 *
 * the list fields are skipped, and with conform that is a decision rather than a limit: a
 * repeated input's message is keyed by the input's own name (`$lib/server/conform.ts`), so any
 * one *could* be keyed. what it would cost is the amounts.
 *
 * each list field's rule in the parser is the same one the schema states — `readOriginList` for the
 * sites, `readSuggestedAmounts` for the amounts, one schema for their labels — over the same rows:
 * the parser's clean stage trims and takes nothing out, so neither reader is handed a list the other
 * did not see. the parser therefore objects to a list in a subset of the cases the schema already
 * objected to, and the schema's message is already on the rejection when it does. the amounts are
 * the one list where the schema is silent and the parser is not — zod skips an object check over a
 * value whose bound aborted, while `parseFormGiving` measures every amount whatever the bounds did —
 * and in that case the ruler is the thing that could not be read, so telling an operator their
 * amounts are out of a range nobody set is a sentence about the wrong box.
 *
 * read off `FORM_TEXT_FIELDS` rather than written out, so a field added as a list in
 * `$lib/forms/fields.ts` is skipped here without anyone having to remember to.
 */
function isTextField(field: string): field is (typeof FORM_TEXT_FIELDS)[number] {
	return (FORM_TEXT_FIELDS as readonly string[]).includes(field);
}

/** a parser's messages, keyed by the boxes this action may file one under. */
function keyed(errors: FormInputFieldErrors): Record<string, string[]> {
	const fieldErrors: Record<string, string[]> = {};
	for (const [field, sentence] of Object.entries(errors)) {
		if (isTextField(field)) fieldErrors[field] = [sentence];
	}
	return fieldErrors;
}

function isEditableStatus(value: string): value is EditableFormStatus {
	return (EDITABLE_FORM_STATUSES as readonly string[]).includes(value);
}

/**
 * the boxes each card is seeded with, or `null` for a form that draws no editor: an archived one,
 * whose status is neither of the two an operator may choose between.
 *
 * one seed per form and never one for both: a landed save puts its own form back on its new seed
 * (`useAdminForm` in `$lib/admin/use-admin-form.ts`) and leaves what is typed in the other.
 *
 * the amounts open on one blank row where the form suggests none, and the blank is not a value:
 * `readSuggestedAmounts` in `$lib/forms/amounts.ts` drops a row nobody typed into.
 */
function editorBoxes(values: FormInputValues) {
	const status = values.status;
	if (status === undefined || !isEditableStatus(status)) return null;

	const amounts = values.suggested_amounts ?? [];
	return {
		settingsBoxes: {
			name: values.name ?? '',
			status,
			program_mode: values.program_mode ?? 'none',
			program_id: values.program_id ?? '',
			min_minor: values.min_minor ?? '',
			max_minor: values.max_minor ?? '',
			suggested_amounts: amounts.length > 0 ? [...amounts] : [''],
			amount_labels: amounts.length > 0 ? [...(values.amount_labels ?? [])] : [''],
			benefit_description: values.benefit_description ?? '',
			benefit_value_minor: values.benefit_value_minor ?? '',
			goal_minor: values.goal_minor ?? '',
			landing_url: values.landing_url ?? '',
			brand_colour: values.brand_colour ?? ''
		},
		originsBoxes: { allowed_origins: [...(values.allowed_origins ?? [])], new_site: '' }
	};
}

/** the section this page belongs to: the back link's list, and the tab where there is no form. */
const SECTION = 'Donation forms';

export const middleware: Route.MiddlewareFunction[] = [staffGate];

export const links = operatorLinks;

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: titleFor(loaderData?.name ?? SECTION, loaderData?.orgName ?? null) }];
}

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const url = new URL(request.url);

	let record: Awaited<ReturnType<typeof readForm>>;
	let owner: Awaited<ReturnType<typeof readOwningPage>>;
	let sites: Awaited<ReturnType<typeof readSiteUses>>;
	let programs: Awaited<ReturnType<typeof readActivePrograms>>;
	let org: Awaited<ReturnType<typeof readOrgProfile>>;
	let raised: Awaited<ReturnType<typeof readRaisedThroughForm>>;

	try {
		[record, sites, programs, owner, org, raised] = await Promise.all([
			readForm(db, params.id),
			readSiteUses(db, params.id),
			readActivePrograms(db),
			readOwningPage(db, params.id, Date.now()),
			readOrgProfile(db),
			readRaisedThroughForm(db, params.id)
		]);
	} catch (e) {
		console.error('reading a donation form failed:', e);
		loadFailed('This donation form');
	}

	if (record === null) {
		notFound('No donation form is at this address. Forms lists the ones you have.');
	}

	if (owner !== null) {
		notFound(ownedElsewhere(owner));
	}

	const archived = record.status === 'archived';

	// the cause this form names, where it names one the active list no longer holds — a cause
	// retired after this form was pinned to it. a read of its own, because it takes the row's own
	// `program_id` and there is nothing to read until the ones above have landed; it
	// is skipped on every form that is not in that state, which is every form on a deployment that
	// has retired nothing.
	//
	// it is read rather than left out because the select has to carry it: a form already pinned to a
	// retired cause has to keep the pin while its other settings are saved, and a picker drawn without
	// it would show a blank where the operator's own answer is.
	let retired: Awaited<ReturnType<typeof readProgram>> = null;
	if (record.programId !== null && !programs.some((cause) => cause.id === record.programId)) {
		try {
			retired = await readProgram(db, record.programId);
		} catch (e) {
			console.error('reading the cause a donation form is pinned to failed:', e);
			loadFailed('This donation form');
		}
	}

	// the cause the record names, whichever of the two lists it came out of. `null` on a form that
	// pins none, which is what the read-only record renders the mode's own word for.
	const pinned =
		record.programId === null
			? null
			: (programs.find((cause) => cause.id === record.programId) ?? retired);

	// read once and used twice, in two shapes: as the editor's seed, and as the record an archived
	// form renders. `formInputValuesFrom` is what owns the amounts grammar both readings depend on.
	const values = formInputValuesFrom(record);

	const { env } = context.get(platform);
	// the embed script must use the address pinned by BETTER_AUTH_URL even on another host.
	const ownSite = publishedOrigin(url, readPin(readAuthEnv(env)));

	// an archived form takes no gift on any site, so it draws neither the preview, the snippet nor
	// what stands between it and a gift.
	const [preview, offer] = archived
		? [null, null]
		: await Promise.all([
				readFormPreview(db, env, params.id, ownSite),
				readSiteOffer(db, env, url.origin)
			]);
	const lines = formsReadiness(org, readConfigEnv(env));

	// read the marker last so a failed load leaves it for the next visit.
	const landed = await takeFlash(request, SAVED_FLASH);

	return data(
		{
			id: record.id,
			under: filterSearch(url.searchParams, FORM_FILTERS).toString(),
			name: record.name,
			orgName: org?.legalName || null,
			orgColour: org?.brandColour ?? null,
			raised: formatMinorBrief(raised?.raisedMinor ?? 0, record.currency),
			preview,
			status: record.status,
			currency: record.currency,
			archived,
			editor: archived ? null : editorBoxes(values),
			values,
			// sites can install the snippet before payment setup is complete.
			snippet: archived
				? null
				: { runtime: runtimeSnippet(ownSite), element: elementSnippet(record.id) },
			readiness: archived ? null : lines,
			sites,
			// the deployment's own address, shown as a fixed chip: a form loads
			// there whatever it holds.
			ownSite,
			programs: programs.map((cause) => ({ value: cause.id, label: cause.name })),
			retiredProgram: retired && { value: retired.id, label: retired.name },
			programMode: record.programMode,
			pinnedProgram: pinned?.name ?? null,
			// what the site's choice leaves this form to pick from, and what it picked, null while it
			// follows the site.
			giving:
				offer === null
					? null
					: { offered: siteOffers(offer), wallets: offer.wallets, own: record.givingChoice },
			// a filtered `<option>` list is not a control, so the settings save reads this again.
			liveOffered: !archived && liveOffered(record.status, lines),
			giftsBlocked: takesNoGifts(lines),
			// only the deployer adds a site no form is on yet, and `saveOrigins` holds it.
			deployer: context.get(staff).id === STAFF_USER_ID,
			saved: savedSection(landed?.marker ?? null, SAVED_SECTIONS),
			created: landed?.marker === CREATED,
			disabledJustNow: landed?.marker === DISABLED,
			confirmDisable: record.status === 'live' && url.searchParams.get('confirm') === 'disable',
			archivedJustNow: landed?.marker === ARCHIVED,
			confirmArchive: !archived && url.searchParams.get('confirm') === 'archive',
			version: record.updatedAt.getTime()
		},
		landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } }
	);
}

/**
 * every write this screen performs.
 *
 * **the request body is read exactly once, here, by the action that owns it** — `parseForm` reads
 * what it returns and nothing above this route may.
 */
export async function action(args: Route.ActionArgs) {
	const body = await args.request.formData();
	const destination = screen(
		args.params.id,
		filterSearch(args.url.searchParams, FORM_FILTERS).toString()
	);

	switch (submittedForm(body, SCREEN_FORMS)) {
		case SETTINGS_FORM_ID:
			return saveSettings(args, body);
		case ORIGINS_FORM_ID:
			return saveOrigins(args, body);
		case ARCHIVE_FORM_ID:
			return archive(args);
		case DISABLE_FORM_ID:
			return disable(args);
	}

	// the arms are declared inside the action rather than beside it, and it is not a style
	// choice: react router strips a route's `action` from the bundle it ships and strips nothing
	// else, so a module-scope helper reaching `$lib/server/**` puts the database driver and this
	// site's server bindings into the browser — with the export that used it dropped and the helper
	// still there.
	// ../routes.spec.ts is what holds that, over the module graph rather than over a rule.

	/**
	 * save everything but the sites, in one write against the version the page loaded: all of it or
	 * none.
	 */
	async function saveSettings({ context, params, request }: Route.ActionArgs, body: FormData) {
		const id = params.id;
		// every box this form states has to arrive, and the sharp ones are the two selects: absent, the
		// schema would stand each in as its first member, so a body that never mentioned the status
		// would turn an active form off. `$lib/server/conform.ts`'s header argues it.
		const submission = parseForm(body, FORM_EDIT_SETTINGS);

		// run whether or not the schema was happy, so every offending box comes back together.
		const parsed = parseFormSettings(formInputValues(body));

		// `!submission.ok` is not redundant: the parser reads a blank box and an absent one alike.
		if (!parsed.ok || !submission.ok) {
			return invalid(
				400,
				submission.reject({ fieldErrors: parsed.ok ? {} : keyed(parsed.errors) })
			);
		}

		const db = context.get(database);

		// the stored row stands in for the one the submitted version was drawn from: a row that has
		// moved since has moved the version, and the write is stale.
		let org: Awaited<ReturnType<typeof readOrgProfile>>;
		let stored: Awaited<ReturnType<typeof readForm>>;
		let site: GivingChoice | null;
		try {
			[org, stored, site] = await Promise.all([
				readOrgProfile(db),
				readForm(db, id),
				readGivingChoice(db)
			]);
		} catch (e) {
			console.error('reading what a donation form’s settings are checked against failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}

		if (parsed.value.status === 'live') {
			// a blocker withholds the move to Active and never takes it from a form that has it, so the
			// stored status is read beside the block. a missing row is left to the write below, which
			// answers it as gone.
			const lines = formsReadiness(org, readConfigEnv(context.get(platform).env));
			if (stored !== null && !liveOffered(stored.status, lines)) {
				return invalid(400, submission.reject({ fieldErrors: { status: [LIVE_WITHHELD] } }));
			}
		}

		const source = submission.value.giving_choice;
		const givingChoice = choiceSaved(submission.value, {
			site,
			stored: stored?.givingChoice ?? null
		});
		// a kept choice is refused only for a benefit this save adds: whatever else is short was short
		// before it.
		const givesBack = benefitOf(parsed.value) !== null;
		const addsBenefit = givesBack && stored !== null && benefitOf(stored) === null;
		if (givingChoice !== null && (source === 'own' || addsBenefit)) {
			const refused = ownChoiceProblem(site, givingChoice, {
				givesBack,
				shown: submittedChoice(submission.value).shown
			});
			if (refused === 'stale') {
				if (source === 'own') {
					return invalid(409, submission.reject({ formErrors: [siteChoiceMoved('form')] }));
				}
			} else if (refused !== null) {
				return invalid(
					400,
					submission.reject({ fieldErrors: { ways_to_give: [refused.refused] } })
				);
			}
		}

		const version = submittedVersion(body);
		let saved: ProgramSave;
		try {
			saved = await updateFormSettings(db, id, version, parsed.value, givingChoice);
		} catch (e) {
			console.error('saving a donation form’s settings failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}

		// the cause is the one an operator can fix without leaving the page, so it is keyed to the box
		// they pick in rather than banner-ed.
		if (saved === 'unknown_program') {
			return invalid(400, submission.reject({ fieldErrors: { program_id: [NO_SUCH_PROGRAM] } }));
		}
		if (typeof saved === 'object') {
			return invalid(404, submission.reject({ formErrors: [pageOwnedRefusal(saved.ownedBy)] }));
		}
		if (saved === 'gone') return invalid(400, submission.reject({ formErrors: [ROW_GONE] }));
		if (saved === 'stale') {
			return invalid(409, submission.reject({ formErrors: [STALE_SAVE] }));
		}

		// POST-redirect-GET, so a reload does not re-post: the body in the browser's reload buffer
		// carries the version this write moved past, so a re-post would be refused as stale.
		return redirectWithFlash(request, SAVED_FLASH, destination, 'settings');
	}

	/**
	 * save the sites this form may be loaded from, then register every form's sites for Apple Pay and
	 * Google Pay.
	 *
	 * a member picks from the sites some form already uses. a site no form is on yet is the deployer's
	 * to add, the predicate ./_app.admin.payments._index.tsx gates on, so a member's save carrying one
	 * gets the not-found rather than a refusal naming a box.
	 */
	async function saveOrigins({ context, params, request }: Route.ActionArgs, body: FormData) {
		const id = params.id;
		const db = context.get(database);
		const { env } = context.get(platform);
		const deployer = context.get(staff).id === STAFF_USER_ID;
		const submission = deployer
			? parseForm(body, FORM_EDIT_ORIGINS)
			: parseForm(body, FORM_EDIT_ORIGINS_MEMBER);
		// a site typed in `new_site` is in here already (`formInputValues`), so a member's typed site
		// is read against the known ones like a selected one.
		const ownSite = publishedOrigin(new URL(request.url), readPin(readAuthEnv(env)));
		const values = formInputValues(body, ownSite);

		if (!deployer && (values.allowed_origins ?? []).length > 0) {
			let known: string[];
			try {
				known = await readFormSites(db);
			} catch (e) {
				console.error('reading the sites a member may pick failed:', e);
				return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
			}
			if (newSitesIn(values.allowed_origins ?? [], known).length > 0) notFound(NOT_HERE);
		}

		const parsed = parseFormOrigins(values);
		if (!parsed.ok || !submission.ok) return invalid(400, submission.reject());

		const version = submittedVersion(body);
		let saved: FormSave;
		try {
			saved = await updateFormOrigins(db, id, version, parsed.value);
		} catch (e) {
			console.error('saving where a donation form may be used failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}

		if (typeof saved === 'object') {
			return invalid(404, submission.reject({ formErrors: [pageOwnedRefusal(saved.ownedBy)] }));
		}
		if (saved === 'gone') return invalid(400, submission.reject({ formErrors: [ROW_GONE] }));
		if (saved === 'stale') {
			return invalid(409, submission.reject({ formErrors: [STALE_SAVE] }));
		}
		// the sites are saved whatever the processor says: `levelFormWallets` logs what did not land.
		await levelFormWallets(env, db, request.url);
		return redirectWithFlash(request, SAVED_FLASH, destination, 'origins');
	}

	/**
	 * retire this form.
	 *
	 * its own submission rather than a status a `<select>` could write, because `FORM_STATUSES` and
	 * `archived_at` are two representations of one fact and a form holding one without the other reads
	 * archived on a screen and active to the forms list. `archiveForm` sets both in one statement.
	 *
	 * the form is not deleted and there is no undo here: a pasted snippet outlives the row, sitting in
	 * someone else's HTML on a site we cannot reach.
	 *
	 * it rejects through `unread`, which is what a refusal with no submission behind it looks like: the
	 * body carried no value to reply from, so nothing comes back in it and there is no box for a
	 * message to sit under. the rejection carries this form's own id, which is what keeps a refused
	 * archive off the two save buttons.
	 */
	async function archive({ context, params, request }: Route.ActionArgs) {
		const id = params.id;
		let archived: Awaited<ReturnType<typeof archiveForm>>;
		try {
			archived = await archiveForm(context.get(database), id);
		} catch (e) {
			console.error('archiving a donation form failed:', e);
			return invalid(500, unread(FORM_ARCHIVE, ARCHIVE_FAILED));
		}

		if (typeof archived === 'object') {
			return invalid(404, unread(FORM_ARCHIVE, pageOwnedRefusal(archived.ownedBy)));
		}
		if (!archived) return invalid(400, unread(FORM_ARCHIVE, ARCHIVE_GONE));

		return redirectWithFlash(request, SAVED_FLASH, destination, ARCHIVED);
	}
	async function disable({ context, params, request }: Route.ActionArgs) {
		const id = params.id;
		let disabled: Awaited<ReturnType<typeof disableForm>>;
		try {
			disabled = await disableForm(context.get(database), id);
		} catch (e) {
			console.error('disabling a donation form failed:', e);
			return invalid(
				500,
				unread(FORM_DISABLE, 'Reload the page to check the status before trying again.')
			);
		}
		if (typeof disabled === 'object')
			return invalid(404, unread(FORM_DISABLE, pageOwnedRefusal(disabled.ownedBy)));
		if (disabled === 'gone')
			return invalid(
				400,
				unread(FORM_DISABLE, 'This form was archived or no longer exists. Reload the page.')
			);
		return redirectWithFlash(request, SAVED_FLASH, destination, DISABLED);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/** where every write on this screen sends the browser back to. */
function screen(id: string, under: string, intent?: 'archive' | 'disable'): string {
	const query = new URLSearchParams(under);
	if (intent) query.set('confirm', intent);
	const path = href('/admin/forms/:id', { id });
	return query.size ? `${path}?${query}` : path;
}

/** the page, under the toasts ./_app.tsx would have drawn over it. */
export default function DonationForm(props: Route.ComponentProps) {
	return (
		<ToastProvider>
			<FormPage {...props} />
		</ToastProvider>
	);
}

function FormPage({ loaderData, actionData }: Route.ComponentProps) {
	const { archived, archivedJustNow, created, editor, name, saved, status } = loaderData;

	useLandedToast(loaderData, saved !== null ? 'Form updated' : created ? 'Form created' : null);

	// whether the archive's own outcome is on the screen. dropped the moment a later attempt comes
	// back rejected: a confirmation sitting above a failure reads as one confused sentence.
	const announcing = archivedJustNow && !actionData;

	// the notice arrives already holding its text, which no reader announces, and focus is still on
	// `<body>` after a press made at the foot of the page. so a reader is moved to it instead
	// (WCAG 4.1.3). the attributes are on a block around the banner because `Banner` takes neither a
	// ref nor a `tabIndex`.
	//
	// keyed to the flag rather than to mount: the archive redirects to this same address, so this
	// component is never unmounted and a mount-only effect would run on the visit before the press.
	const notice = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (announcing) notice.current?.focus();
		if (loaderData.disabledJustNow) document.querySelector<HTMLElement>('h1')?.focus();
	}, [announcing, loaderData.disabledJustNow]);

	// what a refused archive said. one node and two places: it belongs inside the dialog the press was
	// made on, and a form archived from somewhere else has no dialog left for it to stand in.
	const archiveRefusal = formRefusal(FORM_ARCHIVE, actionData);
	const notArchived = archiveRefusal ? (
		<Banner tone="blocker" word={archiveRefusal === UNREACHED ? 'Not confirmed' : 'Not archived'}>
			<MarkedText text={archiveRefusal} />
		</Banner>
	) : null;

	// whether the question is on the screen, which is what decides where that refusal is read.
	const asking = !archived && loaderData.confirmArchive;

	const disableRefusal = formRefusal(FORM_DISABLE, actionData);
	const notDisabled = disableRefusal ? (
		<Banner tone="blocker" word={disableRefusal === UNREACHED ? 'Not confirmed' : 'Not disabled'}>
			<MarkedText text={disableRefusal} />
		</Banner>
	) : null;
	const standing = formStatusWord(status, loaderData.giftsBlocked);

	// a move to another page and no press on this one, which reports at its own control.
	const { pathname } = useLocation();
	const { location: bound } = useNavigation();

	return (
		<main className="adm-formedit">
			<RouteProgress busy={bound !== undefined && bound.pathname !== pathname} />
			<div>
				<Link
					className="adm-formedit__back"
					to={{ pathname: href('/admin/forms'), search: loaderData.under }}
				>
					<Mark name="chevron-left" />
					Forms
				</Link>
				<div className="adm-formedit__tag">
					<Mark name="tag" />
					<h1 tabIndex={-1}>{name}</h1>
					{/* the status picker labels a form that can be activated. */}
					{status !== 'draft' || !loaderData.liveOffered ? (
						<StatusWord tone={standing.tone}>{standing.word}</StatusWord>
					) : null}
				</div>
			</div>

			{announcing ? (
				<div ref={notice} tabIndex={-1}>
					<Banner tone="note" word="Archived">
						{name} is off the donation forms list.
					</Banner>
				</div>
			) : null}
			{/* while the question is asked, its refusal is read inside it: the dialog is a modal, so a
			    banner up here is behind an inert page. */}
			{asking ? null : notArchived}
			{loaderData.confirmDisable ? null : notDisabled}
			{/* a refused save's reason, where the form was archived meanwhile and its Save is gone. */}
			{editor === null ? (
				<NotSaved
					refusal={
						formRefusal(FORM_EDIT_SETTINGS, actionData) ??
						formRefusal(FORM_EDIT_ORIGINS, actionData)
					}
				/>
			) : null}

			<FormsReadiness lines={loaderData.readiness} deployer={loaderData.deployer} />

			<Section card>
				<div className="adm-formedit__summary">
					<div className="adm-formedit__who">
						{loaderData.orgName === null ? null : (
							<p className="adm-formedit__org">{loaderData.orgName}</p>
						)}
						{loaderData.pinnedProgram === null ? null : (
							<p className="adm-formedit__program">
								<StatusWord>Program</StatusWord>
								{loaderData.pinnedProgram}
							</p>
						)}
					</div>
					<p className="adm-formedit__raised adm-num">{`${loaderData.raised} raised`}</p>
				</div>
			</Section>

			{/* settings, snippet, preview, form actions: the order one column reads in, and the order a
			    keyboard meets them in at every width. */}
			<div className="adm-formedit__columns">
				{editor === null ? (
					<div className="adm-formedit__settings">
						<StoredRecord data={loaderData} />
					</div>
				) : (
					<Editor
						key={loaderData.id}
						data={loaderData}
						editor={editor}
						actionData={actionData}
						disableRefusal={notDisabled}
						archiveRefusal={notArchived}
					/>
				)}
			</div>
		</main>
	);
}

const SNIPPET_ID = 'form-snippet';
const PREVIEW_ID = 'form-preview';

type Refused = Extract<
	NonNullable<Route.ComponentProps['loaderData']['preview']>,
	{ readonly kind: 'refused' }
>;

/** why the preview has no payment method to draw, worded for who can act on it. */
function NoMethodSays({
	why,
	deployer
}: {
	readonly why: NonNullable<Refused['noMethod']>;
	readonly deployer: boolean;
}) {
	const payments = <Link to={href('/admin/payments')}>Payments</Link>;
	if (why === 'benefit') {
		return (
			<>
				No payment processor set up here can take gifts on a form with a benefit. Take the benefit
				off, or{' '}
				{deployer ? (
					<>set up Stripe or PayPal in {payments}</>
				) : (
					'ask whoever set up this site to add Stripe or PayPal'
				)}
				.
			</>
		);
	}
	if (why === 'choice') {
		return 'The ways to give chosen leave none on this form right now.';
	}
	if (!deployer) return 'No payment method is ready for this form. Ask whoever set up this site.';
	if (why === 'coins') {
		return (
			<>
				NOWPayments has no coin ready for this form. Switch one on in its dashboard. If one is on
				already, {payments} shows whether the account can be read.
			</>
		);
	}
	return <>No payment method is ready for this form. {payments} shows where each one stands.</>;
}

/**
 * the form as its saved settings draw it, in the colour its field shows. a picture: `inert` keeps every
 * press, key and reader out, since nothing in it acts, and `DonateForm`'s preview calls the server for
 * nothing.
 *
 * the colour is the page's seed around the form and not the config's, so a colour picked or cleared
 * redraws the form that is up rather than mounting another.
 */
function Preview({
	preview,
	colour,
	disabled,
	blocked,
	deployer
}: {
	readonly preview: NonNullable<Route.ComponentProps['loaderData']['preview']>;
	/** `#rrggbb`, or empty for none. */
	readonly colour: string;
	readonly disabled: boolean;
	/** whether the band over the page already lists why there is no form to draw. */
	readonly blocked: boolean;
	/** only the deployer can open Payments. */
	readonly deployer: boolean;
}) {
	return (
		<section className="adm-formedit__preview" aria-labelledby={PREVIEW_ID}>
			<h2 id={PREVIEW_ID}>
				<Mark name="eye" />
				Live form preview
			</h2>
			{preview.kind === 'refused' ? (
				blocked ? (
					<p className="adm-hint">The preview shows once the items above are done.</p>
				) : (
					<Banner tone="attention">
						{preview.noMethod === null ? (
							<MarkedText text={preview.message} />
						) : (
							<NoMethodSays why={preview.noMethod} deployer={deployer} />
						)}
					</Banner>
				)
			) : (
				<div className={`adm-formedit__frame${disabled ? ' adm-formedit__frame--off' : ''}`}>
					<div
						className="adm-formedit__picture"
						inert
						style={colour === '' ? undefined : ({ '--donate-primary': colour } as CSSProperties)}
					>
						{/* keyed by what it draws but the colour: the element reads its config once, as it is
						    mounted. */}
						<DonateForm
							key={JSON.stringify(withoutColour(preview.config))}
							config={withoutColour(preview.config)}
							reserve={preview.reserve}
							preview
						/>
					</div>
					{disabled ? <p className="adm-formedit__off">This form has been disabled</p> : null}
				</div>
			)}
		</section>
	);
}

function withoutColour({ brandColour: _drawnAround, ...config }: FormConfig): FormConfig {
	return config;
}

/** the sentence a form was refused with that belongs to no box, or nothing where there is none. */
function formRefusal(
	form: { readonly id: string },
	actionData: AdminActionData
): string | undefined {
	return resultFor(form, actionData)?.error?.['']?.at(-1);
}

/** the statuses the box offers. the picker appears on an inactive form when both are available, or to keep a status refusal visible. */
const statusOptions = EDITABLE_FORM_STATUSES.map((status) => ({
	value: status,
	label: FORM_STATUS_LABELS[status]
}));

/**
 * the settings and the sites, each its own `<form>` with its own card. the ways to give save with the
 * settings and stand over their card.
 */
function Editor({
	data,
	editor,
	actionData,
	archiveRefusal,
	disableRefusal
}: {
	readonly disableRefusal: ReactNode;
	readonly data: Route.ComponentProps['loaderData'];
	readonly editor: NonNullable<Route.ComponentProps['loaderData']['editor']>;
	readonly actionData: AdminActionData;
	readonly archiveRefusal: ReactNode;
}) {
	const { id, name, snippet, status, under } = data;
	const [settingsForm, settings] = useAdminForm(FORM_EDIT_SETTINGS, actionData, {
		defaultValue: editor.settingsBoxes
	});
	const [originsForm, origins] = useAdminForm(FORM_EDIT_ORIGINS, actionData, {
		defaultValue: editor.originsBoxes
	});

	// the link in the snippet lands on the sites. the router scrolls to a
	// fragment and leaves focus on `<body>`, so the field takes it, or the heading where a member has
	// nothing to pick and no field is drawn. a frame later, because strict mode's second mount restarts
	// the picker, which then ignores the keyboard under a focus it took before that.
	const { hash } = useLocation();
	const originsCard = useRef<HTMLFormElement>(null);
	useEffect(() => {
		if (hash !== `#${ORIGINS_FORM_ID}`) return;
		const frame = requestAnimationFrame(() =>
			originsCard.current
				?.querySelector<HTMLElement>('input:not([type="hidden"]), h3[tabindex]')
				?.focus({ preventScroll: true })
		);
		return () => cancelAnimationFrame(frame);
	}, [hash]);

	// whether a save from this screen is in flight, over the whole navigation the press started and
	// not its `submitting` half. `useFormAction` is the address
	// these forms post to, query included, and it stays on the navigation through the loading phase
	// the redirect starts.
	//
	// it holds both presses and not only the pressed one. the version the forms carry is the
	// row's, so any second press before the landing renders carries the version the first moved past
	// and is refused as stale — and that 4xx cuts off the landing's revalidation, leaving the screen
	// on the old seed and the old version until a reload.
	const navigation = useNavigation();
	const here = useFormAction();
	const writing = navigation.state !== 'idle' && navigation.formAction === here;

	// which card that save is, read off the body the router is carrying.
	const submitting = writing ? navigation.formData?.get(WHICH_FORM) : null;

	// a landed save is told in a toast, so the button draws no confirmation of its own.
	const held: Record<string, unknown> = settingsForm.value ?? {};
	const seed = editor.settingsBoxes;
	const text = (box: unknown) => (typeof box === 'string' ? box : '');
	// the preview follows the unsaved colour in the field.
	const colour = text(held.brand_colour);
	const [givingChanged, setGivingChanged] = useState(false);
	const givesBack =
		readBenefit(text(held.benefit_description), text(held.benefit_value_minor)).benefit !== null;
	const offered = data.giving?.offered ?? [];
	const [takesBenefit, setTakesBenefit] = useState(
		!leavesNoGift(choiceOnForm(offered, data.giving?.own ?? null) ?? offered, true)
	);
	const noBenefit = [seed, held].every(
		(boxes) =>
			text(boxes.benefit_description).trim() === '' && text(boxes.benefit_value_minor).trim() === ''
	);
	const benefitLocked = noBenefit && (!takesBenefit || leavesNoGift(offered, true));
	const settingsSave = useSaveState({
		landed: false,
		changed:
			givingChanged ||
			programChanged(seed, held) ||
			textsChanged(seed, held, ['name', 'status', 'benefit_description', 'landing_url']) ||
			colour !== seed.brand_colour ||
			labelledAmountsChanged(seed, held, data.currency) ||
			amountsChanged(
				seed,
				held,
				['min_minor', 'max_minor', 'benefit_value_minor', 'goal_minor'],
				data.currency
			),
		pending: submitting === FORM_EDIT_SETTINGS.id
	});

	const originsSave = useSaveState({
		landed: false,
		changed: originsChanged(editor.originsBoxes, originsForm.value),
		pending: submitting === FORM_EDIT_ORIGINS.id
	});

	const nameError = settings.name.errors?.[0];
	const unresolved =
		!settingsSave.disabled ||
		!originsSave.disabled ||
		submitting === FORM_EDIT_SETTINGS.id ||
		submitting === FORM_EDIT_ORIGINS.id;
	const statusError = settings.status.errors?.[0];
	const disableHeldId = `${FORM_DISABLE.id}-held`;
	const disableHeld = status === 'live' && unresolved && !data.confirmDisable;

	return (
		<>
			<div className="adm-formedit__settings">
				{/* no `action` attribute, so each posts to the address the operator is standing on and
			    leaves whatever is in its query alone. */}
				<Form method="post" preventScrollReset {...getFormProps(settingsForm)}>
					<input {...whichForm(FORM_EDIT_SETTINGS.id)} />
					<input {...recordVersion(data.version)} />
					<h2 className="adm-vh">Settings</h2>
					{/* the ways list is drawn as a table where it has room, and a table never stands in a
				    card, so it stands on the page over the settings card it saves with. */}
					{data.giving === null ? null : (
						<FormWaysToGive
							giving={data.giving}
							givesBack={givesBack}
							error={settings.ways_to_give.errors?.[0]}
							answer={resultFor(FORM_EDIT_SETTINGS, actionData)}
							onChanged={setGivingChanged}
							onTakesBenefit={setTakesBenefit}
							onAnswered={() => settingsForm.validate({ name: settings.ways_to_give.name })}
						/>
					)}
					<Section card>
						<Groups>
							<FormGivingFields
								boxes={{ min_minor: settings.min_minor, max_minor: settings.max_minor }}
								amounts={{
									id: settings.suggested_amounts.id,
									errors: settings.suggested_amounts.errors,
									rows: settings.suggested_amounts.getFieldList(),
									label: (index) => labelBox(settings.amount_labels, index),
									add: insertWhenValid(
										settingsForm,
										FORM_EDIT_SETTINGS,
										settings.suggested_amounts.name
									),
									remove: (index) =>
										settingsForm.remove.getButtonProps({
											name: settings.suggested_amounts.name,
											index
										})
								}}
								currency={data.currency}
								benefit={{
									benefit_description: settings.benefit_description,
									benefit_value_minor: settings.benefit_value_minor
								}}
								benefitLock={benefitLocked ? benefitLock(offered, data.deployer) : undefined}
							/>
							<FormAppealFields
								boxes={{
									goal_minor: settings.goal_minor,
									landing_url: settings.landing_url,
									brand_colour: settings.brand_colour
								}}
								currency={data.currency}
								orgColour={data.orgColour}
							/>
							<FormProgramFields
								boxes={{ program_mode: settings.program_mode, program_id: settings.program_id }}
								programs={data.programs}
								retired={data.retiredProgram}
							/>
							{data.status === 'live' || (!data.liveOffered && statusError === undefined) ? (
								<>
									<input type="hidden" name={settings.status.name} value={data.status} />
									{!data.liveOffered ? (
										<p className="adm-hint">
											Once the setup above is complete, you can make this form active.
										</p>
									) : null}
								</>
							) : (
								<SelectWithNote
									id={settings.status.id}
									name={settings.status.name}
									label={FORM_FIELD_LABELS.status}
									defaultValue={settings.status.defaultValue}
									options={statusOptions}
									error={statusError === undefined ? undefined : <MarkedText text={statusError} />}
								/>
							)}
							<Field
								label="Tag"
								required
								{...boxProps(settings.name)}
								error={nameError === undefined ? undefined : <MarkedText text={nameError} />}
							/>
						</Groups>
						<CardSave
							form={FORM_EDIT_SETTINGS}
							actionData={actionData}
							state={buttonState(settingsSave)}
							disabled={writing}
						/>
					</Section>
				</Form>

				<Form method="post" preventScrollReset {...getFormProps(originsForm)} ref={originsCard}>
					<input {...whichForm(FORM_EDIT_ORIGINS.id)} />
					<input {...recordVersion(data.version)} />
					<Section card>
						<h2>Advanced Settings</h2>
						<FormOriginsFields
							box={{
								id: origins.allowed_origins.id,
								name: origins.allowed_origins.name,
								errors: origins.allowed_origins.errors,
								selected: selectedSites(origins.allowed_origins.initialValue)
							}}
							// a member picks from the sites a form already uses; only the deployer adds one.
							newSite={
								data.deployer
									? {
											id: origins.new_site.id,
											name: origins.new_site.name,
											errors: origins.new_site.errors,
											initialValue: origins.new_site.initialValue
										}
									: null
							}
							sites={data.sites}
							ownSite={data.ownSite}
							footer={
								<CardSave
									form={FORM_EDIT_ORIGINS}
									actionData={actionData}
									state={buttonState(originsSave)}
									disabled={writing}
								/>
							}
						/>
					</Section>
				</Form>
			</div>
			{snippet === null ? null : (
				<div className="adm-formedit__site">
					<section className="adm-formedit__snippet" aria-labelledby={SNIPPET_ID}>
						<h2 id={SNIPPET_ID}>Embed this form</h2>
						<p className="adm-prose">
							<Link to={`${screen(id, under)}#${ORIGINS_FORM_ID}`}>Review allowed sites</Link>
						</p>
						<p className="adm-prose">
							Add this once per page, just before <InlineCode>&lt;/body&gt;</InlineCode>.
						</p>
						{/* the labels distinguish the two copy buttons for a screen reader. */}
						<CodeSlab label="script" record={name} content={snippet.runtime} copyable />
						<p className="adm-prose">
							Put this where the form should appear. Each additional form needs only this part.
						</p>
						<CodeSlab label="element" record={name} content={snippet.element} copyable />
					</section>

					{data.preview === null ? null : (
						<Preview
							preview={data.preview}
							colour={colour || (data.orgColour ?? '')}
							disabled={status !== 'live'}
							blocked={data.giftsBlocked}
							deployer={data.deployer}
						/>
					)}
				</div>
			)}

			<div className="adm-formedit__archive">
				{disableHeld ? (
					<p className="adm-hint adm-held" id={disableHeldId}>
						Save or discard your changes before disabling this form.
					</p>
				) : null}
				<div className="adm-actions">
					{status === 'live' ? (
						<FormAction
							intent="disable"
							id={id}
							name={name}
							under={under}
							confirming={data.confirmDisable}
							refusal={disableRefusal}
							heldBy={disableHeld ? disableHeldId : undefined}
						/>
					) : null}
					<FormAction
						intent="archive"
						id={id}
						name={name}
						under={under}
						confirming={data.confirmArchive}
						refusal={archiveRefusal}
					/>
				</div>
			</div>
		</>
	);
}

/** why the last save did not land or was not confirmed, or nothing. */
function NotSaved({ refusal }: { readonly refusal: string | undefined }) {
	return refusal === undefined ? null : (
		<Banner tone="blocker" word={refusal === UNREACHED ? 'Not confirmed' : 'Not saved'}>
			<MarkedText text={refusal} />
		</Banner>
	);
}

/**
 * a card's Save and what refused its last press as a whole: a write that threw, a row that has
 * gone.
 */
function CardSave({
	form,
	actionData,
	state,
	disabled
}: {
	readonly form: { readonly id: string };
	readonly actionData: AdminActionData;
	readonly state: SaveButtonState;
	readonly disabled: boolean;
}) {
	const refusal = formRefusal(form, actionData);
	const refusalId = `${form.id}-refusal`;
	return (
		<PressAnswer
			id={refusalId}
			refusal={refusal === undefined ? null : <NotSaved refusal={refusal} />}
		>
			<div className="adm-cardsave">
				<SaveButton
					label="Save"
					state={state}
					disabled={disabled}
					aria-describedby={refusal === undefined ? undefined : refusalId}
				/>
			</div>
		</PressAnswer>
	);
}

/**
 * the label box of the amount at `index`.
 *
 * built from the list's name where the list holds no such row: Add grows the amounts alone, and the
 * save reads a label, and refuses it, by the position in its name.
 */
function labelBox(
	labels: Pick<Box, 'id' | 'name'> & {
		readonly allErrors: Readonly<Record<string, string[]>>;
		readonly getFieldList: () => readonly Box[];
	},
	index: number
): Box {
	const name = `${labels.name}[${index}]`;
	return (
		labels.getFieldList()[index] ?? {
			id: `${labels.id}-${index}`,
			name,
			errors: labels.allErrors[name]
		}
	);
}

/**
 * the selected sites, as conform holds them after a submission.
 *
 * a group of one selected site arrives as the bare string rather than as a list of one, and a group
 * with none arrives absent — so both are read back as the list the chips are drawn from.
 */
function selectedSites(value: string | (string | undefined)[] | undefined): string[] {
	if (value === undefined) return [];
	if (typeof value === 'string') return [value];
	return value.filter((site): site is string => typeof site === 'string');
}

/**
 * an archived form, read-only, with no save to be found.
 *
 * `updateForm*` refuses an archived row at the `where`, so a box on this screen would be one whose
 * button never works — and there is no un-archive: it is not a screen this version has.
 *
 * it reads the row rather than a form's boxes, which is the whole point of there being two: this is
 * a record of what is stored, and a form object would carry values the database refused.
 *
 * the tag and the status are the heading above rather than rows in here.
 *
 * what a donor may pay by and how often a gift may repeat are not in here: a form's own choice only
 * ever narrowed what the site offered on the day, which nothing keeps.
 */
function StoredRecord({ data }: { readonly data: Route.ComponentProps['loaderData'] }) {
	const { currency, id, values } = data;

	/**
	 * one of the record's amounts, as money rather than as the boxes hold it.
	 *
	 * every amount on this row arrives as the text an editor box takes — `formInputValuesFrom` writes
	 * those boxes and this record reads that same object — so it is major units, grouped as the box
	 * draws them and with no symbol, which is text for a parser rather than a figure for a person.
	 * `readAmount` is the same rule a save is parsed by, and `$lib/donations/money.ts` is the one
	 * place the integer it hands back becomes a shown figure.
	 *
	 * a value that rule cannot read is printed as it is stored. it is unreachable — this text was
	 * written by the inverse of that parser — and is answered rather than asserted away, because a
	 * record of a retired form is the last screen anyone can check it against.
	 */
	const money = (major: string) => {
		const { minor } = readAmount(major, currency);
		return minor === null ? major : formatMinor(minor, currency);
	};

	// the empty string is a column that is null, which is a bound this form never had: it reads
	// `None` below rather than a figure. it is the only falsy value these keys hold —
	// `form_min_minor_check` in `$lib/server/db/schema.ts` allows `0`, and a bound of zero is one
	// somebody set, so it arrives as `'0'` and is drawn as a figure like any other.
	const min = values.min_minor ? money(values.min_minor) : null;
	const max = values.max_minor ? money(values.max_minor) : null;
	const goal = values.goal_minor ? money(values.goal_minor) : null;
	const amounts = (values.suggested_amounts ?? []).map((major, index) => {
		const label = values.amount_labels?.[index];
		return (
			<span key={major}>
				{money(major)}
				{label && <span className="adm-cell__under adm-hint">{label}</span>}
			</span>
		);
	});
	const benefitValue = values.benefit_value_minor ? money(values.benefit_value_minor) : null;
	const [ownSite, ...sites] = formSites(data.ownSite, values.allowed_origins ?? []);

	return (
		<Section card>
			<h2>How this form was configured</h2>
			<p className="adm-hint">
				An archived form takes no new gifts and can’t be changed or brought back.
			</p>
			<dl>
				<div className="adm-setting">
					<dt className="adm-setting__label">Form id</dt>
					<dd className="adm-setting__value">
						<CodeChip>{id}</CodeChip>
					</dd>
				</div>

				{/* the mode's own word where the form asked about no cause or left it to the donor,
				    and the cause's name where it named one. a retired form is the one screen that
				    still says which cause its gifts went to, so the name is read rather than the id
				    it is stored as. */}
				<div className="adm-setting">
					<dt className="adm-setting__label">Program</dt>
					<dd className="adm-setting__value">
						{data.programMode === 'pinned'
							? (data.pinnedProgram ?? 'None')
							: PROGRAM_MODE_LABELS[data.programMode]}
					</dd>
				</div>

				{/* `None` rather than a sentence: nothing follows from a bound this form never had, and
				    it is now history. `.adm-num` is what compares a figure down its own column. */}
				<div className="adm-setting">
					<dt className="adm-setting__label">Smallest gift</dt>
					<dd className="adm-setting__value adm-num">{min ?? 'None'}</dd>
				</div>

				<div className="adm-setting">
					<dt className="adm-setting__label">Largest gift</dt>
					<dd className="adm-setting__value adm-num">{max ?? 'None'}</dd>
				</div>

				<div className="adm-setting">
					<dt className="adm-setting__label">Suggested amounts</dt>
					{amounts.length === 0 ? (
						<dd className="adm-setting__value">None</dd>
					) : amounts.length === 1 ? (
						<dd className="adm-setting__value adm-num">{amounts[0]}</dd>
					) : (
						<dd className="adm-setting__value adm-num">
							<ul className={values.amount_labels?.some(Boolean) ? 'adm-list' : undefined}>
								{amounts.map((amount) => (
									<li key={amount.key}>{amount}</li>
								))}
							</ul>
						</dd>
					)}
				</div>

				{goal && (
					<div className="adm-setting">
						<dt className="adm-setting__label">{FORM_FIELD_LABELS.goal_minor}</dt>
						<dd className="adm-setting__value adm-num">{goal}</dd>
					</div>
				)}

				{values.landing_url && (
					<div className="adm-setting">
						<dt className="adm-setting__label">{FORM_FIELD_LABELS.landing_url}</dt>
						<dd className="adm-setting__value adm-setting__value--wrap">{values.landing_url}</dd>
					</div>
				)}

				{values.brand_colour && (
					<div className="adm-setting">
						<dt className="adm-setting__label">{FORM_FIELD_LABELS.brand_colour}</dt>
						<dd className="adm-setting__value">{values.brand_colour}</dd>
					</div>
				)}

				{benefitValue && (
					<>
						<div className="adm-setting">
							<dt className="adm-setting__label">Benefit</dt>
							<dd className="adm-setting__value adm-setting__value--wrap">
								{values.benefit_description}
							</dd>
						</div>
						<div className="adm-setting">
							<dt className="adm-setting__label">Fair market value</dt>
							<dd className="adm-setting__value adm-num">{benefitValue}</dd>
						</div>
					</>
				)}

				<div className="adm-setting">
					<dt className="adm-setting__label">Sites</dt>
					{/* a list and never the joined text, however few there are: an origin is an
					    identifier, and a comma between two of them reads as part of one. */}
					<dd className="adm-setting__value">
						<ul>
							<li title={ownSite}>
								{OWN_SITE_LABEL}
								<span className="ds-sr-only">, default, {ownSite}</span>
							</li>
							{sites.map((origin) => (
								<li key={origin}>
									<CodeChip>{siteLabel(origin)}</CodeChip>
								</li>
							))}
						</ul>
					</dd>
				</div>
			</dl>
		</Section>
	);
}

/**
 * the link makes the question reloadable without a write. opening and closing it
 * replace the same history entry so the browser's back button skips it.
 *
 * the second step is a dialog, which is what every destructive confirmation on an operator surface
 * takes — `.adm-dialog__surface` in packages/operator/src/styles/adm.css states it.
 *
 * the `<form>` stands around the whole dialog rather than around the control that submits it, which
 * is the rule packages/operator/src/components/shell/Dialog.jsx's header states: its actions row
 * holds controls and never a `form`, and a submit belongs to the form enclosing it whether or not
 * the element is painted in the top layer.
 */
function FormAction({
	intent,
	under,
	heldBy,
	id,
	name,
	confirming,
	refusal
}: {
	readonly id: string;
	readonly name: string;
	readonly intent: 'archive' | 'disable';
	readonly under: string;
	/** the id of the note over the row explaining why this press is held, or undefined when ready. */
	readonly heldBy?: string | undefined;
	readonly confirming: boolean;
	/** what the last press was refused with, or nothing where there was no press. */
	readonly refusal: ReactNode;
}) {
	const navigate = useNavigate();
	const record = screen(id, under);
	const disabling = intent === 'disable';
	const form = disabling ? FORM_DISABLE : FORM_ARCHIVE;

	// held for the whole navigation the press started: a second press during the redirect's loading
	// phase would re-submit against a form already archived or disabled, and that refusal is not
	// revalidated.
	const navigation = useNavigation();
	const here = useFormAction();
	const posting =
		navigation.state !== 'idle' &&
		navigation.formAction === here &&
		navigation.formData?.get(WHICH_FORM) === form.id;

	// where the answer lands when the question is left. moving focus in is the card's own and is not
	// written here; handing it back cannot be the card's, because the link that asked is off the
	// page by the time the shell reads what to return to. so this is the return leg alone: cancel,
	// Escape and a press on the ground are one navigation to this same address, and a navigation
	// carrying nothing puts focus at the top of the document — while the link that asks is at the
	// foot of the page. `preventScrollReset` on each keeps the page where it is; this is the other
	// half, and without it a reader being read to is returned to the masthead by a press they made
	// at the bottom of the page (WCAG 2.4.3).
	//
	// a confirmed archive or disable is neither leg: archive removes the archive section and focuses
	// the banner above, and disable removes the disable action and focuses the heading above.
	//
	// only when the state changes, so a page opened straight at `?confirm=archive` or
	// `?confirm=disable` — a reload, an address somebody pasted — lands where the browser puts it
	// rather than being moved by a press nobody made.
	const ask = useRef<HTMLAnchorElement>(null);
	const wasConfirming = useRef(confirming);
	useEffect(() => {
		if (confirming === wasConfirming.current) return;
		wasConfirming.current = confirming;
		if (!confirming) ask.current?.focus();
	}, [confirming]);

	if (confirming) {
		return (
			<Form method="post" replace>
				<input {...whichForm(form.id)} />
				<Modal
					title={disabling ? `Disable ${name}?` : `Archive ${name}?`}
					busy={posting}
					danger={disabling ? 'Disable form' : 'Archive form'}
					dangerProps={{
						'aria-disabled': posting,
						'aria-busy': posting,
						onClick: (event) => {
							if (posting) event.preventDefault();
						}
					}}
					// taken down while a retry is out, so the same refusal twice is announced twice.
					refusal={posting ? null : refusal}
					// a `Link` rather than an anchor, so leaving the card is a navigation the router
					// handles rather than a full document load. it takes the secondary rank the
					// library pairs a danger control with, and states no `variant` of its own to get
					// it.
					cancel="Cancel"
					cancelProps={{
						as: Link,
						to: record,
						replace: true,
						preventScrollReset: true,
						// held with the rest of the dialog: leaving would not stop the request.
						'aria-disabled': posting || undefined,
						onClick: (event) => {
							if (posting) event.preventDefault();
						}
					}}
					// Escape and a press on the ground mean what the way out means, and the state
					// they are dismissing is on the address rather than in this component.
					onDismiss={() => navigate(record, { replace: true, preventScrollReset: true })}
				>
					{disabling ? (
						<p className="adm-prose">
							This form will stop accepting gifts on every site that uses it. You can make it active
							again.
						</p>
					) : (
						<p className="adm-prose">
							This form leaves the list and stops accepting gifts on every site that uses it. Past
							gifts stay in the books. You can’t undo this.
						</p>
					)}
				</Modal>
			</Form>
		);
	}

	if (heldBy !== undefined) {
		return (
			<Button type="button" variant="quiet" {...heldFor(heldBy)}>
				{disabling ? 'Disable this form' : 'Archive this form'}
			</Button>
		);
	}

	// a link dressed as a button, because it writes nothing: it asks.
	return (
		<Button
			as={Link}
			variant="quiet"
			preventScrollReset
			ref={ask}
			replace
			to={screen(id, under, intent)}
		>
			{disabling ? 'Disable this form' : 'Archive this form'}
		</Button>
	);
}
