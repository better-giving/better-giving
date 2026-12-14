// the rows the payment box lists outside the provider's frame: one per PayPal rail, the fund's and
// the IRA (QCD) option's, each drawn with its rail's mark.
//
// the provider paints its own rails as rows inside its frame (`layout` in ./stripe.ts), and a donor
// reads the box as one list, so the options the other adapters draw are rows of the same shape: the
// rail's mark at the start, its name after it, no line between one row and the next, and the rail's
// own branded button behind a press on the name. a row holding a processor's button reports nothing
// to the flow: opening one is looking rather than choosing — the button inside it is still the press
// that chooses, exactly as it was with no row around it. the IRA (QCD) row holds the card's own
// controls instead, and opening it chooses its rail (./pledge.ts).
//
// each row is a light-DOM node with a shadow root of its own. light DOM because what a processor's
// row holds is that processor's own element, which has to stay reachable by its script (Chariot's
// finds its element by a document query, ./chariot.ts); a shadow root because a host page's
// stylesheet reaches light DOM, and a `button { … }` rule on their page would otherwise redraw the
// row's name.
// the branded button is slotted, so it stays in the document tree while the name, the mark and the
// panel it is drawn in stay out of a host's reach.
//
// which row is open across the whole box is ./surface.ts's to decide, because the provider's rows
// are in it too: a row here says it was opened and closes when told, and never closes its
// neighbours itself. so is whether a row is the only thing in the box, in which case it stands:
// drawn as what it holds, with no head, no frame and no closed state, since there is no choice for
// a head to offer (`stand` below).
//
// a row's mark is its rail's, from the one table every other surface on the card draws a rail's
// mark from (`methodMark` in ../method-marks.ts), so a rail carries one mark wherever it is drawn.

import { methodMark } from '../method-marks';
import rowStyles from '../styles/rows.css?inline';
import type { PaymentMethod } from '../v1';

/** one row, as the adapter that drew it and the composer that coordinates it hold it. */
export type Row = {
	readonly name: string;
	readonly expanded: boolean;
	/** opens the row and says so, as a press on its name does. */
	expand(): void;
	/** closes the row and says nothing, which is what a neighbour opening asks of it. */
	collapse(): void;
	/**
	 * whether the row is the box's only one. a standing row draws no head and no frame and is open
	 * for as long as it stands — so a row whose opening is the choice reports its rail the whole time
	 * — and refuses `collapse`; a row stood down keeps whatever open state it had. erasing a row
	 * stands it down first, so it still closes on the way out.
	 */
	stand(alone: boolean): void;
};

/** who hears a row list change: a row drawn or taken away, and a row a donor opened. */
export type RowWatcher = {
	readonly changed: () => void;
	readonly opened: (row: Row) => void;
};

/** the rows one adapter has drawn, in the order they stand. */
export type RowList = {
	current(): readonly Row[];
	/** one watcher at a time; a second call replaces the first. */
	watch(watcher: RowWatcher): void;
};

/** a row list plus the two things only the adapter drawing it does. */
export type RowDrawer = RowList & {
	/**
	 * a row holding `content`, drawn closed — appended to the mount, or put in ahead of `before`
	 * where that row stands.
	 *
	 * `toggled` hears the row open and close, whoever asked — the donor's press or ./surface.ts closing
	 * it for a neighbour — for a row whose opening is itself the choice.
	 */
	draw(
		name: string,
		mark: PaymentMethod,
		content: HTMLElement,
		toggled?: (open: boolean) => void,
		before?: Row
	): Row;
	/** the row taken off the page along with what it holds. */
	erase(row: Row): void;
};

/**
 * the geometry the row's own node is pinned to, for the reason `PINNED` in ./surface.ts pins the
 * adapter's: a host page's stylesheet reaches this node, and an inline declaration outranks it.
 */
const PINNED =
	'display:block;box-sizing:border-box;margin:0;padding:0;border:0;background:none;' +
	'inline-size:100%;position:static;float:none;overflow:visible';

/** `method`'s mark as the row's decorative mark; the name beside it is what a reader hears. */
function drawMark(doc: Document, method: PaymentMethod): Element {
	const mark = methodMark(doc, method);
	mark.classList.add('mark');
	return mark;
}

/**
 * the row sheet, built once per document for the reason `sheetsFor` in ../element.ts builds its own.
 */
const sheets = new WeakMap<Document, CSSStyleSheet>();

function sheetFor(doc: Document): readonly CSSStyleSheet[] {
	const held = sheets.get(doc);
	if (held !== undefined) return [held];
	const view = doc.defaultView;
	if (view === null) return [];
	const sheet = new view.CSSStyleSheet();
	sheet.replaceSync(rowStyles);
	sheets.set(doc, sheet);
	return [sheet];
}

/** the rows an adapter draws into `mount`, in the order it draws them. */
export function createRows(mount: HTMLElement): RowDrawer {
	const doc = mount.ownerDocument;
	const drawn: { readonly row: Row; readonly host: HTMLElement }[] = [];
	let watcher: RowWatcher | null = null;

	return {
		current: () => drawn.map((entry) => entry.row),
		watch(next) {
			watcher = next;
		},
		draw(name, mark, content, toggled, before) {
			const host = doc.createElement('div');
			host.style.cssText = PINNED;
			const root = host.attachShadow({ mode: 'open' });
			root.adoptedStyleSheets = [...sheetFor(doc)];

			const head = doc.createElement('button');
			head.type = 'button';
			head.className = 'head';
			head.id = 'head';
			head.setAttribute('aria-expanded', 'false');
			head.setAttribute('aria-controls', 'panel');
			const label = doc.createElement('span');
			label.className = 'name';
			label.textContent = name;
			head.appendChild(drawMark(doc, mark));
			head.appendChild(label);

			const panel = doc.createElement('div');
			panel.className = 'panel';
			panel.id = 'panel';
			// `group` rather than `region`: a region is a landmark, and every open row would add one to
			// a page this card does not own.
			panel.setAttribute('role', 'group');
			panel.setAttribute('aria-labelledby', 'head');
			panel.hidden = true;
			panel.appendChild(doc.createElement('slot'));

			const band = doc.createElement('div');
			band.className = 'band';
			band.appendChild(head);
			band.appendChild(panel);
			root.appendChild(band);
			host.appendChild(content);

			const show = (open: boolean): void => {
				const was = !panel.hidden;
				head.setAttribute('aria-expanded', String(open));
				panel.hidden = !open;
				band.classList.toggle('open', open);
				if (was !== open) toggled?.(open);
			};

			let alone = false;
			const row: Row = {
				name,
				get expanded() {
					return !panel.hidden;
				},
				expand() {
					if (!panel.hidden) return;
					show(true);
					watcher?.opened(row);
				},
				collapse() {
					if (!alone) show(false);
				},
				stand(next) {
					if (next === alone) return;
					alone = next;
					// opened without telling the watcher: no donor pressed anything, and there is no
					// neighbour on screen for an opening to close.
					if (next) show(true);
					// a head about to be hidden under the caret hands it to the panel that stays — opened
					// above, since a hidden panel takes no focus — so a keyboard donor keeps their place
					// rather than landing on the host page's body. focusable only for as long as it stands.
					if (next && root.activeElement === head) {
						panel.tabIndex = -1;
						panel.focus();
					}
					band.classList.toggle('alone', next);
					if (next) return;
					// and back: a panel stood down under the caret hands it to the head that is drawn
					// again, before the panel stops being focusable.
					if (root.activeElement === panel) head.focus();
					panel.removeAttribute('tabindex');
				}
			};
			head.addEventListener('click', () => (row.expanded ? row.collapse() : row.expand()));

			const at = drawn.findIndex((entry) => entry.row === before);
			if (at === -1) {
				mount.appendChild(host);
				drawn.push({ row, host });
			} else {
				mount.insertBefore(host, drawn[at]?.host ?? null);
				drawn.splice(at, 0, { row, host });
			}
			watcher?.changed();
			return row;
		},
		erase(row) {
			const at = drawn.findIndex((entry) => entry.row === row);
			if (at === -1) return;
			const [entry] = drawn.splice(at, 1);
			// closed on the way out, so a row whose opening was a choice takes the choice with it — a
			// standing row included, which is stood down first so the close is not refused.
			entry?.row.stand(false);
			entry?.row.collapse();
			entry?.host.remove();
			watcher?.changed();
		}
	};
}
