import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { Column, Section, Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { PressAnswer } from '$lib/admin/refusal';
import { PROGRAM_STATUS_TONES } from '$lib/admin/status-tones';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { useSaveState } from '@better-giving/operator/save-state.react';
import { getFormProps } from '@conform-to/react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import {
	data,
	Form,
	href,
	Link,
	useFetcher,
	useFormAction,
	useNavigate,
	useNavigation
} from 'react-router';
import { z } from 'zod';
import { postPhoto, type UploadAnswer } from '$lib/admin/page-edit/photo-upload';
import { ProgramFields } from '$lib/admin/programs/fields';
import { ProgramPhotoControl } from '$lib/admin/programs/photo-control';
import { PublicPageCard } from '$lib/admin/programs/public-page';
import type { Cropped } from '$lib/admin/settings/crop-image';
import { type CrumbHandle, ScreenHeading } from '$lib/admin/crumbs';
import { heldFor } from '$lib/admin/held-press';
import { useLandedToast } from '$lib/admin/landed-toast';
import { buttonState } from '$lib/admin/save-button-state';
import { savedSection } from '$lib/admin/saved-section';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress, UNREACHED } from '$lib/admin/unreached';
import {
	type AdminActionData,
	recordVersion,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { PROGRAM_TEXT_FIELDS, type ProgramInputValues } from '$lib/programs/fields';
import { PROGRAM_EDIT_FORM } from '$lib/programs/input-schema';
import { PROGRAM_STATUS_LABELS } from '$lib/programs/statuses';
import { redactPublicId } from '$lib/redact';
import { invalid, parseForm, submittedForm, submittedVersion, unread } from '$lib/server/conform';
import { loadFailed, notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { programPageUrl } from '$lib/server/pages/program-page';
import {
	archiveProgram,
	type ProgramSave,
	readProgram,
	readKeptPrograms,
	removeProgram,
	updateProgram
} from '$lib/server/programs/queries';
import {
	parseProgramInput,
	programInputValues,
	programInputValuesFrom
} from '$lib/server/programs/program-input';
import { database } from '../context';
import type { Route } from './+types/_app.admin.programs.$id';

// one cause: read as a loader, written by the action below. no client-side mutation path, per
// CLAUDE.md — everything that reaches the database goes through that action and nothing else.
// `clientAction` only answers, as its form's refusal, a press whose request never reached it
// ($lib/admin/unreached.ts).
//
// three submissions and one `action`, told apart by the box `whichForm` writes into each `<form>`.
// the mechanism is the seam's rather than this screen's, and `$lib/server/conform.ts`'s header is
// where it is argued.
//
// one card and not two, unlike ./admin.forms.$id.tsx: a cause is a name, a sentence and a goal, so
// there is nothing to split and one save covers the whole of what an operator typed.
//
// an archived cause draws a record rather than an editor, exactly as an archived form does — and
// for a stronger reason than that screen has: a retired cause is what the gifts already recorded
// against it still name, so the row is what a report reads and nothing here may move it.

/**
 * the ids this screen's forms answer to, literals rather than derived.
 *
 * the archive states no box and is a form all the same: the body has to say which of this screen's
 * submissions it is, and a rejection has to come back under an id the group does not answer to —
 * otherwise a refused archive would render as a complaint about a box a fundraiser filled in
 * correctly. its schema states nothing because there is nothing on that form to validate: the id it
 * acts on comes from the route, which is what keeps a stale tab from retiring a cause nobody was
 * looking at.
 */
const DETAILS_FORM_ID = 'program-edit';
const DELETE_FORM_ID = 'program-delete';
const ARCHIVE_FORM_ID = 'program-archive';

const PROGRAM_EDIT = defineForm({ id: DETAILS_FORM_ID, schema: PROGRAM_EDIT_FORM });
const PROGRAM_DELETE = defineForm({ id: DELETE_FORM_ID, schema: z.object({}) });
const PROGRAM_ARCHIVE = defineForm({ id: ARCHIVE_FORM_ID, schema: z.object({}) });

/** every form this screen carries, which is the list a submitted body is read against. */
const SCREEN_FORMS = [DETAILS_FORM_ID, ARCHIVE_FORM_ID, DELETE_FORM_ID] as const;

/** what redirected here, as the marker each leaves, and what its toast says. */
const LANDED_WORDS = {
	created: 'Program created',
	details: 'Program updated',
	archived: 'Program archived'
} as const;
const LANDINGS = ['created', 'details', 'archived'] as const;

/** what a name another cause already carries says, keyed to the box holding it. */
const NAME_TAKEN = 'A program with this name already exists.';

/**
 * the sentence a save answers with when the row is not there to be written.
 *
 * `updateProgram` refuses an archived row as well as a missing one at its `where`, and the page
 * offers no save for either — so this is a tab that was open when the cause was archived, or a
 * bookmark to one that is gone.
 */
const ROW_GONE =
	'Nothing was saved: this program has been archived, or it no longer exists. Reload the page to ' +
	'see how it stands.';

/**
 * what a save says when the cause has been saved since its page was drawn.
 *
 * answered at a 409 and keyed to no box: nothing typed is wrong, and the same body is refused
 * until the page is redrawn, which is the one move it names.
 */
const STALE_SAVE =
	'Nothing was saved: this program has changed since this page was opened. Reload the page to ' +
	'see how it stands, then make this change again.';

/**
 * what a photo id no stored image has says, at the photo's box. worded as the control's own
 * refusals are (`$lib/admin/page-edit/replace-photo.tsx`), since it is drawn under the same press.
 */
const noImage = (id: string) =>
	`No stored photo has the id "${redactPublicId(id)}". Choose the photo again.`;

/** what a save says when the write itself threw. */
const WRITE_FAILED = 'Saving this program failed and nothing was changed. Try again.';

/** what a refused archive says when the write threw. */
const ARCHIVE_FAILED = 'Archiving this program failed and nothing was changed. Try again.';

/** what a refused archive says when there was nothing to archive. */
const ARCHIVE_GONE =
	'Nothing was archived: this program is already archived, or it no longer exists. Reload the ' +
	'page to see how it stands.';

/** whether a field the parser rejected is one this action keys a message by, which is every one. */
function isTextField(field: string): field is (typeof PROGRAM_TEXT_FIELDS)[number] {
	return (PROGRAM_TEXT_FIELDS as readonly string[]).includes(field);
}

/** the section this screen sits under, named first in the trail and in the tab. */
const SECTION = 'Programs';

export const handle = {
	crumbs: ({ loaderData, pathname }) => [
		{ href: href('/admin/programs'), label: SECTION },
		{ href: pathname, label: loaderData?.name ?? SECTION }
	]
} satisfies CrumbHandle<Route.ComponentProps['loaderData']>;

export function meta({ loaderData, matches }: Route.MetaArgs): Route.MetaDescriptors {
	// the cause's own name, and the section's word where there is none to name — a mistyped id, a
	// read that failed.
	return [{ title: screenTitle(loaderData?.name ?? SECTION, matches) }];
}

export async function loader({ context, params, request, url }: Route.LoaderArgs) {
	const db = context.get(database);

	let kept = false;
	let record: Awaited<ReturnType<typeof readProgram>>;
	try {
		// an archived row comes back, deliberately. "this cause was retired" and "there is no such
		// cause" are different sentences on a screen, and a lookup that hid the first would collapse
		// them into a 404 an operator cannot act on.
		record = await readProgram(db, params.id);
		// deleting an active program in use archives it. once archived, that would do nothing.
		if (record?.status === 'archived') kept = (await readKeptPrograms(db)).has(params.id);
	} catch (e) {
		console.error('reading a program failed:', e);
		loadFailed('This program');
	}

	if (record === null) {
		// the id is in the address bar, so a wrong one is a typo or a stale bookmark rather than a
		// broken deployment. echoed through the public-id arm of `$lib/redact.ts`, which is the cap
		// against a path segment being text of any length.
		notFound(
			`No program has the id \`${redactPublicId(params.id)}\`. Check the address, or open /admin/programs for the programs this deployment has.`
		);
	}

	const archived = record.status === 'archived';

	// the outcome of whichever write on this screen just redirected here, taken: read and cleared on
	// this one response, so a reload reports nothing. taken after every read and every refusal above,
	// so a screen that could not be drawn burns no marker.
	const flash = await takeFlash(request, SAVED_FLASH);

	return data(
		{
			id: record.id,
			name: record.name,
			description: record.description,
			status: record.status,
			archived,
			// the address donors open, on the origin this screen was asked on as the page derives the
			// one it shares.
			publicUrl: programPageUrl(new URL(request.url).origin, record.id),
			// the boxes, or nothing for a cause nobody may edit: an archived one draws a record, so a
			// seed for it would be values for a form nothing renders.
			editor: archived ? null : programInputValuesFrom(record),
			// the photo the editor's hidden box is seeded with, drawn by id.
			imageId: record.imageId,
			// what just landed here, told in a toast. `null` for a marker that names none of them.
			landed: savedSection(flash?.marker ?? null, LANDINGS),
			kept,
			// confirmation state lives in the URL so a dialog stays reloadable without writing.
			// each is withheld where the action would refuse it: delete on an archived program in use,
			// and archive on a program already archived.
			confirmDelete: !kept && url.searchParams.get('confirm') === 'delete',
			confirmArchive: !archived && url.searchParams.get('confirm') === 'archive',
			// the version the save is written against, carried back in the `<form>` so a tab drawn
			// before another save is refused rather than putting back what that save moved.
			version: record.updatedAt.getTime()
		},
		// the header that burns the marker rides on the response that publishes it, so a reload of
		// this screen reports nothing. a `Set-Cookie` from a loader is sent without this route
		// exporting `headers` — react router preserves that one header on its own
		// (react-router/docs/how-to/headers.md).
		flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } }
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

	switch (submittedForm(body, SCREEN_FORMS)) {
		case DETAILS_FORM_ID:
			return saveDetails(args, body);
		case ARCHIVE_FORM_ID:
			return archive(args);
		case DELETE_FORM_ID:
			return remove(args);
	}

	// nesting these writes in `action` keeps $lib/server out of the browser exports
	// checked in ../routes.spec.ts.

	/** save what the editor holds, which is one decision and so one write. */
	async function saveDetails({ context, params, request }: Route.ActionArgs, body: FormData) {
		const id = params.id;
		const submission = parseForm(body, PROGRAM_EDIT);
		const parsed = parseProgramInput(programInputValues(body));

		if (!parsed.ok || !submission.ok) {
			const fieldErrors: Record<string, string[]> = {};
			if (!parsed.ok) {
				for (const [field, sentence] of Object.entries(parsed.errors)) {
					if (isTextField(field)) fieldErrors[field] = [sentence];
				}
			}
			return invalid(400, submission.reject({ fieldErrors }));
		}

		const version = submittedVersion(body);
		const imageId = submission.value.image_id;
		let saved: ProgramSave;
		try {
			saved = await updateProgram(context.get(database), id, version, parsed.value, imageId);
		} catch (e) {
			console.error('saving a program failed:', e);
			return invalid(500, submission.reject({ formErrors: [WRITE_FAILED] }));
		}

		// one sentence per answer. the name and the photo are the ones an operator can fix without
		// leaving the page, so each is keyed to its own box rather than banner-ed.
		if (saved === 'duplicate_name') {
			return invalid(400, submission.reject({ fieldErrors: { name: [NAME_TAKEN] } }));
		}
		if (saved === 'no_image') {
			const said = noImage(imageId ?? '');
			return invalid(400, submission.reject({ fieldErrors: { image_id: [said] } }));
		}
		if (saved === 'gone') return invalid(400, submission.reject({ formErrors: [ROW_GONE] }));
		if (saved === 'stale') {
			return invalid(409, submission.reject({ formErrors: [STALE_SAVE] }));
		}

		// POST-redirect-GET, so a reload does not re-post: the body in the browser's reload buffer
		// carries the version this write moved past, so a re-post would be refused as stale.
		return redirectWithFlash(request, SAVED_FLASH, screen(id), 'details');
	}

	/**
	 * retire this cause.
	 *
	 * its own submission rather than a status a `<select>` could write, because `PROGRAM_STATUSES`
	 * and `archived_at` are two representations of one fact and a cause holding one without the
	 * other reads retired on a screen and active to every form's picker. `archiveProgram` sets both
	 * in one statement.
	 *
	 * archive always keeps the row. only delete can remove an unused program.
	 */
	async function archive({ context, params, request }: Route.ActionArgs) {
		const id = params.id;
		let archived: boolean;
		try {
			archived = await archiveProgram(context.get(database), id);
		} catch (e) {
			console.error('archiving a program failed:', e);
			return invalid(500, unread(PROGRAM_ARCHIVE, ARCHIVE_FAILED));
		}

		if (!archived) return invalid(400, unread(PROGRAM_ARCHIVE, ARCHIVE_GONE));

		return redirectWithFlash(request, SAVED_FLASH, screen(id), 'archived');
	}
	async function remove({ context, params, request }: Route.ActionArgs) {
		const id = params.id;
		// a reference can appear after the question opens. removeProgram decides at write time.
		let removal: Awaited<ReturnType<typeof removeProgram>>;
		try {
			removal = await removeProgram(context.get(database), id);
		} catch (e) {
			console.error('deleting a program failed:', e);
			return invalid(500, unread(PROGRAM_DELETE, 'Reload the page before trying again.'));
		}
		if (removal === 'kept')
			return invalid(
				409,
				unread(
					PROGRAM_DELETE,
					'A gift, pledge, form or campaign uses this program, so it stays archived.'
				)
			);
		// a program already gone is what the press asked for.
		const outcome = removal === 'archived' ? 'archived' : 'deleted';
		return redirectWithFlash(request, SAVED_FLASH, href('/admin/programs'), `${outcome} ${id}`);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/** where saves and archives send the browser back to. */
function screen(id: string): string {
	return href('/admin/programs/:id', { id });
}

// what this page owes is one group that saves on its own, a rejected save that comes back with what
// was typed still in the boxes, and an archived cause that renders as a record rather than as an
// editable screen.
export default function Program({ loaderData, actionData }: Route.ComponentProps) {
	const { archived, description, editor, id, landed, name, status } = loaderData;
	const detailsHeading = useId();
	const publicHeading = useId();

	useLandedToast(loaderData, landed === null ? null : LANDED_WORDS[landed]);

	// an archive takes the press that held focus off the page with its form, so the title takes it.
	// keyed to the reading rather than to mount: the archive redirects to this same address, so this
	// component is never unmounted.
	useEffect(() => {
		if (landed === 'archived') document.querySelector<HTMLElement>('h1')?.focus();
	}, [loaderData, landed]);

	// what a refused archive said, which travels under its own form's id: the button submits no
	// values, so there is no box for a message to sit under and a page reading one channel for both
	// would render a refused archive as a complaint about an input a fundraiser filled in correctly.
	//
	// one node and two places, because the two are one sentence about one press. it belongs inside
	// the dialog the press was made in, and there is one state, a cause archived from somewhere else,
	// where there is no dialog for it to stand in.
	const archiveRefusal = formRefusal(PROGRAM_ARCHIVE, actionData);
	const notArchived = archiveRefusal ? (
		<Banner tone="blocker" word={archiveRefusal === UNREACHED ? 'Not confirmed' : 'Not archived'}>
			<MarkedText text={archiveRefusal} />
		</Banner>
	) : null;

	// whether the question is on the screen, which is what decides where that refusal is read.
	const asking = !archived && loaderData.confirmArchive;
	const deleteRefusal = formRefusal(PROGRAM_DELETE, actionData);
	const notDeleted = deleteRefusal ? (
		<Banner tone="blocker" word={deleteRefusal === UNREACHED ? 'Not confirmed' : 'Not deleted'}>
			<MarkedText text={deleteRefusal} />
		</Banner>
	) : null;
	const keptId = useId();

	return (
		// one column and the column is what spaces it: every block below carries no margin of its
		// own, so one that is not rendered leaves no space behind it.
		<Column wide>
			{/* the refusal, in the one state where the dialog it was answered from is no longer on the
			    screen. every other one is read inside that dialog, where the press was made — and it has
			    to be: the dialog is a modal, so a banner up here is behind an inert page. */}
			{asking ? null : notArchived}
			{loaderData.confirmDelete ? null : notDeleted}
			{/* the save's, where the program was archived meanwhile and its Save is gone. */}
			{editor === null ? <NotSaved refusal={formRefusal(PROGRAM_EDIT, actionData)} /> : null}

			{/* only an archived cause says its status: active is the normal state. */}
			<ScreenHeading
				title={name}
				status={
					archived ? (
						<StatusWord tone={PROGRAM_STATUS_TONES[status]}>
							{PROGRAM_STATUS_LABELS[status]}
						</StatusWord>
					) : undefined
				}
			/>

			{editor === null ? (
				<StoredRecord description={description} />
			) : (
				<Section card labelledBy={detailsHeading}>
					<h2 id={detailsHeading}>Program information</h2>
					<Editor
						boxes={editor}
						imageId={loaderData.imageId}
						version={loaderData.version}
						actionData={actionData}
					/>
				</Section>
			)}
			<Section card labelledBy={publicHeading}>
				<h2 id={publicHeading}>Public page</h2>
				<PublicPageCard url={loaderData.publicUrl} archived={archived} labelledBy={publicHeading} />
			</Section>

			<Stack tight>
				{loaderData.kept ? (
					<p className="adm-hint adm-held" id={keptId}>
						A gift, pledge, form or campaign uses this program.
					</p>
				) : null}
				<div className="adm-actions">
					{archived ? null : (
						<ProgramAction
							intent="archive"
							id={id}
							name={name}
							confirming={loaderData.confirmArchive}
							refusal={notArchived}
						/>
					)}
					{loaderData.kept ? (
						<Button type="button" {...heldFor(keptId)}>
							Delete this program
						</Button>
					) : (
						<ProgramAction
							intent="delete"
							id={id}
							name={name}
							archived={archived}
							confirming={loaderData.confirmDelete}
							refusal={notDeleted}
						/>
					)}
				</div>
			</Stack>
		</Column>
	);
}

/** the sentence a form was refused with that belongs to no box, or nothing where there is none. */
function formRefusal(
	form: { readonly id: string },
	actionData: AdminActionData
): string | undefined {
	return resultFor(form, actionData)?.error?.['']?.at(-1);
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
 * the one group, its own `<form>` with its own save at its own foot.
 *
 * a component of its own because the boxes are: an archived cause has no editor, so there is no
 * seed for one and the `useAdminForm` call has nothing to mount.
 */
function Editor({
	boxes,
	imageId,
	version,
	actionData
}: {
	readonly boxes: ProgramInputValues;
	/** the photo as the record holds it, which the hidden box is seeded with. */
	readonly imageId: string | null;
	/** the version of the cause this page was drawn from, which the save is written against. */
	readonly version: number;
	readonly actionData: AdminActionData;
}) {
	const [form, fields] = useAdminForm(PROGRAM_EDIT, actionData, {
		defaultValue: { ...boxes, image_id: imageId ?? '' }
	});
	// what a refused save said about the submission as a whole — a write that threw, a row that has
	// gone.
	const refusal = formRefusal(PROGRAM_EDIT, actionData);
	const refusalId = `${form.id}-refusal`;
	const photo = useProgramPhoto(imageId, actionData, fields.image_id.errors?.[0]);

	// which form is being submitted right now, read off the body the router is carrying rather than
	// off the navigation state alone: several forms post to one address, and a bare `submitting` would
	// put the dots on Save during an archive or delete as well.
	//
	// the whole navigation the press started, not its `submitting` half: a save answers with a
	// redirect, and a button pressable again while the landing loads would send a second press
	// carrying the version the first one moved past. `useFormAction` is the address this form
	// posts to, query included, and the navigation keeps it through that loading phase.
	const navigation = useNavigation();
	const here = useFormAction();
	const submitting =
		navigation.state !== 'idle' && navigation.formAction === here
			? navigation.formData?.get(WHICH_FORM)
			: null;

	const save = useSaveState({
		// a landed save is told in a toast, so the button draws no confirmation of its own.
		landed: false,
		// conform's own reading of its values against the record the boxes were seeded from
		// ($lib/admin/use-admin-form.ts).
		changed: form.dirty,
		pending: submitting === PROGRAM_EDIT.id
	});

	return (
		// no `action` attribute, so this posts to the address the operator is standing on and leaves
		// whatever is in its query alone — which can hold a confirmation.
		// `getFormProps` puts the form's own id on the element, which is what conform's focus move
		// looks the form up by; the hidden box beside it is what the *action* looks the form up by.
		<Form method="post" preventScrollReset {...getFormProps(form)}>
			<input {...whichForm(PROGRAM_EDIT.id)} />
			<input {...recordVersion(version)} />
			<ProgramFields
				boxes={{
					name: fields.name,
					description: fields.description,
					goal_mode: fields.goal_mode,
					goal_minor: fields.goal_minor
				}}
				photo={
					<ProgramPhotoControl
						imageId={photo.id}
						name={fields.image_id.name}
						onCropping={photo.cropping}
						onCropped={photo.cropped}
						state={photo.state}
						onRemove={photo.remove}
					/>
				}
				// held while a photo is cropped or uploading: the box still holds the photo it replaces, so a press
				// would save that one.
				footer={
					<PressAnswer
						id={refusalId}
						refusal={refusal === undefined ? null : <NotSaved refusal={refusal} />}
					>
						<div className="adm-actions">
							<SaveButton
								label="Save changes"
								state={photo.busy ? 'pending' : buttonState(save)}
								aria-describedby={refusal === undefined ? undefined : refusalId}
							/>
						</div>
					</PressAnswer>
				}
			/>
		</Form>
	);
}

/**
 * the photo the editor's hidden box holds: the record's until an upload lands or Remove clears it,
 * and written by nothing until Save changes posts the box.
 *
 * `refused` is the one sentence at the press — a crop or an upload that failed, or the save's own
 * refusal of the id, heard once per answer so a new pick clears it.
 */
function useProgramPhoto(seeded: string | null, actionData: AdminActionData, said?: string) {
	const upload = useFetcher<UploadAnswer>();
	const [id, setId] = useState(seeded);
	const [refused, setRefused] = useState(said ?? null);
	const [cropping, setCropping] = useState(false);

	const [answer, setAnswer] = useState(actionData);
	if (answer !== actionData) {
		setAnswer(actionData);
		setRefused(said ?? null);
	}

	const [landed, setLanded] = useState(upload.data);
	if (upload.data !== landed) {
		setLanded(upload.data);
		if (upload.data !== undefined && 'error' in upload.data) {
			setRefused(
				upload.data.reason === 'failed'
					? 'That didn’t go through. Choose the photo again.'
					: upload.data.error
			);
		} else if (upload.data !== undefined) {
			setId(upload.data.id);
		}
	}

	const uploading = upload.state !== 'idle';
	return {
		id,
		busy: cropping || uploading,
		state: uploading ? ('uploading' as const) : refused === null ? undefined : { refused },
		cropping: setCropping,
		cropped: (result: Cropped) => {
			if (!result.ok) {
				setRefused(result.refused);
				return;
			}
			setRefused(null);
			postPhoto(upload, result.blob);
		},
		remove: () => {
			setRefused(null);
			setId(null);
		}
	};
}

/**
 * an archived cause, read-only, with no save to be found.
 *
 * `updateProgram` refuses an archived row at the `where`, so a box here would be one whose button
 * never works — and there is no un-archive: it is not a screen this version has.
 *
 * the name and the status are the heading above rather than rows in here. a goal it was given is not
 * shown: the public page that drew it is closed.
 */
function StoredRecord({ description }: { readonly description: string | null }) {
	const heading = useId();
	return (
		<Section card labelledBy={heading}>
			<h2 id={heading}>How this program was described</h2>
			<p className="adm-prose">
				Nothing on an archived program can be changed. The gifts recorded against it still name it.
			</p>
			<dl>
				<div className="adm-setting adm-setting--stacked">
					<dt className="adm-setting__label">Description</dt>
					{/* the word rather than a blank, because a blank value beside a label reads as a
					    screen that failed to load one. */}
					<dd className="adm-setting__value adm-setting__value--wrap">{description ?? 'None'}</dd>
				</div>
			</dl>
		</Section>
	);
}

/**
 * the link opens a question without writing. replacing the same history entry keeps
 * the browser's back button from returning to a deleted program.
 *
 * the second step is a dialog, which is what every destructive confirmation on an operator surface
 * takes — `.adm-dialog__surface` in packages/operator/src/styles/adm.css states it. the `<form>` stands
 * around the whole dialog rather than around the control that submits it, which is the rule
 * packages/operator/src/components/shell/Dialog.jsx's header states: its actions row holds controls
 * and never a `form`, and a submit belongs to the form enclosing it whether or not the element is
 * painted in the top layer.
 */
function ProgramAction({
	intent,
	archived = false,
	id,
	name,
	confirming,
	refusal
}: {
	readonly id: string;
	readonly name: string;
	readonly intent: 'archive' | 'delete';
	readonly archived?: boolean;
	readonly confirming: boolean;
	/** what the last press was refused with, or nothing where there was no press. */
	readonly refusal: ReactNode;
}) {
	const navigate = useNavigate();
	const deleting = intent === 'delete';
	const form = deleting ? PROGRAM_DELETE : PROGRAM_ARCHIVE;

	// held for the whole navigation the press started: a second press during the redirect's loading
	// phase would re-submit against a row already archived or deleted, and a refused archive is not
	// revalidated.
	const navigation = useNavigation();
	const here = useFormAction();
	const posting =
		navigation.state !== 'idle' &&
		navigation.formAction === here &&
		navigation.formData?.get(WHICH_FORM) === form.id;

	// where the answer lands when the question is left. moving focus in is the dialog's own and is not
	// written here; handing it back cannot be the dialog's, because the link that asked is off the
	// page by the time the shell reads what to return to. so this is the return leg alone: cancel,
	// Escape and a press on the ground are one navigation to this same address, and a navigation
	// carrying nothing puts focus at the top of the document — while the link that asks is at the
	// foot of the page. `preventScrollReset` on each keeps the page where it is; this is the other
	// half, and without it a reader being read to is returned to the masthead by a press they made
	// at the bottom of the page (WCAG 2.4.3).
	//
	// a confirmed archive or delete is neither leg: archive lands on a record with no archive
	// section left (the title takes focus above), and delete redirects to the programs list.
	//
	// only when the state changes, so a page opened straight at `?confirm=archive` or
	// `?confirm=delete` — a reload, an address somebody pasted — lands where the browser puts it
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
					title={deleting ? `Delete ${name}?` : `Archive ${name}?`}
					busy={posting}
					danger={deleting ? 'Delete program' : 'Archive program'}
					dangerProps={{
						'aria-disabled': posting,
						'aria-busy': posting,
						onClick: (event) => {
							if (posting) event.preventDefault();
						}
					}}
					// taken down while a retry is out, so the same refusal twice is announced twice.
					refusal={posting ? null : refusal}
					// a `Link` rather than an anchor, so leaving the dialog is a navigation the router
					// handles rather than a full document load.
					cancel="Cancel"
					cancelProps={{
						as: Link,
						to: screen(id),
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
					onDismiss={() => navigate(screen(id), { replace: true, preventScrollReset: true })}
				>
					{deleting ? (
						<p className="adm-prose">
							This can’t be undone.
							{archived
								? null
								: ' If a gift, pledge, form or campaign uses this program, it’s archived instead.'}
						</p>
					) : (
						<p className="adm-prose">
							Donors can no longer choose this program or give on its public page. Forms dedicated
							to it and past gifts stay linked to it. You can’t undo this.
						</p>
					)}
				</Modal>
			</Form>
		);
	}

	// a link dressed as a button, because it writes nothing: it asks.
	return (
		<Button as={Link} replace preventScrollReset ref={ask} to={`${screen(id)}?confirm=${intent}`}>
			{deleting ? 'Delete this program' : 'Archive this program'}
		</Button>
	);
}
