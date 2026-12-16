import { invitation } from '@better-giving/emails';
import { renderEmail } from '@better-giving/emails/render';
import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { Field, FieldMessage } from '@better-giving/operator/components/forms/Field';
import { Column, Section, Stack } from '@better-giving/operator/components/shell/Layout';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useSaveState } from '@better-giving/operator/save-state.react';
import { getFormProps } from '@conform-to/react';
import {
	type FormEvent,
	type MouseEvent,
	type ReactNode,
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
	redirect,
	type ShouldRevalidateFunctionArgs,
	useFetcher,
	useNavigate,
	useNavigation
} from 'react-router';
import { z } from 'zod';
import { buttonState } from '$lib/admin/save-button-state';
import { ScreenHeading } from '$lib/admin/crumbs';
import { APP_NAME, screenTitle } from '$lib/admin/screen-title';
import {
	type AdminActionData,
	boxProps,
	resultFor,
	useAdminForm,
	whichForm
} from '$lib/admin/use-admin-form';
import { defineForm, type RejectionStatus, WHICH_FORM } from '$lib/forms/definition';
import {
	type Actor,
	inviteMember,
	listMembers,
	DEFAULT_ROLE,
	grants,
	grantsAny,
	hasPermission,
	type MemberRow,
	type Role,
	removeMember,
	type RoleRefusal,
	STAFF_USER_ID,
	setRole,
	UNRESTRICTED
} from '$lib/server/auth';
import { readSetupState } from '$lib/server/config/setup-state';
import { invalid, parseForm, submittedForm, unread } from '$lib/server/conform';
import { createEmailProvider } from '$lib/server/email/factory';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { sponsorApiKey } from '$lib/server/payments/factory';
import { usePressOnce } from '$lib/supporter/area/use-press-once';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.members';

// who can sign in to this deployment besides the deployer, and the presses that change it.
//
// the reads and the writes are `$lib/server/auth/invitations.ts` and `.../members.ts`; the only
// job here is turning a request into one of them and a refusal into a sentence. **nothing about
// how a colleague becomes a member is decided in this file** — one live token per address, what a
// dead link is told, why an address that already signs in is refused — and the mail's own wording is
// `packages/emails/src/templates/invitation.tsx`'s. what this route owns is the address in the
// link, because the host a deployment answers on is a fact about the request rather than about
// the invitation.
//
// **a hosted site and a self-hosted one decide who may act differently**, told apart by
// `sponsorApiKey`, the test payments turns the sponsor rail on by. on a hosted site every member
// may invite and remove, and each member's role decides the rest: only a member whose role grants
// `roles` changes a role, invites to a role that grants anything, or removes a row whose role
// grants anything, and the last joined admin stays one. those rules are
// `$lib/server/auth/roles.ts`'s, asked inside each write; the loader reads the same rows only to
// say which controls to draw, and asks a permission, never a role's name.
//
// **on a self-hosted site, who may invite and remove is the deployer's session and no other, and
// that is a decision rather than a law.** it is one predicate — `context.get(staff).id ===
// STAFF_USER_ID` — read twice, once by the loader so a member is offered neither control and once
// by the action so a hand-written POST is refused. that session acts as `UNRESTRICTED` for invite
// and remove: no one's role is consulted there, and an invitation is to a member whatever the body
// asks. the role switch is drawn on a hosted site only, and a self-hosted POST naming it is checked
// against the deployer's own role, which grants nothing. the deployer's row is not on the list at
// all and `removeMember` refuses it by id besides.
//
// this screen reports at the control the operator pressed, never in a band at the head: Send
// invitation is a `SaveButton` and draws its own confirmation, and a refused invitation is the
// sentence under the box. the confirmation survives its own redirect as a flash carrying the
// address ($lib/server/flash.ts), which the loader matches against the rows it has already read —
// the same shape ./_app.admin.forms._index.tsx uses for the form a create just made.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Members';

/** the address this screen answers on, and the one a write redirects back to. */
const SCREEN = '/admin/members';

/** the table's scrolling frame, which takes focus when a removal leaves no row to land on. */
const MEMBERS_FRAME_ID = 'members-frame';

/**
 * the element id a row's Remove is drawn with, which is where focus lands when a neighbouring row
 * is removed, and when the card asking about this same row is cancelled or dismissed with no
 * opener to go back to.
 */
const removeId = (memberId: string) => `remove-${memberId}`;

/** the element id a row's role switch is drawn with, where focus lands when a pressed row leaves. */
const roleSwitchId = (memberId: string) => `role-${memberId}`;

/**
 * where focus goes when the row at `at` in `ids` has taken the control that held it, or may yet: the
 * row's own control while it stands, else the nearest row that still draws one that can take focus,
 * walking out a step at a time with the row after ahead of the row before, else the table's frame.
 * each control is looked up by `controlId` on the page as it stands at the call; an invited
 * row's switch is `disabled`, so it is passed over.
 */
function nearestStanding(
	ids: readonly string[],
	at: number,
	controlId: (memberId: string) => string
): HTMLElement | null {
	const nearness = (i: number) => (i > at ? 2 * (i - at) - 1 : 2 * (at - i));
	const standing = ids
		.map((id, i) => ({ id, rank: nearness(i) }))
		.sort((a, b) => a.rank - b.rank)
		.map(({ id }) => document.getElementById(controlId(id)))
		.find((el) => el !== null && !el.matches(':disabled'));
	return standing ?? document.getElementById(MEMBERS_FRAME_ID);
}

/**
 * where a member changes their own password.
 *
 * under this screen's address so `currentDestination` keeps the Members cell marked
 * ($lib/admin/destinations.ts), and out of its layout nesting: `members_` in the file name is what
 * writes it out, because this file draws no `Outlet`.
 */
const PASSWORD_SCREEN = `${SCREEN}/password`;

/** what an empty box and a box the request did not carry are both told. */
const MISSING = 'required';

/** the longest address there is (RFC 5321), so a body cannot buy an unbounded lookup. */
const MAX_EMAIL_LENGTH = 254;

/**
 * the three forms this screen carries, as the literals a body names itself with.
 *
 * one `action` and three submissions, told apart by the box `whichForm` writes into each `<form>` —
 * the mechanism is the seam's and `$lib/server/conform.ts`'s header is where it is argued.
 */
const INVITE_FORM_ID = 'members-invite';
const REMOVE_FORM_ID = 'members-remove';
const ROLE_FORM_ID = 'members-role';
const SCREEN_FORMS = [INVITE_FORM_ID, REMOVE_FORM_ID, ROLE_FORM_ID] as const;

/**
 * the role the screen's one switch stands for, ticked, in the invite card and on each row; unticked
 * is `member`. a second role gets a control of its own rather than another meaning for this one.
 */
const SWITCHED_ROLE = 'admin' satisfies Role;

/**
 * the invite, which states one box.
 *
 * the address is lower-cased and trimmed here as well as by `inviteMember`, and the second reading
 * is not a copy of the first: what this one produces is the value the mail is addressed to and the
 * marker the confirmation is matched by, and both have to be the spelling the row was written
 * under.
 *
 * whether the value is an address at all is `inviteMember`'s answer and not a rule here, so that
 * one module decides what this deployment can create an account for; what it answers with lands
 * under this box.
 *
 * `admin` is the hosted card's switch, a checkbox and absent when off. a self-hosted site invites a
 * member whatever the body says.
 */
const INVITE_FORM = defineForm({
	id: INVITE_FORM_ID,
	schema: z.object({
		email: z
			.string({ error: MISSING })
			.trim()
			.toLowerCase()
			.min(1, { error: MISSING })
			.max(MAX_EMAIL_LENGTH, { error: `must be at most ${MAX_EMAIL_LENGTH} characters` }),
		admin: z.boolean().default(false)
	})
});

/**
 * the removal, which states the row it acts on.
 *
 * the id is a box rather than a path segment because this screen is the list and the confirmation
 * alike — the question is `?confirm=<id>` on this same address, so a form posting to a path of its
 * own would be a second address for a screen that has one.
 *
 * it is not a capability: `removeMember` refuses the deployer's id by name and every other id is a
 * row this list would have shown.
 */
const MEMBER_ID = z
	.string({ error: MISSING })
	.min(1, { error: MISSING })
	.max(64, { error: 'must be at most 64 characters' });

const REMOVE_FORM = defineForm({
	id: REMOVE_FORM_ID,
	schema: z.object({ member_id: MEMBER_ID })
});

/**
 * one row's role, on a hosted site: the row's own fetcher posts it on each press of its switch,
 * `admin` being the position asked for (a checkbox, absent when off). the id is a joined member's:
 * an invitation's id is refused by `setRole`.
 */
const ROLE_FORM = defineForm({
	id: ROLE_FORM_ID,
	schema: z.object({ member_id: MEMBER_ID, admin: z.boolean().default(false) })
});

/**
 * what an invitation that could not be minted says, under the box the address was typed in.
 *
 * `member` is the one an operator reaches by trying to help: a colleague who cannot get in at an
 * address that already signs in here has nothing to be invited to, and what they need is a reset
 * link, which they ask for themselves from the sign-in page (src/routes/forgot.tsx). there is
 * nothing to press on this screen for it.
 */
const INVITE_REFUSALS = {
	member: 'This address can already sign in here.',
	invalid_email: 'This is not an email address an invitation could be sent to.'
} as const;

/** the hosted screen's wording of the same two. */
const HOSTED_INVITE_REFUSALS = {
	...INVITE_REFUSALS,
	invalid_email: 'This isn’t a valid email address.'
} as const;

/**
 * the status each answers with. `member` is a 409 so the list is read again: the address may have
 * accepted its invitation since the page was drawn, and its row still says invited.
 */
const INVITE_REFUSAL_STATUS = {
	member: 409,
	invalid_email: 400
} as const satisfies Record<keyof typeof INVITE_REFUSALS, RejectionStatus>;

/** what the only admin is told when they press their switch to stop being one. */
const ONLY_ADMIN =
	"You're the only admin. Promote someone who has joined to admin before you turn this off.";

/**
 * the same rule said about Remove, where nothing is being switched off: in the row's alert when the
 * last admin presses Remove, and on the removal card when a refused removal's 409 comes back to it.
 */
const ONLY_ADMIN_REMOVE =
	"You're the only admin. Promote someone who has joined to admin before you remove yourself.";

/** the sentence each of the last admin's two controls answers with, while the row speaks. */
const LAST_ADMIN_SAID = { role: ONLY_ADMIN, remove: ONLY_ADMIN_REMOVE } as const;

/**
 * what a write the role rules refused says, on a hosted site (`$lib/server/auth/roles.ts`). a
 * viewer without `roles` is drawn words rather than controls, so `not-admin` is a hand-written
 * body, or an admin demoted before they pressed; `last-admin` is a screen drawn before the row
 * became the last one.
 */
const ROLE_REFUSALS: Record<RoleRefusal, string> = {
	'not-admin': 'Not saved. Only admins can do that.',
	'last-admin': ONLY_ADMIN,
	'lost-admin': 'Not saved. You are no longer an admin.'
};

/** the status each refusal answers with: a rule about the actor, or about the site's state. */
const ROLE_REFUSAL_STATUS = {
	'not-admin': 403,
	'lost-admin': 403,
	'last-admin': 409
} as const satisfies Record<RoleRefusal, RejectionStatus>;

/** a removal refused for the last admin says it about the removal, not about the switch. */
function removalRefusal(reason: RoleRefusal) {
	return reason === 'last-admin' ? ONLY_ADMIN_REMOVE : ROLE_REFUSALS[reason];
}

/**
 * what a mail that did not go says, in the same place.
 *
 * the invitation row is written before the send and stays written when the send fails, which is
 * the right way round: the operator can press again on the same address — the second invitation
 * supersedes the first — or take the pending row off the list. the sentence points at Settings →
 * Mail because that is where the send test is.
 */
const SEND_FAILED =
	'The invitation could not be sent. In Settings, go to Mail and press Send test email, then ' +
	'send the invitation again.';

/**
 * what a POST from a member's session is answered with, on a self-hosted site.
 *
 * this screen draws neither control for a member there, so a body that arrives is one this app's
 * markup could not have sent and no box on the screen is what went wrong. it comes back as a
 * form-level refusal all the same, because every rejection in /admin does — a hand-built failure
 * response from a module that holds a form is what `packages/app/form-rules.spec.ts` refuses, and
 * the reason it refuses one is that the status and the form's own state have to agree. the sentence
 * names the rule, since no box on the screen can.
 */
const NOT_THE_DEPLOYER =
	'Only the deployer’s session may invite or remove members on this deployment. Sign in with ' +
	'`ADMIN_PASSWORD` at /login.';

/** what a body aimed at the deployer's own row is answered with, for the same reason. */
const STAFF_KEPT =
	'The deployer is the deployment rather than a member and cannot be removed. The sign-in ' +
	'password is `ADMIN_PASSWORD` in `.env`.';

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
	const db = context.get(database);
	const viewer = context.get(staff).id;
	// hosted by the rule payments turns the sponsor rail on by, as the dashboard reads it.
	const hosted = sponsorApiKey(context.get(platform).env) !== null;

	const members = await listMembers(db, new Date());

	// the invitation that just went, taken: read and cleared on this one response, so a reload
	// reports nothing ($lib/server/flash.ts owns that).
	//
	// taken after the read above and matched against it, which is what makes a marker no row
	// answers to report nothing — the same lookup ./_app.admin.forms._index.tsx does with the id of
	// a form a create just made.
	const landed = await takeFlash(request, SAVED_FLASH);
	const sentTo = members.find((row) => row.email === landed?.marker)?.email ?? null;

	// whether the operator has asked to remove somebody and is being asked again.
	//
	// the state lives in the URL because that is where a confirmation an operator can share, reload
	// and back out of lives, and because nothing on this screen has to hold it between two
	// requests — the same shape ./_app.admin.forms.$id.tsx's archive takes.
	//
	// a self-hosted member is handed no removal card at all. a hosted viewer is handed any listed
	// row, marked with whether the rules would let them remove it: the screen draws no card for a
	// row they may not remove, except the one still holding the refusal its press was answered with.
	const asked = url.searchParams.get('confirm');

	// the header that burns the marker rides on the response that publishes it, so a reload
	// reports nothing. a `Set-Cookie` from a loader is sent without this route exporting
	// `headers` — react router preserves that one header on its own.
	const init = landed === null ? {} : { headers: { 'Set-Cookie': landed.clear } };

	if (!hosted) {
		// one predicate, read here and again at the action. the screen not drawing a control is not
		// what withholds the press — the action is — and this is the half that keeps a member from
		// being offered something they would then be refused.
		const mayManage = viewer === STAFF_USER_ID;
		return data(
			{
				hosted: false as const,
				mayManage,
				members,
				sentTo,
				removing: mayManage ? (members.find((row) => row.id === asked) ?? null) : null
			},
			init
		);
	}

	// the drawing half of the rules `$lib/server/auth/roles.ts` states, read off the same rows: only
	// a joined member counts toward the last admin, and the deployer, whose role grants nothing, is
	// never one.
	const canChangeRoles = await hasPermission(db, viewer, 'roles');
	// `elevated`: the row's role grants some permission, so a viewer without `roles` may not remove
	// it. the screen decides by this and never by a role's name.
	const rows = members.map((row) => ({ ...row, elevated: grantsAny(row.role) }));
	const admins = rows.filter((row) => !row.invited && grants(row.role, 'roles'));
	const lastAdminId = admins.length === 1 ? (admins[0]?.id ?? null) : null;
	const removable = (row: MemberRow & { readonly elevated: boolean }) =>
		row.id !== lastAdminId && (canChangeRoles || !row.elevated);
	const askedRow = rows.find((row) => row.id === asked);

	return data(
		{
			hosted: true as const,
			members: rows,
			canChangeRoles,
			lastAdminId,
			// the deployer's session has no member password to change: theirs is `ADMIN_PASSWORD`,
			// and ./_app.admin.members_.password.tsx refuses that session.
			ownPassword: viewer !== STAFF_USER_ID,
			sentTo,
			removing: askedRow === undefined ? null : { ...askedRow, removable: removable(askedRow) }
		},
		init
	);
}

/**
 * every write this screen performs.
 *
 * **the request body is read exactly once, here, by the action that owns it** — `parseForm` reads
 * what it returns and nothing above this route may.
 *
 * a hosted site lets every member act and leaves who may do what to the role rules, which the
 * writes ask inside their own statements; a self-hosted site keeps the deployer's session as the
 * one gate, and that session acts as `UNRESTRICTED` for invite and remove, since nobody's role is
 * consulted there.
 */
export async function action(args: Route.ActionArgs) {
	const body = await args.request.formData();

	// which of this screen's forms the body came from, read before anything else: what a refusal is
	// answered under is the form it was submitted from, the gate below included.
	const submitted = submittedForm(body, SCREEN_FORMS);

	const viewer = args.context.get(staff).id;
	const hosted = sponsorApiKey(args.context.get(platform).env) !== null;

	// the one gate over a self-hosted site's arms. see this module's header for why it is the
	// deployer's session rather than a role. `unread` because nothing has been parsed against the
	// schema yet and there is nothing in the body that is wrong — the refusal is about who pressed.
	if (!hosted && viewer !== STAFF_USER_ID) {
		// one call per form rather than one over a chosen form: `unread` is generic in the schema,
		// and a form picked by a ternary reaches it as a union no call can be resolved against.
		switch (submitted) {
			case INVITE_FORM_ID:
				return invalid(403, unread(INVITE_FORM, NOT_THE_DEPLOYER));
			case REMOVE_FORM_ID:
				return invalid(403, unread(REMOVE_FORM, NOT_THE_DEPLOYER));
			case ROLE_FORM_ID:
				return invalid(403, unread(ROLE_FORM, NOT_THE_DEPLOYER));
		}
	}

	const actor: Actor = hosted ? viewer : UNRESTRICTED;

	switch (submitted) {
		case INVITE_FORM_ID:
			return invite(args, body);
		case REMOVE_FORM_ID:
			return remove(args, body);
		case ROLE_FORM_ID:
			return assignRole(args, body);
	}

	// the arms are declared inside the action rather than beside it, and it is not a style choice:
	// react router strips a route's `action` from the bundle it ships and strips nothing else, so a
	// module-scope helper reaching `$lib/server/**` puts the database driver and this deployment's
	// secrets into the browser — with the export that used it dropped and the helper still there.
	// ../routes.spec.ts is what holds that, over the module graph rather than over a rule.

	/**
	 * mint an invitation and mail the link.
	 *
	 * **the row is written before the message goes, and stays written when it does not.** the other
	 * order is a colleague holding a link this deployment has no record of. what a failed send
	 * leaves is a pending row the operator can remove or invite over — inviting the same address
	 * again revokes the first token in the same `batch()` that writes the second
	 * (`$lib/server/auth/invitations.ts`), so pressing again is the whole of the repair.
	 *
	 * the link is composed here and nowhere else. the invitations module returns the token and
	 * never an address — it reads no url, no origin and no header — and the template is handed the
	 * finished string, so the host this deployment answers on is known in exactly one place.
	 */
	async function invite({ context, request, url }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, INVITE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const db = context.get(database);
		const { env } = context.get(platform);
		const email = submission.value.email;

		const minted = await inviteMember(db, {
			email,
			now: new Date(),
			actor,
			role: hosted && submission.value.admin ? SWITCHED_ROLE : DEFAULT_ROLE,
			sponsored: hosted
		});
		if (!minted.ok) {
			const refusedRole = minted.reason === 'not-admin' || minted.reason === 'lost-admin';
			return invalid(
				refusedRole ? ROLE_REFUSAL_STATUS[minted.reason] : INVITE_REFUSAL_STATUS[minted.reason],
				submission.reject({
					fieldErrors: {
						email: [
							refusedRole
								? ROLE_REFUSALS[minted.reason]
								: (hosted ? HOSTED_INVITE_REFUSALS : INVITE_REFUSALS)[minted.reason]
						]
					}
				})
			);
		}

		// the registered name, for a subject line a recipient recognises. a read that did not land
		// costs the name and not the invitation: this route falls back to what every screen falls
		// back to, and a colleague still gets their link.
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
			// the detail names the value to fix and is written for an operator holding a log line;
			// what the screen gets is the pointer at Settings' test send, because this box is not where
			// an SMTP credential is repaired.
			console.error('an invitation could not be sent:', sent.reason, sent.detail);
			return invalid(500, submission.reject({ fieldErrors: { email: [SEND_FAILED] } }));
		}

		// POST-redirect-GET, so a reload does not mint a second invitation over the first. the
		// address is the marker, and the loader turns it back into the press's confirmation by
		// finding the row it now names.
		return redirectWithFlash(request, SAVED_FLASH, SCREEN, email);
	}

	/**
	 * take a colleague off the list, whether they had accepted or not.
	 *
	 * one id and two tables, which is `removeMember`'s to sort out — the body names an id only, and
	 * the card the operator answered says which kind the row is.
	 */
	async function remove({ context }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, REMOVE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const removal = await removeMember(context.get(database), {
			id: submission.value.member_id,
			actor,
			now: new Date(),
			sponsored: hosted
		});

		if (!removal.ok) {
			switch (removal.reason) {
				// the deployer's own id, which no control on this screen can name: the list leaves
				// that row out, so a body carrying it is hand-written and gets the same kind of answer
				// a body naming no form gets.
				case 'staff':
					return invalid(400, submission.reject({ formErrors: [STAFF_KEPT] }));
				// `unknown` is answered as a removal: a second press of the same button is the
				// ordinary way to reach it, and the row is gone either way.
				case 'unknown':
					break;
				// refused by the role rules, answered on the card that asked: `?confirm=` survives
				// the post, and the screen keeps the card up while this refusal stands though the
				// list read after it marks the row unremovable.
				default:
					return invalid(
						ROLE_REFUSAL_STATUS[removal.reason],
						submission.reject({ formErrors: [removalRefusal(removal.reason)] })
					);
			}
		}

		// the redirect drops `?confirm=` with it, so the card closes on the list it changed.
		return redirect(SCREEN, 303);
	}

	/**
	 * one row's role, from that row's own fetcher. the answer names the row either way, and a
	 * success is data rather than a redirect: a fetcher does not navigate, and its revalidation
	 * redraws the list.
	 */
	async function assignRole({ context }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, ROLE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const memberId = submission.value.member_id;
		const role = submission.value.admin ? SWITCHED_ROLE : DEFAULT_ROLE;

		const set = await setRole(context.get(database), {
			id: memberId,
			actor: viewer,
			role,
			now: new Date(),
			sponsored: hosted
		});
		if (set.ok) return { roleSet: { memberId, role } };

		switch (set.reason) {
			// the deployer's row, or a row gone since the list was drawn: nothing to say about it
			// beyond the failure, and the list `shouldRevalidate` reads again after a 404 takes a gone
			// row off it.
			case 'staff':
			case 'unknown':
				return invalid(404, submission.reject(), { memberId });
			// an invitation's role is the one it was sent with: the screen draws its switch disabled, so
			// a press naming one is hand-written, and gets a 400.
			case 'invitation':
				return invalid(400, submission.reject(), { memberId });
			default:
				return invalid(
					ROLE_REFUSAL_STATUS[set.reason],
					submission.reject({ formErrors: [ROLE_REFUSALS[set.reason]] }),
					{ memberId }
				);
		}
	}
}

/** the answers after which the list on screen is no longer the one stored. */
const LIST_MOVED = new Set([403, 404, 409, 500]);

/**
 * the list is read again after an answer that leaves it stale, which react router skips for any
 * status of 400 or more by default. a 403 or 409 means the rules moved under the screen — the
 * viewer stopped being an admin, or the row became the last admin — and the controls it draws have
 * to stop offering the press. a 409 is also an invitation to an address that can sign in by now, whose row
 * has to stop saying invited. a 404 is a press on a row gone since the list was drawn, which has to
 * leave it. a 500 is an invitation whose mail did not go, after a pending row was written that the
 * list has to show.
 */
export function shouldRevalidate({
	actionStatus,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	return actionStatus !== undefined && LIST_MOVED.has(actionStatus)
		? true
		: defaultShouldRevalidate;
}

export default function Members({ loaderData, actionData }: Route.ComponentProps) {
	if (loaderData.hosted) return <HostedMembers data={loaderData} actionData={actionData} />;
	const mayManage = loaderData.mayManage;
	return (
		// nothing wraps the plane: a plain element between the column and it is one the column can
		// never make narrower than the whole table, so the page scrolls sideways instead of the
		// plane and the pinned column goes with it.
		<Column wide>
			<ScreenHeading title={SCREEN_TITLE} />
			{mayManage ? (
				<InviteSection sentTo={loaderData.sentTo} actionData={actionData} />
			) : (
				// a member is offered one control on this screen and it is about themselves, in the
				// place the deployer is offered the invite. the deployer is offered neither: their
				// password is a deploy-time var set in `.env`, and that screen refuses their
				// session (./_app.admin.members_.password.tsx).
				<Section>
					<div className="adm-actions">
						<Button as={Link} to={PASSWORD_SCREEN}>
							Change your password
						</Button>
					</div>
				</Section>
			)}
			<MemberPlane members={loaderData.members} mayManage={mayManage} />
			{loaderData.removing ? (
				<RemoveCard row={loaderData.removing} members={loaderData.members} />
			) : null}
		</Column>
	);
}

/**
 * whether the invitation is still out, and the submit handler that posts it once per press and marks
 * the send begun.
 *
 * this form's own submission and not any submission on the screen: the removal posts from the card
 * and would otherwise mark the press busy while it ran. a refusal in `LIST_MOVED` is handed over in
 * the same update that starts the list's re-read, with the press's body still attached, so the send
 * is answered from the moment a rejection of this form that was not on the page at the press
 * stands. a landing redirects and brings no rejection — the one standing from an earlier press stays
 * until the page redraws — so it is out until then.
 */
function useInviteSending(actionData: AdminActionData) {
	const navigation = useNavigation();
	const [atPress, setAtPress] = useState<{ readonly answer: AdminActionData } | null>(null);
	const posting = navigation.formData?.get(WHICH_FORM) === INVITE_FORM.id;
	const answered =
		atPress !== null &&
		actionData !== atPress.answer &&
		resultFor(INVITE_FORM, actionData) !== undefined;
	const sending = posting && !answered;
	const press = usePressOnce(sending, actionData);
	return {
		sending,
		/**
		 * a form's props, posting once per press: `sending` arrives a render late, so a second
		 * submit in the same tick is refused by the claim `usePressOnce` holds until the answer.
		 */
		postingOnce<P extends { readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void }>(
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
					props.onSubmit(event);
					// an address the form refused before posting hands the claim back.
					if (event.defaultPrevented) press.release();
				}
			};
		}
	};
}

/**
 * the invite: one box and one press on the box's own row, with the outcome reported at that press.
 *
 * `beside` is what puts the pair on one row — `Field` wraps the two in `.adm-actions`, which is
 * what makes the box take the line's remainder and the pair wrap at the 375px floor rather than
 * shrink.
 *
 * the press is a `SaveButton`, so what a sent invitation looks like is the tick on the button that
 * sent it and it clears itself; the rules it draws by are
 * `packages/operator/src/save-state.ts`'s. the box is seeded empty every time this screen is
 * served, so `{ email: '' }` is the seed `changed` is measured against and the press rests closed
 * until something is typed. the address is not in the confirmation: the row the invitation made is
 * on the list below, marked Invited.
 */
function InviteSection({
	sentTo,
	actionData
}: {
	readonly sentTo: string | null;
	readonly actionData: AdminActionData;
}) {
	const [form, fields] = useAdminForm(INVITE_FORM, actionData);
	const { sending, postingOnce } = useInviteSending(actionData);

	// `!actionData` for the reason ./_app.admin.forms.$id.tsx gives: a refused write is answered
	// with a rejection rather than a redirect, so the marker the last landing published is still on
	// the page — and a tick over a request that was just refused is two answers to one press.
	const inviteSave = useSaveState({
		landed: sentTo !== null && !actionData,
		// conform's own reading against the seed this form was mounted on, which is no seed at all:
		// the box arrives empty, so anything in it is something to send (`useAdminForm` in
		// $lib/admin/use-admin-form.ts).
		changed: form.dirty,
		pending: sending
	});

	return (
		<Section>
			<h2>Invite someone</h2>
			{/* no `action` attribute, so this posts to the address the operator is standing on and
			    leaves `?confirm=` alone. */}
			<Form method="post" {...postingOnce(getFormProps(form))}>
				<input {...whichForm(INVITE_FORM.id)} />
				<Field
					{...boxProps(fields.email)}
					label="Email address"
					type="email"
					autoComplete="off"
					required
					placeholder="name@example.org"
					beside={
						<SaveButton
							label="Send invitation"
							doneLabel="Invitation sent"
							elsewhere="It is on the list below, marked Invited."
							state={buttonState(inviteSave)}
						/>
					}
				/>
			</Form>
		</Section>
	);
}

/** give the first column a place to wrap without adding spaces to a copied address. */
function breakableEmail(email: string) {
	const parts: ReactNode[] = [];
	let start = 0;
	for (const { index } of email.matchAll(/[@.]/g)) {
		parts.push(email.slice(start, index + 1), <wbr key={index} />);
		start = index + 1;
	}
	parts.push(email.slice(start));
	return parts;
}

/**
 * the first column is the row's own header, and the plane pins it to the leading edge while it
 * leaves room for the other columns (`DataTable`): a member's address is what the other cells are
 * about, and it is the one thing they have before they have accepted.
 */
const COLUMNS = [
	{ key: 'email', label: 'Email' },
	{ key: 'name', label: 'Name' },
	// `neverDash`: an accepted member is in no state worth a word, and an em dash beside a colleague
	// who is still waiting reads as a value that failed to load rather than as one that is absent.
	{ key: 'status', label: 'Status', neverDash: true },
	{ key: 'remove', label: 'Remove', actions: true }
];

/** what the list is named on either plane: its count, and the screen's own noun when it is empty. */
const listName = (count: number) =>
	count > 0 ? `${count} ${count === 1 ? 'member' : 'members'}.` : SCREEN_TITLE;

function MemberPlane({
	members,
	mayManage
}: {
	readonly members: Route.ComponentProps['loaderData']['members'];
	readonly mayManage: boolean;
}) {
	const columns = mayManage ? COLUMNS : COLUMNS.filter((column) => column.key !== 'remove');

	return (
		<DataTable
			// a removal is the only press that sends focus to the frame, so only a deployer's is named.
			frameId={mayManage ? MEMBERS_FRAME_ID : undefined}
			// `DataTable` draws no caption for an empty list and names the plane from the same string
			// instead, so a table with nothing in it is still announced as one.
			caption={listName(members.length)}
			columns={columns}
			rows={members.map((member) => ({
				// the row's own id, which is what keys it and what the remove link names. it is a
				// user id for a colleague who accepted and an invitation id for one who has not,
				// which is the only thing the action needs to be told.
				id: member.id,
				cells: {
					email: breakableEmail(member.email),
					// nobody has typed one on an invitation, so the cell dashes — inventing one from
					// the address would put a guess on the screen beside real ones.
					name: member.name ?? undefined,
					status: member.invited ? <StatusWord secondary>Invited</StatusWord> : undefined,
					...(mayManage
						? {
								// a link dressed as a button, because it writes nothing: it asks. it keeps
								// one visible word and takes its own name from the row it acts on, so a
								// reader meeting it out of context is told which colleague it drops.
								remove: (
									<Button
										as={Link}
										size="sm"
										to={`${SCREEN}?confirm=${encodeURIComponent(member.id)}`}
										id={removeId(member.id)}
										// opening the card is not leaving the place the reader was reading.
										preventScrollReset
										aria-label={`Remove ${member.email}`}
									>
										Remove
									</Button>
								)
							}
						: {})
				}
			}))}
			empty="No members yet"
		/>
	);
}

/**
 * the card over the list, and the one place on this screen the top layer is spent.
 *
 * removing a colleague destroys something that already exists — a way in, and every session behind
 * it — so the question is asked in the top layer, where the page behind it is inert until it is
 * answered; ./_app.admin.forms.$id.tsx's archive stays in the page because it destroys nothing.
 *
 * the consequences are a run of rows rather than a paragraph: what the press does is a couple of
 * facts an operator checks one at a time, and a sentence holding both is one they read once. only
 * what this press touches is listed — a colleague who accepted has no open invitation to stop, and
 * an invitation nobody accepted signed nobody in.
 *
 * the `<form>` stands around the whole card rather than around the control that submits it, which
 * is the rule `Dialog` states: its actions row holds controls, and a submit belongs to the form
 * enclosing it whether or not the card has been lifted into the top layer.
 */
function RemoveCard({
	row,
	members,
	refusal
}: {
	readonly row: NonNullable<Route.ComponentProps['loaderData']['removing']>;
	readonly members: Route.ComponentProps['loaderData']['members'];
	/** what the role rules answered the press with, on a hosted site. */
	readonly refusal?: string | undefined;
}) {
	const navigate = useNavigate();
	const card = row.invited ? invitedCard(row.email) : acceptedCard(row.name ?? row.email);

	// where focus goes when the card comes down with no opener to go back to: a pasted address, a
	// pointer press the browser did not focus, or a landed removal, whose row took its Remove with
	// it. the row's own Remove while it stands, so a card left unanswered never aims the next press
	// at another colleague; else the nearest Remove (`nearestStanding`) — on a hosted list an
	// elevated row offers a viewer who cannot change roles none, so the next row may have nothing to
	// land on. the rows are named while the row is still on the list, and each Remove is looked up
	// when the card comes down, on the list the answer left.
	const ids = members.map((member) => member.id);
	const at = ids.indexOf(row.id);
	const fallbackFocus = {
		get current() {
			return nearestStanding(ids, at, removeId);
		}
	};

	// a refused press takes "Yes, remove" off the card, since pressing it again is refused again, and
	// the focus it held goes to the way out rather than to the page under the card.
	const closeId = useId();
	useEffect(() => {
		if (refusal === undefined) return;
		const held = document.activeElement;
		if (held === null || held === document.body || !held.isConnected) {
			document.getElementById(closeId)?.focus();
		}
	}, [refusal, closeId]);

	return (
		// the redirect that follows a removal keeps the scroll the reader had. this covers
		// that redirect only: Cancel, Escape and a press on the ground leave the card through their
		// own `preventScrollReset` below.
		<Form method="post" preventScrollReset>
			<input {...whichForm(REMOVE_FORM.id)} />
			<input type="hidden" name="member_id" value={row.id} />
			<Modal
				title={card.title}
				// a `Link` rather than an anchor, so leaving the card is a navigation the router
				// handles rather than a full document load. beside a danger control it takes the
				// secondary rank the library pairs with one, and states no `variant` of its own to get
				// it; alone, it is the card's one way out.
				{...(refusal === undefined
					? {
							danger: card.confirm,
							dangerProps: { type: 'submit' },
							cancel: 'Cancel',
							cancelProps: { as: Link, to: SCREEN, preventScrollReset: true }
						}
					: {
							exit: 'Close',
							exitProps: { as: Link, to: SCREEN, preventScrollReset: true, id: closeId }
						})}
				// Escape and a press on the ground mean what Cancel means, and the state they are
				// dismissing is on the address rather than in this component.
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
		lines: [
			'The link in their invitation stops working.',
			'Nothing is undone. They have not signed in yet.'
		],
		confirm: 'Yes, remove this invitation'
	};
}

/** the loader's answer on a hosted site, and one row of its list. */
type HostedData = Extract<Route.ComponentProps['loaderData'], { hosted: true }>;
type HostedRow = HostedData['members'][number];

/** whether a row's switch stands on. */
const switchedOn = (row: HostedRow) => row.role === SWITCHED_ROLE;

/** the press that opens the invite card, which hands focus back to it when there is no opener. */
const ADD_ID = 'members-add';

const ADMIN_WORD = 'Admin';
const MEMBER_WORD = 'Member';
const ROLE_CAPTION = 'Role';
const NOT_SAVED = 'Not saved. Try again.';
const ADMINS_ONLY_HINT = 'Only admins can change roles or remove an admin.';
const ADMIN_DESCRIPTION =
	'Sees payouts, banking, savings, investments and referrals on better.giving, and chooses who ' +
	'else is an admin.';

/** the name a row's Remove is announced by: the row it drops, and which kind of row that is. */
const removeName = (row: HostedRow) =>
	row.invited ? `Remove the invitation to ${row.email}` : `Remove ${row.email}`;

/**
 * the hosted screen: the list first, one Add press under it, and the invite in a card
 * that press opens.
 *
 * what each viewer is offered is read off the loader's `canChangeRoles`, `lastAdminId` and each
 * row's `elevated`, the same rows the action's rules (`$lib/server/auth/roles.ts`) decide by — so a
 * control left off is one the action would refuse, and the last admin's two presses are drawn and
 * answered on the screen, sending nothing.
 *
 * one table at every width: from 40rem a fixed-column table, so no state of a cell
 * moves a column, and under it each row stacked, its role and its Remove on one line — the
 * reflow is `.adm-members` in packages/operator/src/styles/adm.css. the roles are written out
 * because a table drawn as blocks loses them in WebKit.
 */
function HostedMembers({
	data: { members, canChangeRoles, lastAdminId, ownPassword, sentTo, removing },
	actionData
}: {
	readonly data: HostedData;
	readonly actionData: Route.ComponentProps['actionData'];
}) {
	const [adding, setAdding] = useState(false);
	const closeInvite = useCallback(() => setAdding(false), []);
	const noteId = useId();
	const [pressSeq, setPressSeq] = useState(0);
	// the card has closed on the list the invitation changed, so the row is the confirmation and
	// this is the same fact said to a reader whose focus went back to the press that opened it. the
	// region empties while the card is up, so a second invitation's sentence is a change again.
	const sentSaid =
		!adding && sentTo !== null && !actionData
			? 'Invitation sent. It is on the list, marked Invited.'
			: '';

	// a row pressed after it had gone is answered with a 404 and leaves the list read after it,
	// taking the switch that held the focus; the focus goes to the nearest switch still standing, as
	// a landed removal's goes to the nearest Remove. keyed off a row leaving, with the focus lost.
	const shown = useRef(members);
	useEffect(() => {
		const before = shown.current;
		shown.current = members;
		const held = document.activeElement;
		if (held !== null && held !== document.body && held.isConnected) return;
		const at = before.findIndex((row) => !members.some((now) => now.id === row.id));
		if (at === -1) return;
		nearestStanding(
			before.map((row) => row.id),
			at,
			roleSwitchId
		)?.focus();
	}, [members]);
	// a refused removal leaves the row unremovable on the list read after it, and the card stays up
	// to say why until Close takes `?confirm=` away.
	const removeRefusal = resultFor(REMOVE_FORM, actionData)?.error?.['']?.[0];

	return (
		// `Column wide`, written out to carry `.adm-members__screen`: the heading, the list and Add
		// stand a step further apart than a column's blocks do.
		<div className="adm-column adm-column--wide adm-stack adm-members__screen">
			<ScreenHeading title={SCREEN_TITLE} />
			{ownPassword ? (
				<Section>
					<div className="adm-actions">
						<Button as={Link} to={PASSWORD_SCREEN}>
							Change your password
						</Button>
					</div>
				</Section>
			) : null}
			<Stack tight>
				{canChangeRoles ? null : (
					<p className="adm-members__note" id={noteId}>
						{ADMINS_ONLY_HINT}
					</p>
				)}
				{/* biome-ignore lint/a11y/useKeyWithClickEvents: the click only counts presses on the real buttons, links and switches inside, and a key press on one of them is a click too. */}
				<table
					// biome-ignore lint/a11y/noRedundantRoles: under 40rem the table is drawn as blocks, and WebKit drops a table's roles with its display.
					role="table"
					className="ds-table adm-members"
					id={MEMBERS_FRAME_ID}
					// the landing a removal falls back to when it leaves no row (`RemoveCard`).
					tabIndex={-1}
					aria-label={listName(members.length)}
					aria-describedby={canChangeRoles ? undefined : noteId}
					// counts every press in the table, which is what takes a refusal off a row: it stands
					// until the next press anywhere here (`useRolePress`, `HostedMemberRow`).
					// bubble phase on purpose: a state update made in the capture phase is flushed before react
					// reads a checkbox's change from the same click, and re-renders the box back to its old
					// value, so the switch's press would be dropped.
					onClick={(event) => {
						// a control's press only: reading or selecting a sentence leaves it up.
						if ((event.target as Element).closest('button, a, input') !== null) {
							setPressSeq((seq) => seq + 1);
						}
					}}
				>
					<colgroup>
						<col className="adm-members__col-email" />
						<col className="adm-members__col-role" />
						<col className="adm-members__col-name" />
						<col className="adm-members__col-status" />
						<col className="adm-members__col-remove" />
					</colgroup>
					{/* no roles written here: under 40rem the head is not drawn at all. */}
					<thead>
						<tr>
							<th scope="col">Email</th>
							<th scope="col">{ROLE_CAPTION}</th>
							<th scope="col">Name</th>
							<th scope="col">Status</th>
							<th scope="col" className="adm-members__remove">
								Remove
							</th>
						</tr>
					</thead>
					{/* biome-ignore lint/a11y/noRedundantRoles: as the table's. */}
					<tbody role="rowgroup">
						{members.map((row) => (
							<HostedMemberRow
								key={row.id}
								row={row}
								canChangeRoles={canChangeRoles}
								lastAdmin={row.id === lastAdminId}
								pressSeq={pressSeq}
							/>
						))}
						{members.length === 0 ? (
							// biome-ignore lint/a11y/noRedundantRoles: as the table's.
							<tr role="row">
								{/* biome-ignore lint/a11y/noRedundantRoles: as the table's. */}
								<td role="cell" colSpan={5}>
									No members yet
								</td>
							</tr>
						) : null}
					</tbody>
				</table>
			</Stack>
			<div className="adm-actions">
				<Button
					variant="primary"
					id={ADD_ID}
					aria-haspopup="dialog"
					onClick={() => setAdding(true)}
				>
					Add
				</Button>
				{/* mounted empty, so the sentence is a change a reader hears. */}
				<p role="status" className="adm-vh">
					{sentSaid}
				</p>
			</div>
			{adding ? (
				<InviteCard canChangeRoles={canChangeRoles} actionData={actionData} onClose={closeInvite} />
			) : null}
			{removing && (removing.removable || removeRefusal !== undefined) ? (
				<RemoveCard row={removing} members={members} refusal={removeRefusal} />
			) : null}
		</div>
	);
}

/**
 * one person on the hosted list. a viewer who can change roles gets the switch on every joined row,
 * and a disabled one showing the sent role on an invited row; any other viewer gets the word, and no
 * Remove on an elevated row. the last admin's row looks like any other: pressing its switch to turn
 * off, or its Remove, says the sentence for that control in the row's alert with nothing sent,
 * until the next press anywhere in the table; the action refuses either for a body that did not
 * come from this screen.
 */
function HostedMemberRow({
	row,
	canChangeRoles,
	lastAdmin,
	pressSeq
}: {
	readonly row: HostedRow;
	readonly canChangeRoles: boolean;
	readonly lastAdmin: boolean;
	/** counts the presses in the table; a sentence stands until the count moves past the press that said it. */
	readonly pressSeq: number;
}) {
	const word = switchedOn(row) ? ADMIN_WORD : MEMBER_WORD;
	// held by the row, which outlives the switch: a refusal that takes the switch away is still read
	// by the words drawn in its place.
	const rolePress = useRolePress(row, lastAdmin, pressSeq);
	// the row's alert, which describes whichever of the switch and a last admin's Remove was
	// pressed, while it speaks.
	const alertId = useId();
	// the closure's `pressSeq` is the count before the press; the press itself makes it one more.
	// which control was pressed is kept beside that count: the switch and Remove each answer with
	// their own sentence, and it stands until the count moves past the press that said it.
	const [tried, setTried] = useState<{ at: number; by: 'role' | 'remove' } | null>(null);
	const said = lastAdmin && tried !== null && pressSeq - tried.at <= 1 ? tried.by : null;
	const press = {
		...rolePress,
		refusal: rolePress.refusal ?? (said === null ? null : LAST_ADMIN_SAID[said]),
		// each press is a new text node in the alert, so a repeat is announced again.
		saidKey: tried?.at ?? null,
		// the alert speaks for one control at a time: the other is not described by a sentence about
		// the first. a refusal the switch's own press brought back describes the switch alone.
		roleDescribed: rolePress.refusal !== null || said === 'role',
		removeDescribed: rolePress.refusal === null && said === 'remove'
	};

	return (
		// biome-ignore lint/a11y/noRedundantRoles: as the table's, in `HostedMembers`.
		<tr role="row">
			{/* biome-ignore lint/a11y/noRedundantRoles: as above. */}
			<th scope="row" role="rowheader">
				{breakableEmail(row.email)}
			</th>
			{/* biome-ignore lint/a11y/noRedundantRoles: as above. */}
			<td role="cell" className="adm-members__role">
				{canChangeRoles ? (
					<RoleSwitch
						row={row}
						press={press}
						alertId={alertId}
						// the last admin's press to stop being one is answered here, as Remove's is, and
						// sends nothing: the action refuses it too, for a body that did not come from this screen.
						onOnlyAdmin={lastAdmin ? () => setTried({ at: pressSeq, by: 'role' }) : undefined}
					/>
				) : (
					<RoleWords word={word} refusal={press.refusal} />
				)}
			</td>
			{/* biome-ignore lint/a11y/noRedundantRoles: as above. */}
			<td role="cell" className="adm-members__name">
				{row.name}
			</td>
			{/* biome-ignore lint/a11y/noRedundantRoles: as above. */}
			<td role="cell" className="adm-members__status">
				{row.invited ? <StatusWord secondary>Invited</StatusWord> : null}
			</td>
			{/* biome-ignore lint/a11y/noRedundantRoles: as above. */}
			<td role="cell" className="adm-members__remove">
				{!canChangeRoles && row.elevated ? null : lastAdmin ? (
					// looks and reads like any Remove, and sends nothing: the row's alert says why. the
					// action refuses the removal whatever the markup sends.
					<Button
						type="button"
						size="sm"
						id={removeId(row.id)}
						aria-label={removeName(row)}
						aria-describedby={press.removeDescribed ? alertId : undefined}
						onClick={() => setTried({ at: pressSeq, by: 'remove' })}
					>
						Remove
					</Button>
				) : (
					<Button
						as={Link}
						size="sm"
						to={`${SCREEN}?confirm=${encodeURIComponent(row.id)}`}
						id={removeId(row.id)}
						preventScrollReset
						aria-label={removeName(row)}
					>
						Remove
					</Button>
				)}
			</td>
		</tr>
	);
}

/** each row's role press goes through a fetcher of its own, so rows save side by side. */
const roleFetcherKey = (memberId: string) => `members-role-${memberId}`;

/**
 * a row's role press as it stands: whether it is out, whether it is saving, and the sentence a
 * refused press was answered with. a refusal names its rule at `form.result.error['']`; a row gone
 * since the list was drawn is answered with none, and is told to try again like any other press
 * that did not land.
 *
 * the press is out until the list read after the answer lands, and the fetcher holds the answer for
 * that whole read: a refusal is shown from its arrival, and the press is saving only while no
 * refusal stands — through the read after a press that landed, so the switch keeps the asked
 * position until the list carries it.
 *
 * a refusal answers the row as the list read after it drew it: once the row's role or its being
 * the last admin moves on from that, the refusal is dropped, so its sentence does not outlive its
 * reason. it is dropped too at the next press anywhere in the table (`pressSeq`).
 */
function useRolePress(row: HostedRow, lastAdmin: boolean, pressSeq: number) {
	const fetcher = useFetcher<AdminActionData>({ key: roleFetcherKey(row.id) });
	const out = fetcher.state !== 'idle';
	const rowState = `${switchedOn(row)}:${lastAdmin}`;
	const [answered, setAnswered] = useState<{
		readonly answer: AdminActionData;
		readonly rowState: string;
		readonly pressSeq: number;
	} | null>(null);
	const settled = fetcher.state === 'idle' ? fetcher.data : undefined;
	if (settled !== undefined && answered?.answer !== settled) {
		setAnswered({ answer: settled, rowState, pressSeq });
	}
	const outlived =
		settled !== undefined &&
		answered?.answer === settled &&
		(answered.rowState !== rowState || answered.pressSeq !== pressSeq);
	const refusal =
		fetcher.state !== 'submitting' && fetcher.data?.form && !outlived
			? (resultFor(ROLE_FORM, fetcher.data)?.error?.['']?.[0] ?? NOT_SAVED)
			: null;
	const saving = out && refusal === null;
	return { fetcher, out, saving, refusal };
}

/**
 * a row's role as words, for a viewer who cannot change roles. a press refused because the viewer
 * stopped being an admin is answered by a list read again without the switch that was pressed, so
 * the sentence is drawn here in its place, and takes the focus the switch held when it left the
 * page.
 */
function RoleWords({ word, refusal }: { readonly word: string; readonly refusal: string | null }) {
	const said = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		if (refusal === null) return;
		const held = document.activeElement;
		if (held === null || held === document.body || !held.isConnected) said.current?.focus();
	}, [refusal]);

	return (
		<>
			<span className="adm-members__caption">{ROLE_CAPTION}</span>
			<span className="adm-members__switchline">{word}</span>
			{refusal === null ? null : (
				<p className="adm-members__refused" tabIndex={-1} ref={said}>
					{refusal}
				</p>
			)}
		</>
	);
}

/**
 * one row's role, applied on the press: the switch posts that row alone and shows where it is going
 * while it goes. it stays focusable and turns away a second press while one is out; a refused press
 * snaps back to the stored position, says why, and the next press retries it.
 *
 * the position is the stored one unless a press is saving, and then it is the position asked
 * for — read off the fetcher's own body, which it keeps through the revalidation that follows, so
 * the switch never flickers back between the answer and the list that carries it.
 */
function RoleSwitch({
	row,
	press: { fetcher, out, saving, refusal, saidKey, roleDescribed },
	alertId,
	onOnlyAdmin
}: {
	readonly row: HostedRow;
	readonly press: ReturnType<typeof useRolePress> & {
		readonly saidKey: number | null;
		readonly roleDescribed: boolean;
	};
	readonly alertId: string;
	/** set on the last admin's row: called by a press that would turn them off, which sends nothing. */
	readonly onOnlyAdmin: (() => void) | undefined;
}) {
	const on = saving && fetcher.formData ? fetcher.formData.has('admin') : switchedOn(row);

	// an invitation's role is the one it was sent with, and cannot change until the person joins:
	// the switch shows it, disabled, and takes no press.
	if (row.invited) {
		return (
			<>
				<span className="adm-members__caption" aria-hidden="true">
					{ROLE_CAPTION}
				</span>
				<span className="adm-members__switchline">
					<input
						type="checkbox"
						// biome-ignore lint/a11y/useAriaPropsForRole: as the row's switch below.
						role="switch"
						className="ds-switch ds-switch-xs"
						id={roleSwitchId(row.id)}
						checked={on}
						readOnly
						disabled
						aria-label={`${ADMIN_WORD} ${row.email}`}
					/>
					<span aria-hidden="true">{on ? ADMIN_WORD : MEMBER_WORD}</span>
				</span>
				<div />
			</>
		);
	}

	return (
		<>
			<span className="adm-members__caption" aria-hidden="true">
				{ROLE_CAPTION}
			</span>
			<span className="adm-members__switchline">
				<input
					type="checkbox"
					// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox carries its checked state itself, and the registry's switch writes no `aria-checked` (switch-css.usage.md).
					role="switch"
					className="ds-switch ds-switch-xs"
					id={roleSwitchId(row.id)}
					checked={on}
					// the column header says Role and the switch says whether the row is an admin, so the
					// name is stated rather than taken from the two headers.
					aria-label={`${ADMIN_WORD} ${row.email}`}
					aria-describedby={roleDescribed ? alertId : undefined}
					aria-busy={out || undefined}
					// the press is read off the click, from the row's own position (`on`) rather than the
					// box's checked value, and the box is held where it is: it moves only when the row does.
					onClick={(event) => {
						event.preventDefault();
						if (out) return;
						if (onOnlyAdmin !== undefined && on) {
							onOnlyAdmin();
							return;
						}
						const body = new FormData();
						body.set(WHICH_FORM, ROLE_FORM.id);
						body.set('member_id', row.id);
						if (!on) body.set('admin', 'on');
						fetcher.submit(body, { method: 'post' });
					}}
					// controlled by `on`; the click above does the work, so a change event has nothing to add.
					onChange={() => {}}
				/>
				{saving ? null : <span aria-hidden="true">{on ? ADMIN_WORD : MEMBER_WORD}</span>}
				{/* this status and the alert under the line stay mounted, so what arrives in them is a
				    change a reader hears. */}
				<span role="status" className="adm-members__saving">
					{saving ? 'Saving…' : ''}
				</span>
			</span>
			{/* one element under the switch line: the stacked row under 40rem gives this cell three
			    rows (`.adm-members__role` in packages/operator/src/styles/adm.css). the refusal is
			    under the line, so a sentence that wraps leaves the switch and Remove on one line. */}
			<div>
				<p role="alert" id={alertId} className="adm-members__refused">
					<span key={saidKey}>{refusal ?? ''}</span>
				</p>
			</div>
		</>
	);
}

/**
 * the invite card: the address, its hint, and for a viewer who can change roles whether the
 * invitation is to an admin — off at every opening, since the card mounts fresh each time.
 *
 * the send is a navigation, and the card stays mounted through it: a refusal comes back as this
 * form's rejection and is drawn under the box, and a landing redirects with no rejection, which
 * is what closes the card. a rejection already standing when the card opened belongs to an earlier
 * opening, so the box is not seeded from it.
 */
function InviteCard({
	canChangeRoles,
	actionData,
	onClose
}: {
	readonly canChangeRoles: boolean;
	readonly actionData: AdminActionData;
	readonly onClose: () => void;
}) {
	const [stale] = useState(() => actionData);
	const answer = actionData === stale ? undefined : actionData;
	const [form, fields] = useAdminForm(INVITE_FORM, answer);
	const { sending, postingOnce } = useInviteSending(actionData);
	const switchLabelId = useId();
	const switchHintId = useId();
	const emailId = fields.email.id;

	// the send ending with no rejection of this form is the landing.
	const wasSending = useRef(false);
	useEffect(() => {
		if (wasSending.current && !sending && resultFor(INVITE_FORM, actionData) === undefined) {
			onClose();
		}
		wasSending.current = sending;
	}, [sending, actionData, onClose]);

	// a refusal arrives as a new answer, and the box it names takes the focus with it.
	useEffect(() => {
		if (resultFor(INVITE_FORM, answer)?.error?.email) document.getElementById(emailId)?.focus();
	}, [answer, emailId]);

	return (
		<Form method="post" preventScrollReset {...postingOnce(getFormProps(form))}>
			<input {...whichForm(INVITE_FORM.id)} />
			<Modal
				title="Invite a member"
				// the registry's bare box, 512px from 40rem: this card holds a form, not a confirm.
				size="sm"
				// Cancel first and Send invitation last, stacked with Send at the bottom under 40rem.
				actions="primary-last"
				// Escape, a press on the ground and Cancel leave the card open while the send is in
				// flight: a refusal arriving after it had closed would have nowhere to be shown.
				busy={sending}
				commit="Send invitation"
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
						return document.getElementById(ADD_ID);
					}
				}}
			>
				{/* no stack gap: the registry's inline switch row carries its own step above it. */}
				<div>
					<Field
						{...boxProps(fields.email)}
						label="Email address"
						type="email"
						autoComplete="off"
						required
						placeholder="name@example.org"
						hint="They sign in on this site."
					/>
					{canChangeRoles ? (
						<label className="ds-switch-field ds-switch-field-inline">
							<span className="ds-switch-label" id={switchLabelId}>
								{ADMIN_WORD}
							</span>
							<input
								type="checkbox"
								// biome-ignore lint/a11y/useAriaPropsForRole: as the row's switch.
								role="switch"
								className="ds-switch"
								name="admin"
								aria-labelledby={switchLabelId}
								aria-describedby={switchHintId}
							/>
							<span className="ds-switch-hint" id={switchHintId}>
								{ADMIN_DESCRIPTION}
							</span>
						</label>
					) : null}
				</div>
			</Modal>
		</Form>
	);
}
