// sortable-list-css: puts the rows of a `.ds-sortable` in order by drag (mouse,
// pen or finger) and by the arrow keys. no dependency. it is handed the element
// that holds the list and finds the parts inside it, never in the document, so
// it works the same in a shadow root:
//   the first <ul> or <ol>: its children are the rows
//   in a row: its name (the [data-ds-name] element, or else the first <label>),
//     its checkboxes and its [data-ds-grip] button
//   beside the list: one empty [role="status"], which says each move
// who puts the rows in order is the caller's choice:
//   sortable_list(root);                        the script moves the rows
//   sortable_list(root, (from, to) => { … });   the app does: it takes the two
//     positions (from 0) and renders the new order; the script moves no row.
// either way the move is announced, and focus put back on the grip that had
// it, once the row is in its new place. returns a function that takes the
// listeners off, so a React effect can return the call itself.

/**
 * @param {HTMLElement} root the element that holds the list and its status
 * @param {(from: number, to: number) => void} [on_move]
 * @returns {() => void}
 */
export function sortable_list(root, on_move) {
  const list = root.querySelector("ul, ol");
  const status = root.querySelector('[role="status"]');
  if (!(list instanceof HTMLElement) || !(status instanceof HTMLElement))
    throw new Error(
      'sortable-list-css: the element holds no list with a [role="status"] beside it'
    );
  const rows = () => /** @type {HTMLElement[]} */ ([...list.children]);
  /** @param {HTMLElement | undefined} row */
  const grip_of = (row) =>
    /** @type {HTMLButtonElement | null | undefined} */ (
      row?.querySelector("[data-ds-grip]")
    );
  /** @param {HTMLElement | undefined} row */
  const name_of = (row) => {
    const name =
      row?.querySelector("[data-ds-name]") ?? row?.querySelector("label");
    return name?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  };
  // the focused element of the tree the list is in: a shadow root's own
  const focused = () =>
    /** @type {Document | ShadowRoot} */ (list.getRootNode()).activeElement;

  /** the row a press or a key on its grip is for
   *  @param {Event} e */
  const pressed = (e) => {
    const grip = /** @type {Element} */ (e.target).closest("[data-ds-grip]");
    if (!(grip instanceof HTMLButtonElement) || grip.disabled) return null;
    const row = rows().find((r) => r.contains(grip));
    return row ? { grip, row } : null;
  };

  // a move asked for and not yet seen in the page
  /** `held`: the row's grip, when the move was asked for with focus on it
   *  @type {{ name: string, to: number, held: Element | null } | null} */
  let asked = null;

  /** @param {number} from @param {number} to */
  function move(from, to) {
    const all = rows();
    const row = all[from];
    if (!row || from === to || to < 0 || to >= all.length) return;
    const at = focused();
    asked = { name: name_of(row), to, held: at === grip_of(row) ? at : null };
    if (on_move) on_move(from, to);
    else {
      all[to][to > from ? "after" : "before"](row);
      rows().forEach((r, i) => {
        grip_of(r)?.setAttribute(
          "aria-label",
          `Reorder ${name_of(r)}, position ${i + 1} of ${all.length}`
        );
      });
    }
    land();
  }

  // the asked row is in its place: say so, and give its grip back the focus the
  // page drops when the row's element is moved or drawn again. focus the reader
  // has since put on another control, in the list or out of it, stays there
  function land() {
    if (!asked) return;
    const all = rows();
    const row = all[asked.to];
    if (name_of(row) !== asked.name) return;
    const { name, to, held } = asked;
    asked = null;
    status.textContent = `${name} moved to position ${to + 1} of ${all.length}`;
    // read from the document: a shadow root's own activeElement is null both
    // when focus was dropped and when it is on a control outside the root
    const { activeElement, body } = list.ownerDocument;
    const dropped = !activeElement || activeElement === body;
    const at = focused();
    if (!held || (!dropped && at !== held)) return;
    const grip = grip_of(row);
    if (at !== grip) grip?.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }

  /** @type {{ pointer: number, all: HTMLElement[], boxes: { top: number, bottom: number }[], from: number, to: number, start: number } | null} */
  let drag = null;
  // from the list's own top, so a page that scrolls under a drag moves nothing
  /** @param {PointerEvent} e */
  const place = (e) => e.clientY - list.getBoundingClientRect().top;

  /** puts every row back as the page drew it
   *  @returns {{ from: number, to: number } | null} the drag that ended */
  function let_go() {
    if (!drag) return null;
    const { all, from, to } = drag;
    drag = null;
    list.removeAttribute("data-ds-sorting");
    all[from].removeAttribute("data-ds-dragging");
    for (const r of all) r.style.translate = "";
    return { from, to };
  }

  const ctl = new AbortController();
  const { signal } = ctl;

  list.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const hit = pressed(e);
      if (!hit) return;
      e.preventDefault();
      if (drag) return;
      const from = rows().indexOf(hit.row);
      move(from, from + (e.key === "ArrowDown" ? 1 : -1));
    },
    { signal }
  );

  list.addEventListener(
    "pointerdown",
    (e) => {
      if (drag || e.button !== 0 || !e.isPrimary) return;
      const hit = pressed(e);
      if (!hit) return;
      const all = rows();
      const from = all.indexOf(hit.row);
      const { top } = list.getBoundingClientRect();
      const boxes = all.map((r) => {
        const b = r.getBoundingClientRect();
        return { top: b.top - top, bottom: b.bottom - top };
      });
      drag = {
        pointer: e.pointerId,
        all,
        boxes,
        from,
        to: from,
        start: place(e),
      };
      hit.grip.setPointerCapture(e.pointerId);
      hit.row.setAttribute("data-ds-dragging", "");
      list.setAttribute("data-ds-sorting", "");
    },
    { signal }
  );

  list.addEventListener(
    "pointermove",
    (e) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      const { all, boxes, from } = drag;
      const own = boxes[from];
      // the held row stays inside the list
      const by = Math.min(
        Math.max(place(e) - drag.start, boxes[0].top - own.top),
        boxes[boxes.length - 1].bottom - own.bottom
      );
      // a neighbour gives way by the held row and the space between two rows
      const gap = boxes[1] ? boxes[1].top - boxes[0].bottom : 0;
      const step = own.bottom - own.top + gap;
      // a neighbour gives way once the held row's leading edge is past its middle
      const gives = boxes.map((b, i) => {
        const middle = (b.top + b.bottom) / 2;
        if (i > from && own.bottom + by > middle) return -1;
        if (i < from && own.top + by < middle) return 1;
        return 0;
      });
      drag.to = from - gives.reduce((sum, g) => sum + g, 0);
      all.forEach((r, i) => {
        const y = i === from ? by : gives[i] * step;
        r.style.translate = y ? `0 ${y}px` : "";
      });
    },
    { signal }
  );

  list.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId !== drag?.pointer) return;
      const done = let_go();
      if (done) move(done.from, done.to);
    },
    { signal }
  );
  for (const type of /** @type {const} */ ([
    "pointercancel",
    "lostpointercapture",
  ]))
    list.addEventListener(
      type,
      (e) => {
        if (e.pointerId === drag?.pointer) let_go();
      },
      { signal }
    );
  // Escape drops the row where it came from, and closes nothing around the
  // list. on the window: a dialog listens on the document in capture, and may
  // have done so first
  list.ownerDocument.defaultView?.addEventListener(
    "keydown",
    (e) => {
      if (!drag || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      let_go();
    },
    { signal, capture: true }
  );

  // an app draws the new order when it is ready, in the same tick or after a
  // save. rows that change under a drag end it: its measurements are stale
  const seen = new MutationObserver(() => {
    const now = rows();
    if (
      drag &&
      (now.length !== drag.all.length || drag.all.some((r, i) => r !== now[i]))
    )
      let_go();
    land();
  });
  seen.observe(list, { childList: true, characterData: true, subtree: true });

  // with no app to render it, a row's grip is on while any of its boxes is
  // ticked
  if (!on_move) {
    const sync = () => {
      for (const r of rows()) {
        const boxes = /** @type {NodeListOf<HTMLInputElement>} */ (
          r.querySelectorAll('input[type="checkbox"]')
        );
        const grip = grip_of(r);
        if (grip && boxes.length > 0)
          grip.disabled = ![...boxes].some((b) => b.checked);
      }
    };
    list.addEventListener("change", sync, { signal });
    // a reset or the browser's form restore (Back, a reopened tab) changes the
    // ticks with no change event: the reset event fires before they change, so
    // sync a task later; the restore is done by pageshow, not always by load
    const form = list.closest("form");
    form?.addEventListener("reset", () => setTimeout(sync), { signal });
    list.ownerDocument.defaultView?.addEventListener("pageshow", sync, {
      signal,
    });
  }

  return () => {
    let_go();
    seen.disconnect();
    ctl.abort();
  };
}
