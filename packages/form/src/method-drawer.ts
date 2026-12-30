// the first step's "Choose another payment method" trigger and the drawer it opens.
//
// the trigger is the registry's avatar trigger (./registry/styles/avatar-trigger-css.usage.md) on its
// primary small text button: the words, then an `aria-hidden` stack of up to four marks, or three and
// a count of the rest, and no stack at all where there is nothing to stack (`methodTrigger` in
// ./methods.ts). the stack repeats what the drawer lists, so the button's name carries the method
// names.
//
// the drawer is the registry's bottom sheet (./registry/styles/bottom-sheet-css.usage.md): the card
// is its host, and the sheet's script makes the card's body inert while it is open, keeps the caret
// inside it, closes it on Escape, the X, the scrim and a row's pick, and hands the caret back to the
// trigger. its rows are the registry's option rows (./registry/styles/option-row-css.usage.md): the
// picked row `aria-current` with its check, the others their cost, and a refused row `aria-disabled`
// with the reason in its name and the quiet tag at its end, a press on it doing nothing.

import { glyph } from './glyph';
import { followsInk, methodMark } from './method-marks';
import { DRAWER_TITLE, type MethodRow, type MethodTrigger } from './methods';
import { type BottomSheet, bottom_sheet } from './registry/styles/bottom-sheet-css.js';
import tesla from './tesla.ico?inline';
import type { PaymentMethod } from './v1';

// the Tesla icon stands for Stocks in the picker alone as an example; ./method-marks.ts keeps the generic glyph.
function pickerMark(doc: Document, method: PaymentMethod): Element {
	if (method !== 'stock') return methodMark(doc, method);
	const image = doc.createElement('img');
	image.className = 'method-mark';
	image.alt = '';
	image.src = tesla;
	return image;
}

export type MethodDrawerView = {
	readonly rows: readonly MethodRow[];
	readonly trigger: MethodTrigger | null;
};

// all three openers use one labelled panel and one registry focus trap per card.
export function createCardSheet(doc: Document, host: () => HTMLElement) {
	const title = doc.createElement('h2');
	title.className = 'ds-bottom-sheet-title';
	title.id = 'drawer-title';

	const close = doc.createElement('button');
	close.type = 'button';
	close.className = 'ds-icon-bare';
	close.setAttribute('aria-label', 'Close');
	close.toggleAttribute('data-ds-bottom-sheet-close', true);
	close.appendChild(glyph(doc, 'close', ''));
	const head = doc.createElement('div');
	head.className = 'ds-bottom-sheet-head';
	head.append(title, close);
	const grabber = doc.createElement('div');
	grabber.className = 'ds-bottom-sheet-grabber';
	grabber.setAttribute('aria-hidden', 'true');
	const panel = doc.createElement('div');
	panel.className = 'ds-bottom-sheet';
	panel.id = 'drawer';
	panel.tabIndex = -1;
	panel.setAttribute('role', 'dialog');
	panel.setAttribute('aria-modal', 'true');
	panel.setAttribute('aria-labelledby', 'drawer-title');
	panel.append(grabber, head);
	const scrim = doc.createElement('div');
	scrim.className = 'ds-bottom-sheet-scrim';
	const sheet = doc.createElement('div');
	sheet.className = 'ds-bottom-sheet-layer';
	sheet.hidden = true;
	sheet.append(scrim, panel);

	let bound: BottomSheet | undefined;
	// the registry restores focus as soon as it sets `hidden`. wait to clear the fields
	// until the display transition finishes so their contents stay visible during the exit.
	let discard: (() => void) | undefined;
	function release() {
		discard?.();
		discard = undefined;
	}
	function closed() {
		if (discard && sheet.hidden && !sheet.offsetHeight) release();
	}
	function open(
		trigger: HTMLButtonElement,
		words: string,
		contents: HTMLElement[],
		gift?: {
			kind: 'note' | 'tribute';
			begin: () => HTMLButtonElement | null;
			discard: () => void;
		}
	) {
		if (!bound) {
			// bind on first open because the registry needs the host, built after the sheet.
			bound = bottom_sheet(host());
			// run after the registry has handled escape, close and scrim presses.
			sheet.addEventListener('keydown', closed);
			sheet.addEventListener('click', closed);
			sheet.addEventListener('transitionend', closed);
			sheet.addEventListener('transitioncancel', closed);
		}
		// another opener can interrupt the exit, so clear the old draft before loading the next.
		release();
		const remove = gift?.begin();
		discard = gift?.discard;
		if (gift) sheet.dataset.gift = gift.kind;
		else delete sheet.dataset.gift;
		title.textContent = words;
		head.replaceChildren(title, ...(remove ? [remove] : []), close);
		panel.replaceChildren(grabber, head, ...contents);
		bound.open(trigger);
	}
	return {
		sheet,
		panel,
		closeButton: close,
		release,
		open,
		close() {
			bound?.close();
			closed();
		}
	};
}
export type CardSheet = ReturnType<typeof createCardSheet>;

export function createMethodDrawer(
	doc: Document,
	drawer: CardSheet,
	onPick: (method: PaymentMethod) => void
) {
	const triggerLabel = doc.createElement('span');
	triggerLabel.className = 'ds-avatar-trigger-text';
	const stack = doc.createElement('span');
	stack.className = 'ds-avatar-group';
	stack.setAttribute('aria-hidden', 'true');
	const trigger = doc.createElement('button');
	trigger.type = 'button';
	trigger.className = 'ds-text-btn ds-text-btn-primary ds-text-btn-sm ds-avatar-trigger';
	trigger.setAttribute('aria-haspopup', 'dialog');
	trigger.setAttribute('aria-expanded', 'false');
	trigger.setAttribute('aria-controls', drawer.panel.id);
	trigger.append(triggerLabel, stack);

	const list = doc.createElement('ul');
	list.className = 'ds-option-rows';
	drawer.panel.append(list);
	trigger.addEventListener('click', () => drawer.open(trigger, DRAWER_TITLE, [list]));

	/** rebuild the rows only when the rails or their refusals change. */
	let drawnRows = '';
	let drawnMarks = '';

	function rowNode(row: MethodRow): HTMLLIElement {
		const mark = doc.createElement('span');
		mark.className = followsInk(row.method)
			? 'ds-option-row-logo ds-option-row-logo-brand'
			: 'ds-option-row-logo';
		mark.appendChild(pickerMark(doc, row.method));
		const label = doc.createElement('span');
		label.className = 'ds-option-row-name';
		label.textContent = row.label;
		const trail = doc.createElement('span');
		trail.className = 'ds-option-row-meta';
		const check = glyph(doc, 'tick', 'ds-option-row-check');
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'ds-option-row';
		button.dataset.method = row.method;
		button.toggleAttribute('data-ds-bottom-sheet-close', true);
		button.append(mark, label);
		if (row.tag !== null) {
			// the reason is in the row's name, so the tag is drawn for the eye alone.
			const tag = doc.createElement('span');
			tag.className = 'ds-badge ds-badge-quiet';
			tag.setAttribute('aria-hidden', 'true');
			tag.textContent = row.tag;
			button.setAttribute('aria-disabled', 'true');
			button.setAttribute('aria-label', row.name);
			button.append(tag);
		} else {
			button.append(trail, check);
		}
		button.addEventListener('click', () => {
			if (button.getAttribute('aria-disabled') === 'true') return;
			onPick(row.method);
		});
		const item = doc.createElement('li');
		item.appendChild(button);
		return item;
	}

	function update(view: MethodDrawerView): void {
		const key = view.rows.map((row) => `${row.method}:${row.refusal ?? ''}`).join(',');
		if (key !== drawnRows) {
			drawnRows = key;
			// a wallet reported while the sheet is open rebuilds the rows under the caret: it goes back
			// to its rail's new row, or to the close where that row is gone, so the sheet keeps it.
			const at = (list.getRootNode() as Document | ShadowRoot).activeElement;
			const held = at instanceof Element && list.contains(at) ? at.closest('.ds-option-row') : null;
			list.replaceChildren(...view.rows.map(rowNode));
			if (held instanceof HTMLElement) {
				const again = [...list.querySelectorAll<HTMLElement>('.ds-option-row')].find(
					(node) => node.dataset.method === held.dataset.method
				);
				(again ?? drawer.closeButton).focus();
			}
		}
		// the trailing slot holds one thing: the check on the picked row, else the row's cost.
		for (const button of list.querySelectorAll<HTMLElement>('.ds-option-row')) {
			const row = view.rows.find((entry) => entry.method === button.dataset.method);
			if (row === undefined) continue;
			if (row.picked) button.setAttribute('aria-current', 'true');
			else button.removeAttribute('aria-current');
			const trail = button.querySelector<HTMLElement>('.ds-option-row-meta');
			if (trail !== null) {
				trail.textContent = row.cost?.words ?? '';
				trail.classList.toggle('ds-option-row-saving', row.cost?.kind === 'saves');
				trail.toggleAttribute('hidden', row.picked || row.cost === null);
			}
			const check = button.querySelector<SVGElement>('.ds-option-row-check');
			if (check !== null) check.toggleAttribute('hidden', !row.picked);
		}

		const shown = view.trigger;
		trigger.hidden = shown === null;
		if (shown === null) {
			if (trigger.getAttribute('aria-expanded') === 'true') drawer.close();
			return;
		}
		triggerLabel.textContent = shown.label;
		trigger.setAttribute('aria-label', shown.name);
		const marks = `${shown.marks.join(',')}+${shown.more}`;
		if (marks !== drawnMarks) {
			drawnMarks = marks;
			const discs = shown.marks.map((method) => {
				const disc = doc.createElement('span');
				disc.className = 'ds-avatar ds-avatar-xs';
				const mark = pickerMark(doc, method);
				if (mark.localName === 'img') mark.classList.add('ds-avatar-img');
				if (method === 'daf') mark.classList.add('chariot-mark');
				disc.appendChild(mark);
				return disc;
			});
			const more =
				shown.more === 0
					? []
					: [
							Object.assign(doc.createElement('span'), {
								className: 'ds-avatar ds-avatar-xs ds-avatar-more',
								textContent: `+${shown.more}`
							})
						];
			stack.replaceChildren(...discs, ...more);
		}
		// nothing to stack is no stack: an empty group would still stand its gap after the words.
		if (stack.childElementCount === 0) stack.remove();
		else if (!stack.isConnected) trigger.append(stack);
	}

	return { trigger, update };
}
