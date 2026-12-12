// registry seams: the first step's "Choose other payment methods" trigger with its stacked marks, and
// the drawer it opens — a bottom sheet scoped to the card, its rows, and a row refused with a reason.
// the registry has none of the three yet, so the markup here is the shape its `*-css` parts would
// take and ./styles/seams.css lays it out with nothing but the form's own aliases; the registry's
// parts replace both whole.
//
//   trigger   <button class="ds-avatar-trigger" aria-haspopup="dialog" aria-expanded aria-label>
//               <span class="ds-avatar-trigger-label">  the words
//               <span class="ds-avatar-group" aria-hidden="true">  a `ds-avatar ds-avatar-xs
//                 ds-avatar-logo` per mark, then a `ds-avatar ds-avatar-more` count
//   sheet     <div class="ds-sheet" hidden>  in the card's own grid cell, so the card grows to hold it
//               <div class="ds-sheet-scrim">  the card's face dimmed, clipped by the card's corners
//               <div class="ds-sheet-panel" role="dialog" aria-modal="true" aria-labelledby>
//                 <div class="ds-sheet-grabber">, <div class="ds-sheet-header"> with
//                 <h2 class="ds-sheet-title"> and <button class="ds-sheet-close" aria-label="Close">
//                 <ul class="ds-list"> of <button class="ds-list-row" aria-pressed> holding
//                   `ds-list-row-mark`, `ds-list-row-label`, then `ds-list-row-trail` (a cost) or a
//                   `ds-badge ds-badge-quiet` tag, and `ds-list-row-check` on the picked row
//
// the sheet is modal within the card and never over the host page: what it covers is `inert` while
// it is open, the caret is kept inside it, and Escape, the X and the scrim close it, handing the caret
// back to the trigger. a refused row is `aria-disabled` with the reason in its name, and a press on it
// does nothing.

import { glyph } from './glyph';
import { methodMark } from './method-marks';
import { DRAWER_TITLE, type MethodRow, type MethodTrigger } from './methods';
import type { FormConfig, PaymentMethod } from './v1';

export type MethodDrawerView = {
	readonly rows: readonly MethodRow[];
	readonly trigger: MethodTrigger | null;
};

export type MethodDrawer = {
	/** placed under the step's button. hidden where the view has no trigger. */
	readonly trigger: HTMLButtonElement;
	/** placed as the card's last child, beside `behind`. */
	readonly sheet: HTMLElement;
	update(view: MethodDrawerView): void;
	/** the sheet shut without moving the caret: the step it stands on is leaving. */
	close(): void;
};

export type MethodDrawerOptions = {
	readonly config: Pick<FormConfig, 'coins'>;
	/** what the sheet covers, made inert while it is open; read on each open, as it is built after. */
	readonly behind: () => HTMLElement;
	readonly onPick: (method: PaymentMethod) => void;
	/** an id unique to this card for the title. */
	readonly titleId: string;
};

/** the controls inside the sheet a Tab may reach, in order. */
function reachable(panel: HTMLElement): HTMLElement[] {
	return [...panel.querySelectorAll<HTMLElement>('button')].filter((node) => !node.hidden);
}

export function createMethodDrawer(doc: Document, options: MethodDrawerOptions): MethodDrawer {
	const { behind, config } = options;

	const triggerLabel = doc.createElement('span');
	triggerLabel.className = 'ds-avatar-trigger-label';
	const stack = doc.createElement('span');
	stack.className = 'ds-avatar-group';
	stack.setAttribute('aria-hidden', 'true');
	const trigger = doc.createElement('button');
	trigger.type = 'button';
	trigger.className = 'ds-avatar-trigger';
	trigger.setAttribute('aria-haspopup', 'dialog');
	trigger.setAttribute('aria-expanded', 'false');
	trigger.append(triggerLabel, stack);

	const title = doc.createElement('h2');
	title.className = 'ds-sheet-title';
	title.id = options.titleId;
	title.textContent = DRAWER_TITLE;
	const close = doc.createElement('button');
	close.type = 'button';
	close.className = 'ds-sheet-close';
	close.setAttribute('aria-label', 'Close');
	close.appendChild(glyph(doc, 'close', 'ds-sheet-close-glyph'));
	const header = doc.createElement('div');
	header.className = 'ds-sheet-header';
	header.append(title, close);
	const grabber = doc.createElement('div');
	grabber.className = 'ds-sheet-grabber';
	grabber.setAttribute('aria-hidden', 'true');
	const list = doc.createElement('ul');
	list.className = 'ds-list';
	const panel = doc.createElement('div');
	panel.className = 'ds-sheet-panel';
	panel.setAttribute('role', 'dialog');
	panel.setAttribute('aria-modal', 'true');
	panel.setAttribute('aria-labelledby', options.titleId);
	panel.append(grabber, header, list);
	const scrim = doc.createElement('div');
	scrim.className = 'ds-sheet-scrim';
	const sheet = doc.createElement('div');
	sheet.className = 'ds-sheet';
	sheet.hidden = true;
	sheet.append(scrim, panel);

	/** the rows by rail, rebuilt only where the list of rails or their refusals moved. */
	let drawnRows = '';
	let drawnMarks = '';

	function shut(returnCaret: boolean): void {
		if (sheet.hidden) return;
		sheet.hidden = true;
		behind().inert = false;
		trigger.setAttribute('aria-expanded', 'false');
		if (returnCaret) trigger.focus();
	}

	function open(): void {
		sheet.hidden = false;
		behind().inert = true;
		trigger.setAttribute('aria-expanded', 'true');
		close.focus();
	}

	trigger.addEventListener('click', () => {
		if (sheet.hidden) open();
		else shut(true);
	});
	close.addEventListener('click', () => shut(true));
	scrim.addEventListener('click', () => shut(true));
	panel.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') {
			event.preventDefault();
			shut(true);
			return;
		}
		if (event.key !== 'Tab') return;
		const stops = reachable(panel);
		const first = stops[0];
		const last = stops[stops.length - 1];
		if (first === undefined || last === undefined) return;
		const at = event.target;
		if (event.shiftKey && at === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && at === last) {
			event.preventDefault();
			first.focus();
		}
	});

	function rowNode(row: MethodRow): HTMLLIElement {
		const mark = doc.createElement('span');
		mark.className = 'ds-list-row-mark';
		mark.appendChild(methodMark(doc, row.method, config));
		const label = doc.createElement('span');
		label.className = 'ds-list-row-label';
		label.textContent = row.label;
		const trail = doc.createElement('span');
		trail.className = 'ds-list-row-trail';
		const check = glyph(doc, 'tick', 'ds-list-row-check');
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'ds-list-row';
		button.dataset.method = row.method;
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
			options.onPick(row.method);
			shut(true);
		});
		const item = doc.createElement('li');
		item.appendChild(button);
		return item;
	}

	function update(view: MethodDrawerView): void {
		const key = view.rows.map((row) => `${row.method}:${row.refusal ?? ''}`).join(',');
		if (key !== drawnRows) {
			drawnRows = key;
			list.replaceChildren(...view.rows.map(rowNode));
		}
		for (const button of list.querySelectorAll<HTMLElement>('.ds-list-row')) {
			const row = view.rows.find((entry) => entry.method === button.dataset.method);
			if (row === undefined) continue;
			button.setAttribute('aria-pressed', row.picked ? 'true' : 'false');
			const trail = button.querySelector<HTMLElement>('.ds-list-row-trail');
			if (trail !== null) {
				trail.textContent = row.cost?.words ?? '';
				if (row.cost === null) delete trail.dataset.kind;
				else trail.dataset.kind = row.cost.kind;
			}
			const check = button.querySelector<SVGElement>('.ds-list-row-check');
			if (check !== null) check.toggleAttribute('hidden', !row.picked);
		}

		const shown = view.trigger;
		trigger.hidden = shown === null;
		if (shown === null) {
			shut(false);
			return;
		}
		triggerLabel.textContent = shown.label;
		trigger.setAttribute('aria-label', shown.name);
		const marks = `${shown.marks.join(',')}+${shown.more}`;
		if (marks !== drawnMarks) {
			drawnMarks = marks;
			const discs = shown.marks.map((method) => {
				const disc = doc.createElement('span');
				disc.className = 'ds-avatar ds-avatar-xs ds-avatar-logo';
				disc.appendChild(methodMark(doc, method, config));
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
	}

	return { trigger, sheet, update, close: () => shut(false) };
}
