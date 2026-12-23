import { invitation } from '@better-giving/emails';
import { renderEmail } from '@better-giving/emails/render';
import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { useTableFrame } from '@better-giving/operator/components/data/DataTable';
import { Field, FieldMessage } from '@better-giving/operator/components/forms/Field';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { getFormProps } from '@conform-to/react';
import {
	type FormEvent,
	type MouseEvent,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState
} from 'react';
import {
	data,
	Form,
	Link,
	type ShouldRevalidateFunctionArgs,
	useNavigate,
	useNavigation
} from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { savedSection } from '$lib/admin/saved-section';
import { APP_NAME, screenTitle } from '$lib/admin/screen-title';
import {
	type AdminActionData,
	boxProps,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { defineForm, type RejectionStatus, WHICH_FORM } from '$lib/forms/definition';
import { inviteMember, listMembers, removeMember, STAFF_USER_ID } from '$lib/server/auth';
import { hasPasswordCredential } from '$lib/server/auth/google';
import { readSetupState } from '$lib/server/config/setup-state';
import { invalid, parseForm, submittedForm, unread } from '$lib/server/conform';
import { createEmailProvider } from '$lib/server/email/factory';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { usePressOnce } from '$lib/supporter/area/use-press-once';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.members';

// who can sign in to this deployment besides the deployer, and the two presses that change it. the
// reads and the writes are $lib/server/auth/invitations.ts and members.ts; this file turns a
// request into one of them and a refusal into a sentence.
//
// **who may invite and remove is the deployer's session and no other.** it is one predicate —
// `context.get(staff).id === STAFF_USER_ID` — read by the loader so a member is offered neither
// control, and by the action so a hand-written POST is refused. the deployer's own row is not on
// the list.

const SCREEN_TITLE = 'Manage members';

/** every operational email goes to every member, through `mailOperator` ($lib/server/email/alert.ts). */
const MEMBERS_EMAIL_NOTE =
	'Every member who has joined gets emails about gifts, refunds and anything that goes wrong.';

const SCREEN = '/admin/members';

const INVITE_ID = 'members-invite-user';

const removeId = (memberId: string) => `remove-${memberId}`;

/**
 * where focus goes when the row at `at` in `ids` has taken its Remove with it: the row's own Remove
 * while it stands, else the nearest standing row's, the one below first where two are as near, else
 * Invite user.
 */
function nearestStanding(ids: readonly string[], at: number): HTMLElement | null {
	const nearness = (i: number) => (i > at ? 2 * (i - at) - 1 : 2 * (at - i));
	const standing = ids
		.map((id, i) => ({ id, rank: nearness(i) }))
		.sort((a, b) => a.rank - b.rank)
		.map(({ id }) => document.getElementById(removeId(id)))
		.find((el) => el !== null);
	return standing ?? document.getElementById(INVITE_ID);
}

const PASSWORD_SCREEN = `${SCREEN}/password`;

const MISSING = 'required';

const MAX_EMAIL_LENGTH = 254;

const INVITE_FORM_ID = 'members-invite';
const REMOVE_FORM_ID = 'members-remove';
const SCREEN_FORMS = [INVITE_FORM_ID, REMOVE_FORM_ID] as const;

const INVITE_FORM = defineForm({
	id: INVITE_FORM_ID,
	schema: z.object({
		email: z
			.string({ error: MISSING })
			.trim()
			.toLowerCase()
			.min(1, { error: MISSING })
			.max(MAX_EMAIL_LENGTH, { error: `must be at most ${MAX_EMAIL_LENGTH} characters` })
	})
});

const REMOVE_FORM = defineForm({
	id: REMOVE_FORM_ID,
	schema: z.object({
		member_id: z
			.string({ error: MISSING })
			.min(1, { error: MISSING })
			.max(64, { error: 'must be at most 64 characters' })
	})
});

const INVITE_REFUSALS = {
	member: 'This address can already sign in here.',
	invalid_email: 'This isn’t a valid email address.'
} as const;

/** `member` is a 409 so the list is read again: its row may still say pending. */
const INVITE_REFUSAL_STATUS = {
	member: 409,
	invalid_email: 400
} as const satisfies Record<keyof typeof INVITE_REFUSALS, RejectionStatus>;

const SEND_FAILED =
	'The invitation could not be sent. In Settings, go to Mail and press Send test email, then ' +
	'send the invitation again.';

const NOT_THE_DEPLOYER =
	'Only the deployer’s session may invite or remove members on this deployment. Sign in with ' +
	'ADMIN_PASSWORD at /login.';

const STAFF_KEPT =
	'The deployer is the deployment rather than a member and cannot be removed. The sign-in ' +
	'password is ADMIN_PASSWORD in .env.';

/** which write a landing reports, carried in the saved flash. */
const LANDINGS = ['invited', 'removed'] as const;
type Landing = (typeof LANDINGS)[number];

const LANDED_WORDS: Record<Landing, string> = {
	invited: 'Member invited',
	removed: 'Member removed'
};

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	const db = context.get(database);
	const viewer = context.get(staff).id;
	const mayManage = viewer === STAFF_USER_ID;
	const [members, flash, ownPassword] = await Promise.all([
		listMembers(db, new Date()),
		takeFlash(request, SAVED_FLASH),
		mayManage ? false : hasPasswordCredential(db, viewer)
	]);
	const init = flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } };

	// never offered to a member, whatever the address says: the action would refuse the press.
	const asked = mayManage ? url.searchParams.get('confirm') : null;

	return data(
		{
			mayManage,
			ownPassword,
			members,
			landed: savedSection(flash?.marker ?? null, LANDINGS),
			removing: members.find((row) => row.id === asked) ?? null
		},
		init
	);
}

/**
 * both writes this screen performs.
 *
 * **the request body is read exactly once**, here. the two arms are declared inside the action
 * because a module-scope helper reaching `$lib/server/**` would ship to the browser, which
 * ../routes.spec.ts holds.
 */
export async function action(args: Route.ActionArgs) {
	const body = await args.request.formData();
	const submitted = submittedForm(body, SCREEN_FORMS);
	const viewer = args.context.get(staff).id;

	if (viewer !== STAFF_USER_ID) {
		// two calls rather than one over a chosen form: `unread` is generic in the schema.
		return submitted === INVITE_FORM_ID
			? invalid(403, unread(INVITE_FORM, NOT_THE_DEPLOYER))
			: invalid(403, unread(REMOVE_FORM, NOT_THE_DEPLOYER));
	}

	switch (submitted) {
		case INVITE_FORM_ID:
			return invite(args, body);
		case REMOVE_FORM_ID:
			return remove(args, body);
	}

	// the row is written before the message goes, and stays written when it does not: inviting the
	// same address again replaces the first link, so pressing again is the whole repair.
	async function invite({ context, request, url }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, INVITE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const db = context.get(database);
		const { env } = context.get(platform);
		const email = submission.value.email;

		const minted = await inviteMember(db, { email, now: new Date(), invitedBy: viewer });
		if (!minted.ok) {
			return invalid(
				INVITE_REFUSAL_STATUS[minted.reason],
				submission.reject({ fieldErrors: { email: [INVITE_REFUSALS[minted.reason]] } })
			);
		}

		// a read that did not land costs the name in the mail and not the invitation.
		const state = await readSetupState(db, env);
		const sent = await createEmailProvider(env).send({
			to: email,
			...(await renderEmail(
				invitation.template({
					orgName: state?.profile?.legalName ?? APP_NAME,
					link: `${url.origin}/join?token=${minted.token}`,
					expiresAt: minted.expiresAt
				})
			))
		});

		if (!sent.ok) {
			console.error('an invitation could not be sent:', sent.reason, sent.detail);
			return invalid(500, submission.reject({ fieldErrors: { email: [SEND_FAILED] } }));
		}

		return redirectWithFlash(request, SAVED_FLASH, SCREEN, 'invited' satisfies Landing);
	}

	async function remove({ context, request }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, REMOVE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const removal = await removeMember(context.get(database), {
			id: submission.value.member_id,
			now: new Date()
		});
		// a row already gone lands with the rest: it is what the press asked for.
		if (!removal.ok && removal.reason === 'staff') {
			return invalid(400, submission.reject({ formErrors: [STAFF_KEPT] }));
		}

		return redirectWithFlash(request, SAVED_FLASH, SCREEN, 'removed' satisfies Landing);
	}
}

const LIST_MOVED = new Set([409, 500]);

/**
 * re-reads the list after statuses where the stored list may have moved: a conflict, or a failed
 * mail leaving a pending row.
 */
export function shouldRevalidate({
	actionStatus,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	return actionStatus !== undefined && LIST_MOVED.has(actionStatus)
		? true
		: defaultShouldRevalidate;
}

type MembersData = Route.ComponentProps['loaderData'];
type MemberRow = MembersData['members'][number];

/** what the list is named: its count, and the screen's own name when it is empty. */
const listName = (count: number) =>
	count > 0 ? `${count} ${count === 1 ? 'member' : 'members'}.` : SCREEN_TITLE;

export default function Members({ loaderData, actionData }: Route.ComponentProps) {
	const { mayManage, ownPassword, members, landed, removing } = loaderData;
	const [adding, setAdding] = useState(false);
	const [told, setTold] = useState<MembersData | null>(null);
	const closeInvite = useCallback(() => setAdding(false), []);
	const { frame, wide } = useTableFrame();

	function openInvite() {
		setTold(loaderData);
		setAdding(true);
	}

	// emptied while the invite dialog is up, so a second landing of the same words is announced.
	// opening the dialog marks this read as told, so Cancel does not bring the words back.
	const said =
		landed !== null && !adding && told !== loaderData && !actionData ? LANDED_WORDS[landed] : '';

	const removeRefusal = resultFor(REMOVE_FORM, actionData)?.error?.['']?.[0];

	return (
		<div className="adm-column adm-column--wide adm-stack adm-members__screen">
			<ScreenHeading
				title={SCREEN_TITLE}
				primary={
					mayManage ? (
						<div className="adm-headpress">
							<Button
								variant="primary"
								mark="plus"
								id={INVITE_ID}
								aria-haspopup="dialog"
								onClick={openInvite}
							>
								Invite user
							</Button>
						</div>
					) : undefined
				}
				secondary={
					ownPassword
						? [{ label: 'Change your password', href: PASSWORD_SCREEN, internal: true }]
						: []
				}
			/>
			{/* there before it speaks: a region that arrives holding its words is not announced. */}
			<p role="status" className="adm-vh">
				{said}
			</p>
			{said === '' ? null : (
				<div aria-hidden="true">
					<Banner tone="done">{said}</Banner>
				</div>
			)}
			<Stack tight>
				<p className="adm-hint">{MEMBERS_EMAIL_NOTE}</p>
				<section
					ref={frame}
					className="adm-tableframe ds-table-scroll"
					aria-label={listName(members.length)}
					tabIndex={wide ? 0 : undefined}
				>
					<table className="ds-table adm-members" aria-label={listName(members.length)}>
						<thead>
							<tr>
								{mayManage ? (
									<th scope="col" className="adm-members__remove">
										<span className="adm-vh">Remove</span>
									</th>
								) : null}
								<th scope="col">Email</th>
								<th scope="col">Name</th>
							</tr>
						</thead>

						<tbody>
							{members.map((row) => (
								<MemberRowView key={row.id} row={row} mayManage={mayManage} />
							))}
							{members.length === 0 ? (
								<tr>
									<td colSpan={mayManage ? 3 : 2}>
										<p className="adm-table__note">
											<Mark name="info" />
											No members yet
										</p>
									</td>
								</tr>
							) : null}
						</tbody>
					</table>
				</section>
			</Stack>
			{adding ? <InviteCard actionData={actionData} onClose={closeInvite} /> : null}
			{removing ? (
				<RemoveCard
					row={removing}
					members={members}
					refusal={removeRefusal}
					actionData={actionData}
				/>
			) : null}
		</div>
	);
}

/** a dialog's post, sent once however often its submit is pressed. */
function useSending(form: { readonly id: string }, actionData: AdminActionData) {
	const navigation = useNavigation();
	const [atPress, setAtPress] = useState<{ readonly answer: AdminActionData } | null>(null);
	const posting = navigation.formData?.get(WHICH_FORM) === form.id;
	const answered =
		atPress !== null && actionData !== atPress.answer && resultFor(form, actionData) !== undefined;
	const sending = posting && !answered;
	const press = usePressOnce(sending, actionData);
	return {
		sending,
		postingOnce<P extends { readonly onSubmit?: (event: FormEvent<HTMLFormElement>) => void }>(
			props: P
		): P {
			return {
				...props,
				onSubmit: (event: FormEvent<HTMLFormElement>) => {
					if (!press.claim()) {
						event.preventDefault();
						return;
					}
					setAtPress({ answer: actionData });
					props.onSubmit?.(event);
					if (event.defaultPrevented) press.release();
				}
			};
		}
	};
}

function MemberRowView({
	row,
	mayManage
}: {
	readonly row: MemberRow;
	readonly mayManage: boolean;
}) {
	const at = row.email.lastIndexOf('@');

	return (
		<tr>
			{mayManage ? (
				<td className="adm-members__remove">
					<Button
						as={Link}
						variant="quiet"
						size="sm"
						mark="minus"
						to={`${SCREEN}?confirm=${encodeURIComponent(row.id)}`}
						id={removeId(row.id)}
						preventScrollReset
						aria-label={`Remove ${row.email}`}
					/>
				</td>
			) : null}

			<th scope="row">
				<span className="adm-members__email">
					<span>
						{row.email.slice(0, at)}
						<wbr />
						{row.email.slice(at)}
					</span>
					{row.invited ? (
						<>
							{' '}
							<StatusWord tone="attention">Pending</StatusWord>
						</>
					) : null}
				</span>
			</th>

			<td>{row.name || '-'}</td>
		</tr>
	);
}

function InviteCard({
	actionData,
	onClose
}: {
	readonly actionData: AdminActionData;
	readonly onClose: () => void;
}) {
	const [stale] = useState(() => actionData);
	const answer = actionData === stale ? undefined : actionData;
	const [form, fields] = useAdminForm(INVITE_FORM, answer);
	const { sending, postingOnce } = useSending(INVITE_FORM, actionData);
	const refusal = resultFor(INVITE_FORM, answer)?.error?.['']?.[0];
	const emailId = fields.email.id;

	const wasSending = useRef(false);
	useEffect(() => {
		if (wasSending.current && !sending && resultFor(INVITE_FORM, actionData) === undefined) {
			onClose();
		}
		wasSending.current = sending;
	}, [sending, actionData, onClose]);

	useEffect(() => {
		if (resultFor(INVITE_FORM, answer)?.error?.email) document.getElementById(emailId)?.focus();
	}, [answer, emailId]);

	return (
		<Form method="post" preventScrollReset {...postingOnce(getFormProps(form))}>
			<input {...whichForm(INVITE_FORM.id)} />
			<Modal
				title="Invite user"
				size="sm"
				actions="primary-last"
				busy={sending}
				commit="Add member"
				commitProps={{
					type: 'submit',
					'aria-disabled': sending || undefined,
					'aria-busy': sending || undefined,
					onClick: (event: MouseEvent<HTMLButtonElement>) => {
						if (sending) event.preventDefault();
					}
				}}
				cancel="Cancel"
				cancelProps={{
					type: 'button',
					'aria-disabled': sending || undefined,
					onClick: () => {
						if (!sending) onClose();
					}
				}}
				onDismiss={onClose}
				initialFocus={{
					get current() {
						return document.getElementById(emailId);
					}
				}}
				fallbackFocus={{
					get current() {
						return document.getElementById(INVITE_ID);
					}
				}}
			>
				<Field {...boxProps(fields.email)} label="Email" type="email" autoComplete="off" required />
				{refusal === undefined ? null : <FieldMessage>{refusal}</FieldMessage>}
			</Modal>
		</Form>
	);
}

function RemoveCard({
	row,
	members,
	refusal,
	actionData
}: {
	readonly row: NonNullable<MembersData['removing']>;
	readonly members: MembersData['members'];
	readonly refusal: string | undefined;
	readonly actionData: AdminActionData;
}) {
	const navigate = useNavigate();
	const { sending, postingOnce } = useSending(REMOVE_FORM, actionData);
	const card = row.invited ? invitedCard(row.email) : acceptedCard(row.name ?? row.email);

	const ids = members.map((member) => member.id);
	const at = ids.indexOf(row.id);
	const fallbackFocus = {
		get current() {
			return nearestStanding(ids, at);
		}
	};

	const closeId = useId();
	useEffect(() => {
		if (refusal === undefined) return;
		const held = document.activeElement;
		if (held === null || held === document.body || !held.isConnected) {
			document.getElementById(closeId)?.focus();
		}
	}, [refusal, closeId]);

	return (
		<Form method="post" preventScrollReset {...postingOnce({})}>
			<input {...whichForm(REMOVE_FORM.id)} />
			<input type="hidden" name="member_id" value={row.id} />
			<Modal
				title={card.title}
				busy={sending}
				{...(refusal === undefined
					? {
							danger: card.confirm,
							dangerProps: {
								type: 'submit',
								'aria-disabled': sending || undefined,
								'aria-busy': sending || undefined
							},
							cancel: 'Cancel',
							cancelProps: {
								as: Link,
								to: SCREEN,
								preventScrollReset: true,
								// held with the rest of the dialog: leaving would not stop the removal.
								'aria-disabled': sending || undefined,
								onClick: (event: MouseEvent<HTMLAnchorElement>) => {
									if (sending) event.preventDefault();
								}
							}
						}
					: {
							exit: 'Close',
							exitProps: { as: Link, to: SCREEN, preventScrollReset: true, id: closeId }
						})}
				onDismiss={() => navigate(SCREEN, { preventScrollReset: true })}
				fallbackFocus={fallbackFocus}
			>
				{card.lines.map((line) => (
					<p className="adm-prose" key={line}>
						{line}
					</p>
				))}
				{refusal === undefined ? null : <FieldMessage>{refusal}</FieldMessage>}
			</Modal>
		</Form>
	);
}

function acceptedCard(who: string) {
	return {
		title: `Remove ${who}?`,
		lines: [
			'Signed out on every device, straight away.',
			'Nothing they did is undone. Every gift, form and change stays exactly as it is.'
		],
		confirm: `Yes, remove ${who}`
	};
}

function invitedCard(email: string) {
	return {
		title: `Remove the invitation to ${email}?`,
		lines: ['The link in their invitation stops working.'],
		confirm: 'Yes, remove this invitation'
	};
}
