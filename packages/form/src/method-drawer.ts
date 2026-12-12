// registry seams: the first step's "Choose other payment methods" trigger with its stacked marks, and
// the rows of the drawer it opens, a row refused with a reason among them. the registry has neither
// yet, so the markup here is the shape its `*-css` parts would take and ./styles/seams.css lays it
// out with nothing but the form's own aliases; the registry's parts replace both whole.
//
//   trigger   <button class="ds-avatar-trigger" aria-haspopup="dialog" aria-expanded aria-controls
//             aria-label>
//               <span class="ds-avatar-trigger-label">  the words
//               <span class="ds-avatar-group" aria-hidden="true">  a `ds-avatar ds-avatar-xs
//                 ds-avatar-logo` per mark, then a `ds-avatar ds-avatar-more` count
//   rows      <ul class="ds-list"> of <button class="ds-list-row" aria-pressed> holding
//               `ds-list-row-mark`, `ds-list-row-label`, then `ds-list-row-trail` (a cost) or a
//               `ds-badge ds-badge-quiet` tag, and `ds-list-row-check` on the picked row
//
// the drawer is the registry's bottom sheet (../registry/styles/bottom-sheet-css.usage.md): the card
// is its host, and the sheet's script makes the card's body inert while it is open, keeps the caret
// inside it, closes it on Escape, the X, the scrim and a row's pick, and hands the caret back to the
// trigger. a refused row is `aria-disabled` with the reason in its name, and a press on it does
// nothing.

import { glyph } from './glyph';
import { methodMark } from './method-marks';
import { DRAWER_TITLE, type MethodRow, type MethodTrigger } from './methods';
import { type BottomSheet, bottom_sheet } from './registry/styles/bottom-sheet-css.js';
import type { FormConfig, PaymentMethod } from './v1';

export type MethodDrawerView = {
	readonly rows: readonly MethodRow[];
	readonly trigger: MethodTrigger | null;
};

export type MethodDrawer = {
	/** placed under the step's button. hidden where the view has no trigger. */
	readonly trigger: HTMLButtonElement;
	/** the sheet's layer, placed as the host's second child, after the one holding its content. */
	readonly sheet: HTMLElement;
	update(view: MethodDrawerView): void;
	/** the sheet shut: the step it stands on is leaving. */
	close(): void;
};

export type MethodDrawerOptions = {
	readonly config: Pick<FormConfig, 'coins'>;
	/** the card the sheet rises in, `ds-bottom-sheet-host`; read on the first open, as it is built after. */
	readonly host: () => HTMLElement;
	readonly onPick: (method: PaymentMethod) => void;
	/** ids unique to this card for the sheet and its title. */
	readonly sheetId: string;
	readonly titleId: string;
};

export function createMethodDrawer(doc: Document, options: MethodDrawerOptions): MethodDrawer {
	const { config } = options;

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
	trigger.setAttribute('aria-controls', options.sheetId);
	trigger.append(triggerLabel, stack);

	const title = doc.createElement('h2');
	title.className = 'ds-bottom-sheet-title';
	title.id = options.titleId;
	title.textContent = DRAWER_TITLE;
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
	const list = doc.createElement('ul');
	list.className = 'ds-list';
	const panel = doc.createElement('div');
	panel.className = 'ds-bottom-sheet';
	panel.id = options.sheetId;
	panel.tabIndex = -1;
	panel.setAttribute('role', 'dialog');
	panel.setAttribute('aria-modal', 'true');
	panel.setAttribute('aria-labelledby', options.titleId);
	panel.append(grabber, head, list);
	const scrim = doc.createElement('div');
	scrim.className = 'ds-bottom-sheet-scrim';
	const sheet = doc.createElement('div');
	sheet.className = 'ds-bottom-sheet-layer';
	sheet.hidden = true;
	sheet.append(scrim, panel);

	/** the rows by rail, rebuilt only where the list of rails or their refusals moved. */
	let drawnRows = '';
	let drawnMarks = '';

	// bound on the first open: the host is built after the drawer, and the script reads its layer.
	let bound: BottomSheet | null = null;
	const sheetApi = (): BottomSheet => {
		bound ??= bottom_sheet(options.host());
		return bound;
	};

	trigger.addEventListener('click', () => sheetApi().open(trigger));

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
			options.onPick(row.method);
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
			bound?.close();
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

	return { trigger, sheet, update, close: () => bound?.close() };
}
