import { createContext, use, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mark } from './Mark.jsx';

/**
 * @import { ReactNode } from 'react'
 * @import { MarkName } from './Mark.jsx'
 */

/**
 * @typedef {'success' | 'error' | 'info'} ToastTone
 *
 * @typedef {(text: string, tone?: ToastTone) => void} ShowToast
 *
 * @typedef {object} ToastItem
 * @property {number} id
 * @property {ToastTone} tone
 * @property {string} text
 * @property {boolean} hidden closed, and kept for its fade until the next toast goes up.
 */

/* a short message in the corner that says how an action went and leaves by itself, drawn by the
   registry's toast (../../registry/styles/toast-css.usage.md). the sheet ships no script, so the
   timing here is that note's: when one leaves, what holds it, and where focus goes after its close.

   an error the reader has to fix is not one of these: it goes by itself, so it is said at its field
   or in a ./Banner.jsx. */

/** @type {Record<ToastTone, MarkName>} */
const MARKS = { success: 'circle-check', error: 'circle-alert', info: 'info' };

/** the class each tone draws, spelled whole so a search for one finds it. */
const TONES = {
	success: 'ds-toast ds-toast-success',
	error: 'ds-toast ds-toast-error',
	info: 'ds-toast ds-toast-info'
};

/** how long a toast stands, and how long until the next look while something holds it. */
const STANDS_MS = { success: 2000, error: 5000, info: 5000 };
const HELD_MS = 1000;

/** a dialog closing under the press leaves the region unread for a moment, so a toast waits. */
const SETTLE_MS = 100;

const Toasting = createContext(/** @type {ShowToast | null} */ (null));

/** the press that puts a toast up, from anywhere under {@link ToastProvider}. */
export function useToast() {
	const show = use(Toasting);
	if (show === null) throw new Error('useToast: no ToastProvider above this component');
	return show;
}

/**
 * the page's one toast region, and what lets a screen under it put a toast up. it stands above the
 * screens, so a toast outlives the one that put it up.
 *
 * @param {{ children: ReactNode }} props
 */
export function ToastProvider({ children }) {
	const [toasts, setToasts] = useState(/** @type {readonly ToastItem[]} */ ([]));
	const next = useRef(0);
	const waiting = useRef(/** @type {Set<ReturnType<typeof setTimeout>>} */ (new Set()));

	useEffect(() => {
		const timers = waiting.current;
		return () => {
			for (const timer of timers) clearTimeout(timer);
			timers.clear();
		};
	}, []);

	const show = useCallback(
		/** @type {ShowToast} */
		(text, tone = 'success') => {
			const timer = setTimeout(() => {
				waiting.current.delete(timer);
				const id = next.current++;
				// one already closed has had its fade by now, or loses the rest of it.
				setToasts((held) => [
					...held.filter(({ hidden }) => !hidden),
					{ id, tone, text, hidden: false }
				]);
			}, SETTLE_MS);
			waiting.current.add(timer);
		},
		[]
	);
	const close = useCallback((/** @type {number} */ id) => {
		setToasts((held) => held.map((one) => (one.id === id ? { ...one, hidden: true } : one)));
	}, []);

	return (
		<Toasting value={show}>
			{children}
			<Region toasts={toasts} close={close} />
		</Toasting>
	);
}

/**
 * the region, last in the body and there before any toast is: a region that arrives holding its
 * text is announced by nobody. a server render has no body to put it in, so it is drawn on mount.
 *
 * @param {{ toasts: readonly ToastItem[], close: (id: number) => void }} props
 */
function Region({ toasts, close }) {
	const [mounted, setMounted] = useState(false);
	const region = useRef(/** @type {HTMLElement | null} */ (null));

	/* where focus was before it went to a toast, for a close pressed from the keyboard. */
	const before = useRef(/** @type {HTMLElement | null} */ (null));

	useEffect(() => {
		setMounted(true);
		const remember = (/** @type {FocusEvent} */ event) => {
			const at = event.target;
			if (at instanceof HTMLElement && !region.current?.contains(at)) before.current = at;
		};
		if (document.activeElement instanceof HTMLElement) before.current = document.activeElement;
		document.addEventListener('focusin', remember);
		return () => document.removeEventListener('focusin', remember);
	}, []);

	const dismiss = useCallback(
		(/** @type {number} */ id, /** @type {boolean} */ fromKeyboard) => {
			if (fromKeyboard) before.current?.focus({ preventScroll: true });
			close(id);
		},
		[close]
	);

	if (!mounted) return null;
	return createPortal(
		<section ref={region} className="ds-toasts" aria-label="Notifications" aria-live="polite">
			{toasts.map((toast) => (
				<Toast key={toast.id} toast={toast} region={region} close={close} dismiss={dismiss} />
			))}
		</section>,
		document.body
	);
}

/**
 * @param {{
 *   toast: ToastItem,
 *   region: { readonly current: HTMLElement | null },
 *   close: (id: number) => void,
 *   dismiss: (id: number, fromKeyboard: boolean) => void
 * }} props
 */
function Toast({ toast: { id, tone, text, hidden }, region, close, dismiss }) {
	// the pointer or focus on any toast holds them all.
	useEffect(() => {
		if (hidden) return;
		/** @type {ReturnType<typeof setTimeout>} */
		let timer;
		const leave = (/** @type {number} */ ms) => {
			timer = setTimeout(() => {
				const at = region.current;
				if (at?.matches(':hover') || at?.contains(document.activeElement)) leave(HELD_MS);
				else close(id);
			}, ms);
		};
		leave(STANDS_MS[tone]);
		return () => clearTimeout(timer);
	}, [id, tone, hidden, region, close]);

	return (
		<div className={TONES[tone]} hidden={hidden}>
			{/* read in the same voice as the others, so an error's mark is what says it is one. */}
			<Mark name={MARKS[tone]} label={tone === 'error' ? 'Error' : undefined} />
			<p className="ds-toast-text">{text}</p>
			<button
				type="button"
				className="ds-icon-bare ds-icon-bare-sm"
				aria-label="Dismiss notification"
				onClick={(event) => dismiss(id, event.currentTarget.matches(':focus-visible'))}
			>
				<Mark name="x" />
			</button>
		</div>
	);
}
