import { useId } from 'react';
import { Button } from '../controls/Button.jsx';

/**
 * @import { ComponentProps, ElementType, ReactNode, Ref } from 'react'
 * @import { ButtonProps } from '../controls/Button.jsx'
 */

/* ../controls/Button.jsx read without its generic, which is the only way a spread of props a
   caller handed can reach it. those props are checked where the caller states them — there the
   element type is a real one and `as={Link}` types `to` — and cannot be checked a second time
   here, because tsc holds that element type only as this component's own type parameter and
   leaves `ComponentProps<…>` of it unresolved. ../controls/Button.jsx:57 widens its own spread
   for the same reason. */
const Control = /** @type {(props: Record<string, unknown>) => ReactNode} */ (
	/** @type {unknown} */ (Button)
);

/**
 * @template {ElementType} [C='button']
 * @template {ElementType} [X='button']
 * @template {ElementType} [D='button']
 * @template {ElementType} [M='button']
 * @typedef {object} DialogProps
 * @property {ReactNode} [title]
 * @property {string | undefined} [titleId] the heading's id, which the element is labelled by. a
 *   caller states it where something else on the screen has to name the same heading; left off, one
 *   is minted here, and either way the label is the heading a reader can see rather than a second
 *   string beside it.
 * @property {ReactNode} [children]
 * @property {boolean | undefined} [alert] a question that interrupts what the reader was doing and
 *   wants an answer before they go on — a confirm — exposed as `alertdialog` rather than `dialog`.
 * @property {'panel' | 'sm' | undefined} [size] the registry's box size from 40rem: `panel`, 448px,
 *   for a prompt or a confirm, and the default; `sm`, 512px, the registry's bare `ds-dialog`, for a
 *   card that holds a form. under 40rem both are 90% of the viewport.
 * @property {'act-first' | 'primary-last' | undefined} [actions] the order of a `commit` card's
 *   row. `act-first`, the default, is the header's "two arrangements" rule. `primary-last` is
 *   the registry's own footer, `ds-dialog-foot` holding `ds-dialog-actions`
 *   (../../registry/styles/dialog-css.usage.md): `cancel` first and the commit last, at the row's
 *   end. under 40rem the two stack full width, and packages/operator/src/styles/adm.css draws the
 *   commit on top and `cancel` last. the keyboard follows that where the browser has `reading-flow`,
 *   and still reaches `cancel` first where it doesn't. it is for a card that holds a form whose
 *   canvas draws it so, never a confirm.
 * @property {ReactNode} [refusal] why the card's act did not land, drawn with the actions row and
 *   nearer it than the body, and what `danger`, `commit` or `exit` is described by. it is announced
 *   by the caller's own element, such as ../status/Banner.jsx in its `blocker` tone; one that is
 *   there and empty takes no room.
 * @property {boolean | undefined} [busy] a submit from the card is in flight: the element carries
 *   `data-busy`, and ../../behaviour/Dialog.tsx answers neither Escape nor a press on the ground
 *   while it does (../../registry/styles/dialog-css.usage.md, Behavior).
 * @property {boolean | undefined} [inPage] which of the two presentations this is drawn in,
 *   defaulting to the one the server sends: an open, whole, non-modal card standing where the
 *   lifted one will, on the ground `.adm-dialog--inline` in packages/operator/src/styles/adm.css
 *   paints.
 *   ../../behaviour/Dialog.tsx is what turns it off, at the moment the same element is lifted into
 *   the top layer.
 * @property {ReactNode} [exit] the one way out of the "once" arrangement, or the act of a card that
 *   passes a `cancel` beside it.
 * @property {ButtonProps<C> | undefined} [exitProps]
 * @property {ReactNode} [cancel] the label on the way out.
 * @property {ButtonProps<X> | undefined} [cancelProps]
 * @property {ReactNode} [danger] the label on the control that does the destructive thing.
 * @property {ButtonProps<D> | undefined} [dangerProps]
 * @property {ReactNode} [commit] the label on the control that does a thing that destroys nothing —
 *   publishing, creating. a card takes this or `danger`, never both.
 * @property {ButtonProps<M> | undefined} [commitProps]
 * @property {Ref<HTMLDialogElement> | undefined} [ref]
 * @property {ComponentProps<'dialog'>['onCancel'] | undefined} [onCancel]
 * @property {ComponentProps<'dialog'>['onClick'] | undefined} [onClick]
 */

/* the card, in the two presentations one element has. the box is the registry's `ds-dialog`, at its
 * `ds-dialog-panel` size for prompts and confirms unless `size` says otherwise, and the surface
 * inside it is its `ds-dialog-surface` (packages/operator/src/registry/styles/dialog-css.css).
 *
 * **nothing here decides whether the dialog exists.** it is a `dialog` the server renders `open`,
 * so a screen puts one in its markup from an action result or from a parameter on the URL and
 * there is no open flag to hold: that is what makes a dialog survive a navigation and a refused
 * submit. what ../../behaviour/Dialog.tsx adds is the presentation and nothing the question
 * depends on.
 *
 * each control is a label and the rest of what the control is, because what a confirm has
 * to be is settled by the screen around it and never here: on a screen that archives it is a form's
 * submit and the way out is a navigation, and on a screen that clears something in place both are
 * handlers. so each takes ../controls/Button.jsx's own props — `as` for the element type, `type`
 * for the button type, and whatever that element takes.
 *
 * **the actions row holds controls and never a `form`.** a confirm that posts is a submit in this
 * row and the `form` element goes around the whole dialog, which is what the platform already
 * arranges for: a submit belongs to the form that encloses it, and `showModal()` changes where the
 * element paints rather than where it sits in the tree. a `form` between the row and a control
 * would be a flex item of its own, so the row's gap stops reaching the controls inside it and a
 * second one put there stops wrapping with the rest at the 375px floor —
 * `.adm-dialog__actions` in packages/operator/src/styles/adm.css is the row being described.
 *
 * **the element takes the focus itself, and it is ../../behaviour/Dialog.tsx that puts it there.**
 * `showModal()` focuses the first focusable thing inside the card, and the first focusable thing
 * inside this one is always a control in the actions row it draws — on a dialog with a `danger` it
 * is the control that does the damage. so the reader would land on the answer before the question,
 * and it is the row above that puts them there rather than anything a screen wrote. what this file
 * carries is the `tabIndex` that makes the card a thing focus can land on at all; the call that
 * lands it is beside the `showModal()` it has to come after.
 *
 * **so this element carries no `autoFocus`, and a caller's own box may not rely on one either.**
 * react strips the prop and focuses imperatively at mount, which the modal path then overrides —
 * and in the non-modal presentation nothing has lifted the card yet, and a reader tabbing through
 * the page is not taken off whatever they were on by a question the server drew.
 *
 * `ref`, `onCancel` and `onClick` are the seam ../../behaviour/Dialog.tsx reaches through and are
 * the whole of it. a screen rendering this on its own passes none of the three: with no script
 * there is no cancel to intercept and nothing to hold the element by.
 *
 * **two arrangements answer a question, and the act stands first in both.** `danger` is the one
 * for an act that cannot be walked back, drawn in the danger rank; `commit` is the one for an act
 * that destroys nothing — Publish, Create — drawn in the primary rank. the rank is what tells the
 * two apart, so a destructive press drawn as a commit reads as safe: `commit` is never handed one.
 * either way the act is first and `cancel` beside it, so a reader finds the answer in one place on
 * every confirm. an `exit` with a `cancel` beside it is drawn as a `commit` is.
 *
 * the "once" arrangement has exactly one way out: no close mark, no cancel — used for a secret
 * shown once and never again.
 *
 * a card that holds a form may opt out of act-first with `actions="primary-last"`, the registry's
 * order; a confirm never does. */
/**
 * @template {ElementType} [C='button']
 * @template {ElementType} [X='button']
 * @template {ElementType} [D='button']
 * @template {ElementType} [M='button']
 * @param {DialogProps<C, X, D, M>} props
 */
export function Dialog({
	title,
	titleId,
	children,
	alert = false,
	size = 'panel',
	actions = 'act-first',
	refusal,
	busy = false,
	inPage = true,
	exit = 'Done',
	exitProps,
	cancel,
	cancelProps,
	danger,
	dangerProps,
	commit,
	commitProps,
	ref,
	onCancel,
	onClick
}) {
	const minted = useId();
	const heading = titleId ?? minted;
	/* the body is the dialog's description, so opening it reads the costs with the question rather
	   than the question alone. a card with no body is described by nothing. */
	const body = `${heading}-body`;
	const hasBody = children !== undefined && children !== null && children !== false;
	const refused = refusal !== undefined && refusal !== null && refusal !== false;
	const said = refused ? `${heading}-refusal` : undefined;
	const box = size === 'panel' ? 'ds-dialog ds-dialog-panel' : 'ds-dialog';
	const primaryLast = actions === 'primary-last' && commit !== undefined && commit !== null;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: what this carries is a press on the ground outside the card, and the keyboard already spells that act — Escape reaches this element as `cancel`, which ../../behaviour/Dialog.tsx answers with the same dismissal.
		<dialog
			ref={ref}
			open
			tabIndex={-1}
			role={alert ? 'alertdialog' : undefined}
			className={inPage ? `${box} adm-dialog--inline` : box}
			data-busy={busy ? '' : undefined}
			aria-labelledby={heading}
			aria-describedby={hasBody ? body : undefined}
			onCancel={onCancel}
			onClick={onClick}
		>
			<div className="ds-dialog-surface adm-dialog__surface">
				<h2 id={heading}>{title}</h2>
				{hasBody ? (
					<div className="adm-dialog__body" id={body}>
						{children}
					</div>
				) : null}
				<div className="adm-dialog__answer">
					{refused ? (
						<div className="adm-dialog__said" id={said}>
							{refusal}
						</div>
					) : null}
					{primaryLast ? (
						<div className="ds-dialog-foot adm-dialog__foot">
							<div className="ds-dialog-actions">
								{cancel ? <Control {...(cancelProps ?? {})}>{cancel}</Control> : null}
								<Control variant="primary" aria-describedby={said} {...(commitProps ?? {})}>
									{commit}
								</Control>
							</div>
						</div>
					) : (
						<div className="adm-dialog__actions">
							{danger ? (
								<Control variant="danger" aria-describedby={said} {...(dangerProps ?? {})}>
									{danger}
								</Control>
							) : commit ? (
								<Control variant="primary" aria-describedby={said} {...(commitProps ?? {})}>
									{commit}
								</Control>
							) : (
								<Control variant="primary" aria-describedby={said} {...(exitProps ?? {})}>
									{exit}
								</Control>
							)}
							{cancel ? <Control {...(cancelProps ?? {})}>{cancel}</Control> : null}
						</div>
					)}
				</div>
			</div>
		</dialog>
	);
}
