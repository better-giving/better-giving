import { Button } from '@better-giving/operator/components/controls/Button';
import { Column, List } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { type MouseEvent, useEffect } from 'react';
import { data, Form, href, Link, useNavigation } from 'react-router';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { PROGRAM_STATUS_TONES } from '$lib/admin/status-tones';
import { formPress } from '$lib/admin/unreached';
import { type AdminActionData, resultFor, whichForm } from '$lib/admin/use-admin-form';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { imageSrc } from '$lib/page/image-src';
import { PROGRAM_STATUS_LABELS } from '$lib/programs/statuses';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { createNewProgram, readPrograms } from '$lib/server/programs/queries';
import { database } from '../context';
import type { Route } from './+types/_app.admin.programs._index';

// every program, newest first and archived last. Create program makes one from a press and opens its
// editor.
//
// neither the database's type nor the `program` table is named in this route, and neither may be.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Programs';

const SCREEN = href('/admin/programs');

const CREATE_ACTION = `${SCREEN}?index`;

const CREATE_FORM_ID = 'program-create';
/** what Create program is described by while its last press is refused. */
const CREATE_REFUSAL = 'program-create-refusal';
/** the box carrying the id the page was drawn with, which makes a second press the same program. */
const NEW_ID = 'new_id';
const PROGRAM_CREATE = defineForm({
	id: CREATE_FORM_ID,
	// the canonical uuid form, which is what `uuidv7()` writes.
	schema: z.object({
		[NEW_ID]: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
	})
});
const CREATE_UNREADABLE =
	'Nothing was created: this page did not submit an id for the program. Reload it, then try again.';
const CREATE_FAILED = 'Creating a program failed and nothing was saved. Try again.';
const OUTCOMES = ['deleted', 'archived'] as const;
type Outcome = (typeof OUTCOMES)[number];

const LANDED_WORDS: Record<Outcome, string> = {
	deleted: 'Program deleted',
	archived: 'Program archived'
};

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	let rows: Awaited<ReturnType<typeof readPrograms>>;

	try {
		rows = await readPrograms(db);
	} catch (e) {
		console.error('loading the programs page failed:', e);
		loadFailed('This page');
	}
	const programs = rows.map(({ id, name, imageId, status }) => ({
		id,
		name,
		imageId,
		status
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
	submittedForm(body, [CREATE_FORM_ID]);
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
	const { programs, newId, landed } = loaderData;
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
				</section>
			) : (
				<List>
					{programs.map((row) => (
						<ProgramRecord key={row.id} row={row} />
					))}
				</List>
			)}
		</Column>
	);
}

function ProgramRecord({ row: { id, name, imageId, status } }: { readonly row: Row }) {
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
				<Button as={Link} to={editor} aria-label={`View ${name}`}>
					View
				</Button>
			</div>
		</section>
	);
}
