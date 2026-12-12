// bottom-sheet-css: opens and closes the `.ds-bottom-sheet` of
// bottom-sheet-css.css inside its host. no dependency. it is handed the host
// and finds the sheet's parts inside it, never in the document, so it works
// the same in a shadow root. a second call on the same sheet markup (a
// remount, an effect run twice) returns the first call's binding; a layer the
// page has replaced gets a binding of its own:
//   const sheet = bottom_sheet(host);
//   trigger.addEventListener("click", () => sheet.open(trigger));
// while open the rest of the host is inert and Tab stays in the sheet;
// Escape, a press on the scrim and a [data-ds-bottom-sheet-close] control
// close it, and focus goes back to the control that opened it (opened with
// none, to what had focus as it opened, if that is still on the page).

// what Tab can land on, before the checks in `tabbable`
const FOCUSABLE =
  "a[href], area[href], button, input, select, textarea, iframe, summary, [contenteditable], [tabindex]";

/** @typedef {{ open: (trigger?: HTMLElement | null) => void, close: () => void }} BottomSheet */

// keyed by the layer, not the host: a host whose sheet markup was replaced
// must not hand back a binding to the detached layer
/** @type {WeakMap<HTMLElement, BottomSheet>} */
const bound = new WeakMap();

/**
 * @param {HTMLElement} host the element carrying `ds-bottom-sheet-host`
 * @returns {BottomSheet}
 */
export function bottom_sheet(host) {
  const layer = host.querySelector(":scope > .ds-bottom-sheet-layer");
  const sheet = layer?.querySelector(":scope > .ds-bottom-sheet");
  if (!(layer instanceof HTMLElement) || !(sheet instanceof HTMLElement))
    throw new Error(
      "bottom-sheet-css: the host holds no .ds-bottom-sheet-layer with a .ds-bottom-sheet in it"
    );
  const known = bound.get(layer);
  if (known) return known;
  // the sheet takes focus itself when nothing in it can
  if (!sheet.hasAttribute("tabindex")) sheet.tabIndex = -1;

  /** @type {HTMLElement | null} */
  let opener = null;
  // what had focus as it opened: where focus goes back with no opener left
  /** @type {Element | null} */
  let before = null;
  // the host's children this sheet made inert, and only those: one the page
  // had made inert itself stays so after the sheet closes
  /** @type {HTMLElement[]} */
  let stilled = [];

  const tabbable = () =>
    /** @type {HTMLElement[]} */ ([
      ...sheet.querySelectorAll(FOCUSABLE),
    ]).filter(
      (el) =>
        el.tabIndex >= 0 &&
        !el.matches(":disabled") &&
        !el.closest("[inert]") &&
        el.checkVisibility()
    );
  // the focused element of the tree the host is in: a shadow root's own
  const focused = () =>
    /** @type {Document | ShadowRoot} */ (host.getRootNode()).activeElement;

  /** @param {HTMLElement | null} [trigger] */
  function open(trigger = null) {
    if (!layer.hidden) return;
    opener = trigger;
    before = focused() ?? document.activeElement;
    stilled = /** @type {HTMLElement[]} */ ([...host.children]).filter(
      (el) => el !== layer && !el.inert
    );
    for (const el of stilled) el.inert = true;
    layer.hidden = false;
    opener?.setAttribute("aria-expanded", "true");
    const first = /** @type {HTMLElement} */ (
      sheet.querySelector("[autofocus]") ?? tabbable()[0] ?? sheet
    );
    first.focus({ preventScroll: true });
    reveal(first);
  }

  // the sheet is still below the host's edge as it starts to rise, where a
  // scroll to the focused control would overshoot. the scroll is to where the
  // sheet comes to rest: the host's bottom in view, unless that puts the
  // focused control above the viewport (a sheet taller than it), then that
  // control at the top. the layer never translates, so it is what is
  // scrolled into view
  /** @param {HTMLElement} el */
  function reveal(el) {
    const view = window.innerHeight;
    const box = layer.getBoundingClientRect();
    // the sheet rests on the layer's bottom; the rise is a translate, so the
    // control's place in the sheet holds while it moves
    const rest_top = box.height - sheet.offsetHeight;
    const el_top =
      rest_top +
      el.getBoundingClientRect().top -
      sheet.getBoundingClientRect().top;
    if (box.height - el_top > view) {
      const was = layer.style.scrollMarginTop;
      // a negative margin moves the edge that block "start" aligns down to
      // the control
      layer.style.scrollMarginTop = `${-el_top}px`;
      layer.scrollIntoView({ block: "start" });
      layer.style.scrollMarginTop = was;
    } else if (box.bottom > view) layer.scrollIntoView({ block: "end" });
  }

  function close() {
    if (layer.hidden) return;
    layer.hidden = true;
    for (const el of stilled) el.inert = false;
    stilled = [];
    opener?.setAttribute("aria-expanded", "false");
    const back = [opener, before].find((el) => el?.isConnected);
    if (back instanceof HTMLElement) back.focus();
    opener = null;
    before = null;
  }

  layer.addEventListener("keydown", (e) => {
    if (layer.hidden || e.defaultPrevented) return;
    // keyCode 229: the Escape Safari sends to end an IME composition, which
    // can arrive with isComposing false
    if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    // Tab past the last control comes round to the first, and Shift+Tab past
    // the first to the last: focus stays in the sheet
    const list = tabbable();
    const at = focused();
    const first = list[0];
    const last = list[list.length - 1];
    if (!first) {
      e.preventDefault();
      return;
    }
    if (e.shiftKey && (at === first || at === sheet)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  });

  layer.addEventListener("click", (e) => {
    const target = /** @type {Element} */ (e.target);
    const closer = target.closest("[data-ds-bottom-sheet-close]");
    // an off control (an option row the page has turned off) stays pressable
    // and picks nothing, so it closes nothing either. only an off mark inside
    // the layer counts: one on the page around the host is not the sheet's
    const off = closer?.closest('[aria-disabled="true"]');
    if (
      target.matches(".ds-bottom-sheet-scrim") ||
      (closer && !(off && layer.contains(off)))
    )
      close();
  });

  const api = { open, close };
  bound.set(layer, api);
  return api;
}
