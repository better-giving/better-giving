import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { getFormProps } from '@conform-to/react';
import type { MouseEvent } from 'react';
import { data, Form, href, Link, useNavigate, useNavigation, useSearchParams } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { screenTitle } from '$lib/admin/screen-title';
import { formStatusWord } from '$lib/admin/status-tones';
import { useTableFilters } from '$lib/admin/table-filters';
import { formPress } from '$lib/admin/unreached';
import { boxProps, useAdminForm, whichForm } from '$lib/admin/use-admin-form';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { NEW_FORM_INPUT } from '$lib/forms/input-schema';
import { NEW_FORM } from '$lib/forms/new-form';
import { takesNoGifts } from '$lib/forms/readiness';
import { FORM_STATUS_LABELS } from '$lib/forms/statuses';
import { readConfigEnv } from '$lib/server/config/env';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH } from '$lib/server/flash';
import { parseFormInput } from '$lib/server/forms/form-input';
import { FORM_FILTERS, readFormFilter } from '$lib/server/forms/list-filters';
import { readListedForms } from '$lib/server/forms/listed';
import { createForm, mintFormId } from '$lib/server/forms/queries';
import { formsReadiness } from '$lib/server/forms/readiness';
import { NO_SUCH_PROGRAM } from '$lib/server/forms/refusals';
import { readOrgProfile } from '$lib/server/org/queries';
import { readActivePrograms } from '$lib/server/programs/queries';
import { filterSearch } from '$lib/table-filters';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.forms._index';

// every donation form that isn't archived and no page owns, newest first, with what it has raised
// and its goal.
// Create form asks in a dialog on `?new` and opens the form it makes, keeping the filter in the address.
// a live form says Not taking gifts while `takesNoGifts` holds, because `publishedConfig` in
// $lib/server/forms/published-config.ts serves nothing then.
//
// neither the database's type nor the `form` table is named in this route, and neither may be.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donation forms';

const SCREEN = href('/admin/forms');
const MORE = href('/admin/forms/more');

const NEW_PARAM = 'new';
const CREATE_FORM_ID = 'form-create';
const FORM_CREATE = defineForm({ id: CREATE_FORM_ID, schema: NEW_FORM_INPUT });
const CREATE_UNREADABLE =
	'Nothing was created: this page did not submit an id for the form. Reload it, then try again.';
const CREATE_FAILED = 'Creating this form failed and nothing was saved. Try again.';
/** the element the table is named by. */
const TABLE_NAME = 'forms-table';

const COLUMNS = [
	{ key: 'form', label: 'Form' },
	{ key: 'status', label: 'Status' },
	{ key: 'program', label: 'Program' },
	{ key: 'raised', label: 'Raised', kind: 'money' },
	{ key: 'goal', label: 'Goal', kind: 'money' },
	{ key: 'donations', label: 'Donations', kind: 'count' },
	{ key: 'created', label: 'Created' }
] as const;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const db = context.get(database);
	const { statuses } = readFormFilter(url.searchParams);
	const creating = url.searchParams.has(NEW_PARAM);

	let listed: Awaited<ReturnType<typeof readListedForms>>;
	let programs: Awaited<ReturnType<typeof readActivePrograms>>;
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	try {
		[listed, programs, profile] = await Promise.all([
			readListedForms(db, url.searchParams),
			creating ? readActivePrograms(db) : [],
			readOrgProfile(db)
		]);
	} catch (e) {
		console.error('loading the donation forms page failed:', e);
		loadFailed('This page');
	}

	const env = context.get(platform).env;
	return data({
		rows: listed.rows,
		next: listed.next,
		filters: FORM_FILTERS,
		// both ticked reads as neither, so a narrowed list is under exactly one.
		only: statuses[0] ?? null,
		giftsBlocked: takesNoGifts(formsReadiness(profile, readConfigEnv(env))),
		creating: creating
			? {
					newId: mintFormId(),
					programs: programs.map(({ id, name }) => ({ value: id, label: name }))
				}
			: null
	});
}

export async function action({ context, request, url }: Route.ActionArgs) {
	const body = await request.formData();
	const db = context.get(database);
	submittedForm(body, [CREATE_FORM_ID]);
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
	const record = href('/admin/forms/:id', { id });
	const filters = filterSearch(url.searchParams, FORM_FILTERS).toString();
	return redirectWithFlash(
		request,
		SAVED_FLASH,
		filters ? `${record}?${filters}` : record,
		'created'
	);
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/** the list under `filters`, asking `more` where it is given. */
function listAt(filters: string, more = ''): string {
	const search = [filters, more].filter((part) => part !== '').join('&');
	return search === '' ? SCREEN : `${SCREEN}?${search}`;
}

type Data = Route.ComponentProps['loaderData'];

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

export default function DonationForms({ loaderData, actionData }: Route.ComponentProps) {
	const { filters, only, giftsBlocked, creating } = loaderData;
	const [search] = useSearchParams();
	const under = filterSearch(search, filters).toString();
	const { rows, more } = useLoadMore({
		rows: loaderData.rows,
		next: loaderData.next,
		under,
		read: batchesFrom(MORE, under)
	});
	const filtering = useTableFilters(filters);
	const counts = new Map<string, number>();
	for (const { name } of rows) counts.set(name, (counts.get(name) ?? 0) + 1);
	return (
		<Column wide>
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					<Button as={Link} to={listAt(under, NEW_PARAM)} preventScrollReset variant="primary">
						Create form
					</Button>
				}
			/>
			<h2 id={TABLE_NAME} className="ds-sr-only">
				{SCREEN_TITLE}
			</h2>
			<DataTable
				namedBy={TABLE_NAME}
				filtering={filtering}
				more={more}
				columns={COLUMNS}
				rows={rows.map((row) => {
					const { word, tone } = formStatusWord(row.status, giftsBlocked);
					return {
						id: row.id,
						cells: {
							form: (
								<span className="adm-forms__name">
									<Mark name="tag" />
									<span>{row.name}</span>
									<Link
										to={{ pathname: href('/admin/forms/:id', { id: row.id }), search: under }}
										aria-label={
											counts.get(row.name) === 1
												? `View ${row.name}`
												: `View ${row.name} with ID ${row.id}`
										}
									>
										View
									</Link>
								</span>
							),
							status: <StatusWord tone={tone}>{word}</StatusWord>,
							program: row.program,
							raised: row.raised,
							goal: row.goal,
							donations: row.donations,
							created: <LocalTime at={row.createdAt} style="us-day" />
						}
					};
				})}
				empty={<NoForms only={only} />}
			/>
			{creating === null ? null : (
				<NewFormCard {...creating} under={under} actionData={actionData} />
			)}
		</Column>
	);
}

/** the table's empty row: phrasing content, which is what the row takes. */
function NoForms({ only }: { readonly only: Data['only'] }) {
	if (only === null) return <strong>No forms yet</strong>;
	return (
		<span>
			<strong>No {FORM_STATUS_LABELS[only].toLowerCase()} forms found</strong>
			<br />
			Try another status.
		</span>
	);
}

/** Create form's question, in the top layer while the address asks it. */
function NewFormCard({
	newId,
	programs,
	under,
	actionData
}: NonNullable<Data['creating']> & {
	readonly under: string;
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
	const list = listAt(under);

	return (
		// stated, because the router's default is built from the address, which the server holds as
		// `?new=` and the browser as `?new`. still asking, so a refusal is drawn in the dialog.
		<Form
			method="post"
			action={listAt(under, `${NEW_PARAM}&index`)}
			preventScrollReset
			{...getFormProps(form)}
		>
			<input {...whichForm(FORM_CREATE.id)} />
			<input type="hidden" name={fields.new_id.name} value={newId} />
			<Modal
				title="Create donation form"
				commit="Create donation form"
				commitProps={{ type: 'submit', ...held }}
				refusal={
					refusal === undefined ? null : (
						<Banner tone="blocker" word="Not created">
							<MarkedText text={refusal} />
						</Banner>
					)
				}
				cancel="Cancel"
				cancelProps={{ as: Link, to: list, preventScrollReset: true }}
				onDismiss={() => navigate(list, { preventScrollReset: true })}
			>
				<div className="adm-stack">
					{programs.length === 0 && programError === undefined ? (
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
						{...boxProps(fields.name)}
						error={nameError === undefined ? undefined : <MarkedText text={nameError} />}
					/>
				</div>
			</Modal>
		</Form>
	);
}
