import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { Column, List } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { type MouseEvent, useEffect } from 'react';
import { data, Form, href, Link, useNavigate, useNavigation } from 'react-router';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { heldFor } from '$lib/admin/held-press';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { PROGRAM_STATUS_TONES } from '$lib/admin/status-tones';
import { formPress } from '$lib/admin/unreached';
import { type AdminActionData, resultFor, whichForm } from '$lib/admin/use-admin-form';
import { defineForm, type RejectionStatus, WHICH_FORM } from '$lib/forms/definition';
import { imageSrc } from '$lib/page/image-src';
import { PROGRAM_STATUS_LABELS } from '$lib/programs/statuses';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import {
	createNewProgram,
	readKeptPrograms,
	readPrograms,
	removeProgram
} from '$lib/server/programs/queries';
import { database } from '../context';
import type { Route } from './+types/_app.admin.programs._index';

// every program, newest first and archived last. Create program makes one from a press and opens its
// editor; Delete is held on an archived program still in use, and on any other asks in a dialog on
// `?delete={id}`, where the write alone decides whether the program goes or is archived
// (`removeProgram` in $lib/server/programs/queries.ts).
//
// neither the database's type nor the `program` table is named in this route, and neither may be.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Programs';

const SCREEN = href('/admin/programs');

/** where Create program posts: stated, so a press beside an open question carries none of it. */
const CREATE_ACTION = `${SCREEN}?index`;

/** the address's param naming, by id, the program the delete dialog asks about. */
const DELETE_PARAM = 'delete';

const CREATE_FORM_ID = 'program-create';
/** what Create program is described by while its last press is refused. */
const CREATE_REFUSAL = 'program-create-refusal';
const DELETE_FORM_ID = 'program-delete';
const FORM_IDS = [CREATE_FORM_ID, DELETE_FORM_ID] as const;

/** the box carrying the id the page was drawn with, which makes a second press the same program. */
const NEW_ID = 'new_id';
/** the box Delete names its program in. */
const PROGRAM_ID = 'program_id';

const PROGRAM_CREATE = defineForm({
	id: CREATE_FORM_ID,
	// the canonical uuid form, which is what `uuidv7()` writes.
	schema: z.object({
		[NEW_ID]: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
	})
});
const PROGRAM_DELETE = defineForm({
	id: DELETE_FORM_ID,
	schema: z.object({ [PROGRAM_ID]: z.string() })
});

const CREATE_UNREADABLE =
	'Nothing was created: this page did not submit an id for the program. Reload it, then try again.';
const CREATE_FAILED = 'Creating a program failed and nothing was saved. Try again.';
const DELETE_FAILED = 'Deleting this program failed and nothing was changed. Try again.';
const IN_USE = 'A gift, form or campaign uses this program.';
const KEPT = 'A gift, form or campaign uses this program, so it stays archived.';

const OUTCOMES = ['deleted', 'archived'] as const;
type Outcome = (typeof OUTCOMES)[number];

const LANDED_WORDS: Record<Outcome, string> = {
	deleted: 'Program deleted',
	archived: 'Program archived'
};

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	const db = context.get(database);
	let rows: Awaited<ReturnType<typeof readPrograms>>;
	let kept: Awaited<ReturnType<typeof readKeptPrograms>>;
	try {
		[rows, kept] = await Promise.all([readPrograms(db), readKeptPrograms(db)]);
	} catch (e) {
		console.error('loading the programs page failed:', e);
		loadFailed('This page');
	}
	const programs = rows.map(({ id, name, imageId, status }) => ({
		id,
		name,
		imageId,
		status,
		// archived and still in use, so Delete would change nothing.
		kept: kept.has(id)
	}));

	// taken after the read, so a list that could not load burns no marker; and its id is matched
	// against the rows, so one no row answers to reaches the page as nothing.
	const flash = await takeFlash(request, SAVED_FLASH);
	const [word, landedId] = flash?.marker.split(' ') ?? [];
	const outcome = OUTCOMES.find((one) => one === word);

	return data(
		{
			programs,
			newId: uuidv7(),
			deleting:
				programs.find(({ id, kept }) => id === url.searchParams.get(DELETE_PARAM) && !kept) ?? null,
			landed:
				outcome === undefined
					? null
					: { outcome, id: programs.find(({ id }) => id === landedId)?.id ?? null }
		},
		flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } }
	);
}

export async function action({ context, request }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	switch (submittedForm(body, FORM_IDS)) {
		case CREATE_FORM_ID:
			return create();
		case DELETE_FORM_ID:
			return remove();
	}

	async function create() {
		const submission = parseForm(body, PROGRAM_CREATE);
		if (!submission.ok) {
			return invalid(400, submission.reject({ formErrors: [CREATE_UNREADABLE] }));
		}
		const id = submission.value[NEW_ID];
		try {
			await createNewProgram(db, id);
		} catch (e) {
			console.error('making a program failed:', e);
			return invalid(500, submission.reject({ formErrors: [CREATE_FAILED] }));
		}
		return redirectWithFlash(request, SAVED_FLASH, href('/admin/programs/:id', { id }), 'created');
	}

	async function remove() {
		const submission = parseForm(body, PROGRAM_DELETE);
		if (!submission.ok) return invalid(400, submission.reject());
		const id = submission.value[PROGRAM_ID];
		const refuse = (status: RejectionStatus, text: string) =>
			invalid(status, submission.reject({ formErrors: [text] }));

		let removal: Awaited<ReturnType<typeof removeProgram>>;
		try {
			removal = await removeProgram(db, id);
		} catch (e) {
			console.error('deleting a program failed:', e);
			return refuse(500, DELETE_FAILED);
		}
		if (removal === 'kept') return refuse(409, KEPT);
		// a program already gone is what the press asked for.
		const outcome: Outcome = removal === 'archived' ? 'archived' : 'deleted';
		return redirectWithFlash(request, SAVED_FLASH, SCREEN, `${outcome} ${id}`);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

type Row = Route.ComponentProps['loaderData']['programs'][number];

/** a row's title, where focus goes when a press left the row on the list. */
const titleId = (id: string) => `program-title-${id}`;

/** what the last press of `form` was refused with; nothing where it was not. */
const refusalOf = (form: { readonly id: string }, actionData: AdminActionData) =>
	resultFor(form, actionData)?.error?.['']?.at(-1);

/** whether `form`'s press is in flight, held through the redirect's load as well. */
function usePressing(form: { readonly id: string }): boolean {
	const navigation = useNavigation();
	return (
		navigation.state !== 'idle' &&
		navigation.formAction?.split('?')[0] === SCREEN &&
		navigation.formData?.get(WHICH_FORM) === form.id
	);
}

/** a submit held while its own press is in flight: advisory, so focus stays on it. */
const held = (pressing: boolean) => ({
	'aria-disabled': pressing,
	'aria-busy': pressing,
	onClick: (event: MouseEvent<HTMLButtonElement>) => {
		if (pressing) event.preventDefault();
	}
});

export default function Programs({ loaderData, actionData }: Route.ComponentProps) {
	const { programs, newId, deleting, landed } = loaderData;
	const creating = usePressing(PROGRAM_CREATE);
	const createRefusal = refusalOf(PROGRAM_CREATE, actionData);

	// keyed to the flash's own object, new on the load a press redirected to and null on every load
	// after, so a revalidation moves nobody.
	useEffect(() => {
		if (landed === null) return;
		const title = landed.id === null ? null : document.getElementById(titleId(landed.id));
		(title ?? document.querySelector<HTMLElement>('h1'))?.focus();
	}, [landed]);
	useLandedToast(landed, landed === null ? null : LANDED_WORDS[landed.outcome]);

	return (
		<Column wide>
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					<Form method="post" action={CREATE_ACTION} className="adm-headpress">
						<input {...whichForm(PROGRAM_CREATE.id)} />
						<input type="hidden" name={NEW_ID} value={newId} />
						<Button
							type="submit"
							variant="primary"
							aria-describedby={createRefusal === undefined ? undefined : CREATE_REFUSAL}
							{...held(creating)}
						>
							Create program
						</Button>
					</Form>
				}
			/>
			{createRefusal === undefined ? null : (
				<div id={CREATE_REFUSAL} className="adm-headpress__said">
					<Banner tone="blocker" word="Not created">
						<MarkedText text={createRefusal} />
					</Banner>
				</div>
			)}

			{programs.length === 0 ? (
				<section className="ds-state-card">
					<h2 className="ds-state-card-title">No programs yet</h2>
					<p className="ds-state-card-body">Programs you add will show up here.</p>
				</section>
			) : (
				<List>
					{programs.map((row) => (
						<ProgramRecord key={row.id} row={row} />
					))}
				</List>
			)}

			{deleting === null ? null : (
				<DeleteConfirm row={deleting} refusal={refusalOf(PROGRAM_DELETE, actionData)} />
			)}
		</Column>
	);
}

function ProgramRecord({ row: { id, name, imageId, status, kept } }: { readonly row: Row }) {
	const keptId = `program-kept-${id}`;
	const editor = href('/admin/programs/:id', { id });
	return (
		<section className="adm-record">
			<div className="adm-record__row">
				<div className="adm-record__lead">
					<span className="ds-avatar ds-avatar-lg ds-avatar-square" aria-hidden="true">
						{imageId === null ? (
							<Mark name="image" />
						) : (
							<img className="ds-avatar-img" src={imageSrc(imageId)} alt="" />
						)}
					</span>
					<h2 className="adm-record__title" id={titleId(id)} tabIndex={-1}>
						{name}
					</h2>
					{status === 'archived' ? (
						<StatusWord tone={PROGRAM_STATUS_TONES[status]}>
							{PROGRAM_STATUS_LABELS[status]}
						</StatusWord>
					) : null}
				</div>
				<div className="adm-actions">
					{kept ? (
						<Button type="button" aria-label={`Delete ${name}`} {...heldFor(keptId)}>
							Delete
						</Button>
					) : (
						// a link, because it writes nothing: it asks.
						<Button
							as={Link}
							to={`${SCREEN}?${DELETE_PARAM}=${encodeURIComponent(id)}`}
							preventScrollReset
							aria-label={`Delete ${name}`}
						>
							Delete
						</Button>
					)}
					<Button as={Link} to={editor} aria-label={`Edit ${name}`}>
						Edit
					</Button>
				</div>
			</div>
			{kept ? (
				<p className="adm-hint adm-held" id={keptId}>
					{IN_USE}
				</p>
			) : null}
		</section>
	);
}

/** Delete's question about one row, in the top layer while the address asks it. */
function DeleteConfirm({
	row,
	refusal
}: {
	readonly row: Row;
	readonly refusal: string | undefined;
}) {
	const navigate = useNavigate();
	const deleting = usePressing(PROGRAM_DELETE);
	return (
		<Form method="post" preventScrollReset>
			<input {...whichForm(PROGRAM_DELETE.id)} />
			<input type="hidden" name={PROGRAM_ID} value={row.id} />
			<Modal
				title={`Delete ${row.name}?`}
				danger="Delete program"
				dangerProps={{ type: 'submit', ...held(deleting) }}
				refusal={
					refusal === undefined ? null : (
						<Banner tone="blocker" word="Not deleted">
							<MarkedText text={refusal} />
						</Banner>
					)
				}
				cancel="Cancel"
				cancelProps={{ as: Link, to: SCREEN, preventScrollReset: true }}
				onDismiss={() => navigate(SCREEN, { preventScrollReset: true })}
			>
				<p className="adm-prose">
					This can’t be undone.
					{row.status === 'archived'
						? null
						: ' If a gift, form or campaign uses it, it’s archived instead.'}
				</p>
			</Modal>
		</Form>
	);
}
