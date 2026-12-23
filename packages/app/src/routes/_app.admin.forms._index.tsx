import { elementSnippet, runtimeSnippet } from '@better-giving/form/embed/snippet';
import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Field } from '@better-giving/operator/components/forms/Field';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import { getFormProps } from '@conform-to/react';
import { type MouseEvent, useEffect, useRef } from 'react';
import { data, Form, href, Link, useNavigate, useNavigation, useSearchParams } from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { screenTitle } from '$lib/admin/screen-title';
import { formStatusWord } from '$lib/admin/status-tones';
import { useTableFilters } from '$lib/admin/table-filters';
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
import { LocalTime } from '$lib/admin/viewer-time.react';
import { defineForm, type RejectionStatus, WHICH_FORM } from '$lib/forms/definition';
import { ORIGINS_FORM_ID } from '$lib/forms/fields';
import { NEW_FORM_INPUT } from '$lib/forms/input-schema';
import { NEW_FORM } from '$lib/forms/new-form';
import { takesNoGifts } from '$lib/forms/readiness';
import { FORM_STATUS_LABELS } from '$lib/forms/statuses';
import { publishedOrigin, readAuthEnv, readPin } from '$lib/server/auth';
import { readConfigEnv } from '$lib/server/config/env';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { loadFailed } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { parseFormInput } from '$lib/server/forms/form-input';
import { FORM_FILTERS, readFormFilter } from '$lib/server/forms/list-filters';
import { readListedForms } from '$lib/server/forms/listed';
import {
	createForm,
	disableForm,
	mintFormId,
	readForm,
	readOwningPage
} from '$lib/server/forms/queries';
import { formsReadiness } from '$lib/server/forms/readiness';
import { NO_SUCH_PROGRAM, pageOwnedRefusal } from '$lib/server/forms/refusals';
import { readOrgProfile } from '$lib/server/org/queries';
import { readActivePrograms } from '$lib/server/programs/queries';
import { filterSearch } from '$lib/table-filters';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.forms._index';

// every donation form that isn't archived and no page owns, newest first, with what it has raised.
// Create form asks in a dialog on `?new` and opens the form it makes, a row's snippet opens on
// `?embed={id}`, and Disable asks on `?disable={id}`. each keeps the list's filter in the address.
//
// every form's snippet is handed out, whatever this deployment can charge: a misconfigured one gives
// a snippet that says nothing on the org's own site, and Payments is where that is read. a live form
// says Not taking gifts while `takesNoGifts` holds, because `publishedConfig` in
// $lib/server/forms/published-config.ts serves nothing then.
//
// neither the database's type nor the `form` table is named in this route, and neither may be.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Donation forms';

const SCREEN = href('/admin/forms');
const MORE = href('/admin/forms/more');

const NEW_PARAM = 'new';
const DISABLE_PARAM = 'disable';
const EMBED_PARAM = 'embed';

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

/** the element the table is named by. */
const TABLE_NAME = 'forms-table';

/** the tip every row's snippet press shares. */
const SNIPPET_TIP = 'tip-snippet';

const COLUMNS = [
	{ key: 'form', label: 'Form' },
	{ key: 'status', label: 'Status' },
	{ key: 'program', label: 'Program' },
	{ key: 'raised', label: 'Raised' },
	{ key: 'donations', label: 'Donations', kind: 'count' },
	{ key: 'created', label: 'Created' },
	{
		key: 'actions',
		label: <span className="adm-vh">Actions</span>,
		actions: true,
		neverDash: true
	}
] as const;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	const db = context.get(database);
	const { statuses } = readFormFilter(url.searchParams);
	const asked = url.searchParams.get(DISABLE_PARAM);
	const embed = url.searchParams.get(EMBED_PARAM);
	const creating = url.searchParams.has(NEW_PARAM);

	let listed: Awaited<ReturnType<typeof readListedForms>>;
	let programs: Awaited<ReturnType<typeof readActivePrograms>>;
	let named: Awaited<ReturnType<typeof readForm>>;
	let owner: Awaited<ReturnType<typeof readOwningPage>>;
	let profile: Awaited<ReturnType<typeof readOrgProfile>>;
	let pasted: Awaited<ReturnType<typeof readForm>>;
	let pastedOwner: Awaited<ReturnType<typeof readOwningPage>>;
	try {
		[listed, programs, named, owner, profile, pasted, pastedOwner] = await Promise.all([
			readListedForms(db, url.searchParams),
			creating ? readActivePrograms(db) : [],
			asked === null ? null : readForm(db, asked),
			asked === null ? null : readOwningPage(db, asked, Date.now()),
			readOrgProfile(db),
			embed === null ? null : readForm(db, embed),
			embed === null ? null : readOwningPage(db, embed, Date.now())
		]);
	} catch (e) {
		console.error('loading the donation forms page failed:', e);
		loadFailed('This page');
	}

	// taken after the reads, so a list that could not load burns no marker.
	const flash = await takeFlash(request, SAVED_FLASH);
	const [word, landedId] = flash?.marker.split(' ') ?? [];

	// where `BETTER_AUTH_URL` pins an address, the pasted block names it, whichever host this list is
	// read at.
	const env = context.get(platform).env;
	const origin = publishedOrigin(url, readPin(readAuthEnv(env)));

	return data(
		{
			rows: listed.rows,
			next: listed.next,
			filters: FORM_FILTERS,
			// both ticked reads as neither, so a narrowed list is under exactly one.
			only: statuses[0] ?? null,
			giftsBlocked: takesNoGifts(formsReadiness(profile, readConfigEnv(env))),
			embedding:
				pasted === null || pasted.status === 'archived' || pastedOwner !== null
					? null
					: {
							id: pasted.id,
							name: pasted.name,
							runtime: runtimeSnippet(origin),
							element: elementSnippet(pasted.id)
						},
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
			undisabled: asked === null ? null : undisabled(asked),
			landed: word === DISABLED && landedId !== undefined ? { id: landedId } : null
		},
		flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } }
	);

	/** why the form asked about can't be disabled; null where it can. */
	function undisabled(id: string) {
		if (owner !== null) return { id, inactive: false, refusal: pageOwnedRefusal(owner) };
		if (named?.status === 'live') return null;
		const inactive = named?.status === 'draft';
		return { id, inactive, refusal: inactive ? DISABLE_INACTIVE : DISABLE_GONE };
	}
}

export async function action({ context, request, url }: Route.ActionArgs) {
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
		return redirectWithFlash(
			request,
			SAVED_FLASH,
			listAt(filterSearch(url.searchParams, FORM_FILTERS).toString()),
			`${DISABLED} ${id}`
		);
	}
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/** the list under `filters`, asking `more` where it is given. */
function listAt(filters: string, more = ''): string {
	const search = [filters, more].filter((part) => part !== '').join('&');
	return search === '' ? SCREEN : `${SCREEN}?${search}`;
}

const asksDisable = (id: string) => `${DISABLE_PARAM}=${encodeURIComponent(id)}`;
const asksEmbed = (id: string) => `${EMBED_PARAM}=${encodeURIComponent(id)}`;

type Data = Route.ComponentProps['loaderData'];

/** a row's name, where focus goes when a press left the row on the list. */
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

export default function DonationForms({ loaderData, actionData }: Route.ComponentProps) {
	const { filters, only, giftsBlocked, creating, embedding, disabling, undisabled, landed } =
		loaderData;
	const [search] = useSearchParams();
	const under = filterSearch(search, filters).toString();
	const { rows, more, revise } = useLoadMore({
		rows: loaderData.rows,
		next: loaderData.next,
		under,
		read: batchesFrom(MORE, under)
	});
	const filtering = useTableFilters(filters);
	useTips();
	const disableRefusal = refusalOf(FORM_DISABLE, actionData) ?? undisabled?.refusal;

	// a form just disabled leaves the active list and keeps its place on the whole one.
	const leaves = only === 'live';
	useEffect(() => {
		if (landed === null) return;
		revise(landed.id, (row) => (leaves ? null : { ...row, status: 'draft' }));
		const name = leaves ? null : document.getElementById(nameId(landed.id));
		(name ?? document.querySelector<HTMLElement>('h1'))?.focus();
	}, [landed, leaves, revise]);
	// a row held since Load more may still offer the Disable the loader just refused.
	// a filter tick answers again for the same form, and the focus stays on the filter then.
	const answered = useRef<string>(undefined);
	useEffect(() => {
		const again = answered.current === undisabled?.id;
		answered.current = undisabled?.id;
		if (undisabled === null) return;
		revise(undisabled.id, (row) =>
			undisabled.inactive && !leaves ? { ...row, status: 'draft' } : null
		);
		if (!again) document.querySelector<HTMLElement>('h1')?.focus();
	}, [undisabled, leaves, revise]);
	useLandedToast(landed, landed === null ? null : 'Form deactivated');

	return (
		<Column wide>
			<ScreenHeading title={SCREEN_TITLE} />
			{disableRefusal === undefined || disabling !== null ? null : (
				<NotDisabled refusal={disableRefusal} />
			)}
			<div className="adm-forms__lead">
				<p>Accept donations from your website today!</p>
				<Button as={Link} to={listAt(under, NEW_PARAM)} preventScrollReset variant="primary">
					Create form
				</Button>
			</div>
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
									<Link id={nameId(row.id)} to={href('/admin/forms/:id', { id: row.id })}>
										{row.name}
									</Link>
								</span>
							),
							status: <StatusWord tone={tone}>{word}</StatusWord>,
							program: row.program,
							raised: row.raised,
							donations: row.donations,
							created: <LocalTime at={row.createdAt} style="us-day" />,
							actions: (
								<span className="adm-forms__presses">
									{row.status === 'live' ? (
										<Link
											className="ds-text-btn ds-text-btn-destructive ds-text-btn-xs"
											to={listAt(under, asksDisable(row.id))}
											preventScrollReset
											aria-label={`Disable ${row.name}`}
										>
											Disable
										</Link>
									) : null}
									<Link
										className="ds-icon-bare ds-icon-bare-sm"
										to={listAt(under, asksEmbed(row.id))}
										preventScrollReset
										aria-label={`Get the snippet for ${row.name}`}
										data-ds-tip={SNIPPET_TIP}
									>
										<Mark name="code" />
									</Link>
								</span>
							)
						}
					};
				})}
				empty={<NoForms only={only} />}
			/>
			<Tip id={SNIPPET_TIP} hidden>
				Get the snippet
			</Tip>

			{embedding === null ? null : <EmbedCard form={embedding} under={under} />}
			{creating === null ? null : (
				<NewFormCard {...creating} under={under} actionData={actionData} />
			)}
			{disabling === null ? null : (
				<DisableConfirm form={disabling} under={under} refusal={disableRefusal} />
			)}
		</Column>
	);
}

/** the table's empty row: phrasing content, which is what the row takes. */
function NoForms({ only }: { readonly only: Data['only'] }) {
	const [title, line] =
		only === null
			? ['No forms found', 'Forms you create will show up here.']
			: [`No ${FORM_STATUS_LABELS[only].toLowerCase()} forms found`, 'Try another status.'];
	return (
		<span>
			<strong>{title}</strong>
			<br />
			{line}
		</span>
	);
}

/**
 * one form's snippet, in the top layer while the address asks it: the runtime once per page, and the
 * element wherever the form is to appear. `@better-giving/form/embed/snippet` spells both.
 */
function EmbedCard({
	form,
	under
}: {
	readonly form: NonNullable<Data['embedding']>;
	readonly under: string;
}) {
	const navigate = useNavigate();
	const list = listAt(under);
	return (
		<Modal
			title={form.name}
			exitProps={{ as: Link, to: list, preventScrollReset: true }}
			onDismiss={() => navigate(list, { preventScrollReset: true })}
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
				commit="Submit"
				commitProps={{ type: 'submit', ...held }}
				cancel="Cancel"
				cancelProps={{ as: Link, to: list, preventScrollReset: true }}
				onDismiss={() => navigate(list, { preventScrollReset: true })}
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

/** Disable's question about one row, in the top layer while the address asks it. */
function DisableConfirm({
	form,
	under,
	refusal
}: {
	readonly form: NonNullable<Data['disabling']>;
	readonly under: string;
	readonly refusal: string | undefined;
}) {
	const navigate = useNavigate();
	const held = useHeld(FORM_DISABLE);
	const list = listAt(under);
	return (
		<Form
			method="post"
			action={listAt(under, `${asksDisable(form.id)}&index`)}
			replace
			preventScrollReset
		>
			<input {...whichForm(FORM_DISABLE.id)} />
			<input type="hidden" name={FORM_ID} value={form.id} />
			<Modal
				title="Disable form"
				danger="Proceed"
				dangerProps={{ type: 'submit', ...held }}
				cancel="Cancel"
				cancelProps={{ as: Link, to: list, preventScrollReset: true }}
				onDismiss={() => navigate(list, { preventScrollReset: true })}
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
