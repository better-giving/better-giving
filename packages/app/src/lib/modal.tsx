import {
	type MouseEvent,
	type ReactNode,
	type RefObject,
	useEffect,
	useEffectEvent,
	useRef
} from 'react';

// a card over a supporter screen, or over a donor page to share it
// ($lib/donate/sections/share.tsx) or to cancel a repeating gift ($lib/donate/gift-page.tsx),
// lifted into the browser's top layer with `showModal()`, as /admin's cards are
// (packages/operator/src/behaviour/Dialog.tsx). the top layer is what holds the tab ring inside the
// card and makes the page behind it inert, and Escape reaches the element as a `cancel` event, which
// is answered here with `onDismiss` rather than a close: whether the card is up is the screen's
// state, never the element's.
//
// focus lands on `initialFocus` — a confirm's Cancel, so Enter never does the act by accident — and
// goes back to the control that opened the card when the card comes down, or to the first of
// `fallbackFocus` still on the page where that control went with it. react removes the element
// while it is still in the top layer, so the browser's own restoration on `close()` never runs and
// is written here instead. what held focus counts as the opener only when it is a control: safari,
// and firefox on macos, do not focus a button a pointer presses, and a card opened by a drop or
// after an await was opened by none, so focus is then on the body or a box around it, and goes to
// `fallbackFocus` instead.
//
// the card is the registry's `dialog-css` (packages/operator/src/registry/styles/dialog-css.css,
// linked by `supporterAreaLinks` in $lib/supporter/area/links.ts, by `SHARE_SHEETS` in
// $lib/donate/plain-page.tsx and by `giftPageLinks` in $lib/donate/gift-page.tsx): `ds-dialog` is
// the box and its scrim, `ds-dialog-surface` the one child that holds the content, spaced by the
// sheet of the page it is on. `dialog-css` stops the page behind from scrolling, which takes its
// scrollbar away; the page is padded by that width while the card is up, so it does not move
// sideways.
//
// `closeOnScrim` has a press on the dimmed page call `onDismiss` too, for a card that holds nothing a
// stray press would lose. it is the whole press, down and up, so text dragged out of the card does
// not close it. closing as the pointer goes down would put focus back on the opener, and the rest of
// the same press would take it away again.

export type ModalProps = {
	readonly role: 'dialog' | 'alertdialog';
	readonly labelledBy: string;
	readonly describedBy?: string | undefined;
	readonly onDismiss: () => void;
	readonly initialFocus: RefObject<HTMLElement | null>;
	/**
	 * where focus goes when the card comes down and no control that opened it is on the page, the
	 * first of them still there, read then: the screen's answer may have removed the opener with the
	 * card.
	 */
	readonly fallbackFocus?: readonly RefObject<HTMLElement | null>[] | undefined;
	readonly closeOnScrim?: boolean | undefined;
	/**
	 * a press on the card is out, and until it answers nothing dismisses the card. `closedby` says so
	 * to the browser, since chromium lets a page refuse Escape only so often between presses and then
	 * closes the element itself, under a screen that still has the card up.
	 */
	readonly held?: boolean | undefined;
	readonly className?: string | undefined;
	readonly children: ReactNode;
};

/** what a pointer press or a key can have put focus on, as /admin's Dialog.tsx counts it. */
const CONTROL =
	'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"]';

/** whether a press landed on the scrim, which has the dialog for its target, as its scrollbar does. */
function isOnScrim(event: MouseEvent<HTMLDialogElement>): boolean {
	if (event.target !== event.currentTarget) return false;
	const box = event.currentTarget.getBoundingClientRect();
	return (
		event.clientX < box.left ||
		event.clientX > box.right ||
		event.clientY < box.top ||
		event.clientY > box.bottom
	);
}

export function Modal({
	role,
	labelledBy,
	describedBy,
	onDismiss,
	initialFocus,
	fallbackFocus,
	closeOnScrim = false,
	held = false,
	className,
	children
}: ModalProps) {
	const element = useRef<HTMLDialogElement>(null);
	const pressedScrim = useRef(false);
	const landing = useEffectEvent(() => initialFocus.current);
	const fallback = useEffectEvent(() => (fallbackFocus ?? []).map((target) => target.current));
	useEffect(() => {
		const node = element.current;
		if (node === null) return;
		const focused = document.activeElement;
		const opener = focused instanceof HTMLElement && focused.matches(CONTROL) ? focused : null;
		const page = document.documentElement;
		const scrollbar = window.innerWidth - page.clientWidth;
		if (!node.open) node.showModal();
		if (scrollbar > 0) page.style.paddingInlineEnd = `${scrollbar}px`;
		(landing() ?? node).focus();
		return () => {
			if (node.open) node.close();
			page.style.paddingInlineEnd = '';
			[opener, ...fallback()].find((target) => target?.isConnected)?.focus();
		};
	}, []);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the press this answers is one on the scrim, and Escape is the keyboard's way out.
		<dialog
			ref={element}
			role={role}
			aria-modal="true"
			aria-labelledby={labelledBy}
			aria-describedby={describedBy}
			tabIndex={-1}
			closedby={held ? 'none' : undefined}
			className={className === undefined ? 'ds-dialog' : `ds-dialog ${className}`}
			onCancel={(event) => {
				if (event.target !== element.current) return;
				event.preventDefault();
				if (!held) onDismiss();
			}}
			onPointerDown={(event) => {
				pressedScrim.current = isOnScrim(event);
			}}
			onClick={(event) => {
				if (closeOnScrim && !held && pressedScrim.current && isOnScrim(event)) onDismiss();
			}}
		>
			<div className="ds-dialog-surface">{children}</div>
		</dialog>
	);
}
