// choice-amount-css: wires intrinsic width measurement, synchronous focus on
// pointer/Space/Enter activation, non-trapping arrow-key radio navigation,
// early typing reveal, oversized-value blur wrap, and inline-start error alignment for
// a `.ds-choice-amount` fieldset. no dependency; scoped to the handed root so
// multiple instances and shadow roots stay isolated. returns a cleanup
// function, so a React effect can return the call directly.

/** @type {CanvasRenderingContext2D | null | undefined} */
let measure_ctx;

/** @type {WeakMap<HTMLElement, () => void>} */
const instances = new WeakMap();

/** re-syncs disabled state, width, wrap state, and error offset for a mounted
 *  `.ds-choice-amount` root after controlled framework updates to `input.value`
 *  or `radio.checked`
 *  @param {HTMLElement} root */
export function sync_choice_amount(root) {
  instances.get(root)?.();
}

/** measures the rendered advance width of `text` in `el`'s computed font;
 *  substitutes "0" for digits under tabular-nums because Canvas 2D ignores
 *  font-variant-numeric
 *  @param {Element} el @param {string} text */
function text_width(el, text) {
  if (!text) return 0;
  const cs = getComputedStyle(el);
  const sample = cs.fontVariantNumeric.includes("tabular-nums")
    ? text.replace(/\d/g, "0")
    : text;
  if (measure_ctx === undefined) {
    const canvas = el.ownerDocument.createElement("canvas");
    measure_ctx = canvas.getContext("2d");
  }
  if (!measure_ctx) return sample.length * parseFloat(cs.fontSize) * 0.6;
  measure_ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return measure_ctx.measureText(sample).width;
}

/**
 * @param {HTMLElement} root the `.ds-choice-amount` fieldset element
 * @returns {() => void}
 */
export function choice_amount(root) {
  const row = root.querySelector(".ds-choice-amount-row");
  const expand = root.querySelector(".ds-choice-amount-expand");
  const face = expand?.querySelector(".ds-choice-amount-face");
  const radio = face?.querySelector('input[type="radio"]');
  const editor = expand?.querySelector(".ds-choice-amount-editor");
  const input = editor?.querySelector(".ds-choice-amount-input");
  if (
    !(row instanceof HTMLElement) ||
    !(expand instanceof HTMLElement) ||
    !(face instanceof HTMLElement) ||
    !(radio instanceof HTMLInputElement) ||
    !(editor instanceof HTMLElement) ||
    !(input instanceof HTMLInputElement)
  )
    throw new Error(
      "choice-amount-css: root must contain .ds-choice-amount-row and .ds-choice-amount-expand with its radio and .ds-choice-amount-input"
    );

  const prefix = editor.querySelector(".ds-choice-amount-prefix");
  const win = root.ownerDocument.defaultView;
  const ctl = new AbortController();
  const { signal } = ctl;

  /** @returns {boolean} */
  const reduced_motion = () =>
    Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  /** @returns {boolean} */
  const is_disabled = () =>
    radio.disabled ||
    (root instanceof HTMLFieldSetElement && root.disabled) ||
    root.matches(":disabled");

  /** @returns {HTMLElement | null} */
  const error_el = () => {
    const el = root.querySelector(":scope > .ds-choice-amount-err");
    return el instanceof HTMLElement ? el : null;
  };

  /** @returns {boolean} */
  const is_invalid = () =>
    input.getAttribute("aria-invalid") === "true" ||
    (!input.hasAttribute("data-manual-invalid") &&
      input.matches(":user-invalid"));

  /** @returns {boolean} */
  const input_focused = () => {
    const rn = root.getRootNode();
    return (
      (rn instanceof Document || rn instanceof ShadowRoot) &&
      rn.activeElement === input
    );
  };

  /** computes collapsed width, available inline room on the chip line, and
   *  intrinsic width needed to display the current input value */
  function metrics() {
    const ecs = getComputedStyle(expand);
    const border_inline =
      parseFloat(ecs.borderInlineStartWidth) +
      parseFloat(ecs.borderInlineEndWidth);
    const collapsed = Math.ceil(
      face.getBoundingClientRect().width + border_inline
    );

    const rcs = getComputedStyle(row);
    const rtl = rcs.direction === "rtl";
    const gap = parseFloat(rcs.columnGap) || 8;
    const row_rect = row.getBoundingClientRect();
    const row_w = row_rect.width;

    // preceding sibling on the same row determines the stationary start edge
    const prev = expand.previousElementSibling;
    let before = 0;
    if (prev instanceof HTMLElement) {
      const pr = prev.getBoundingClientRect();
      before = Math.max(
        0,
        (rtl ? row_rect.right - pr.left : pr.right - row_rect.left) + gap
      );
    }
    const remaining = Math.max(0, row_w - before);

    const ed_cs = getComputedStyle(editor);
    const cap = (parseFloat(ed_cs.fontSize) || 16) * 11;
    const ed_pad =
      parseFloat(ed_cs.paddingInlineStart) + parseFloat(ed_cs.paddingInlineEnd);
    const ed_gap = parseFloat(ed_cs.columnGap) || 0;
    const prefix_w =
      prefix instanceof HTMLElement ? prefix.getBoundingClientRect().width : 0;
    const val_w = text_width(input, input.value);
    const needed = Math.ceil(
      border_inline + ed_pad + prefix_w + (prefix_w ? ed_gap : 0) + val_w + 6
    );

    return { collapsed, cap, row_w, remaining, needed, rtl, row_rect };
  }

  /** @param {HTMLElement} el @param {string} prop @param {string} val */
  function set_prop(el, prop, val) {
    if (el.style.getPropertyValue(prop) !== val)
      el.style.setProperty(prop, val);
  }

  function sync_error() {
    const err = error_el();
    if (
      !err ||
      !radio.checked ||
      !is_invalid() ||
      expand.hasAttribute("data-ds-wrapped")
    ) {
      set_prop(root, "--ds-choice-amount-err-inset", "0px");
      return;
    }
    const rcs = getComputedStyle(row);
    const rtl = rcs.direction === "rtl";
    const row_rect = row.getBoundingClientRect();
    const exp_rect = expand.getBoundingClientRect();
    const offset = Math.max(
      0,
      Math.round(
        rtl ? row_rect.right - exp_rect.right : exp_rect.left - row_rect.left
      )
    );
    const avail = row_rect.width - offset;
    const w = text_width(err, err.textContent?.trim() ?? "");
    set_prop(
      root,
      "--ds-choice-amount-err-inset",
      w <= avail - 2 ? `${offset}px` : "0px"
    );
  }

  let last_collapsed = 0;
  let last_expanded = 0;

  function sync_sizes() {
    const { collapsed, cap, row_w, remaining, needed } = metrics();
    if (row_w <= 0) return;
    if (collapsed > 0) {
      last_collapsed = collapsed;
      set_prop(expand, "--ds-choice-amount-collapsed", `${collapsed}px`);
    }
    const fits_row = remaining >= collapsed;
    const budget = fits_row ? remaining : row_w;
    const target = Math.min(Math.max(cap, needed), budget);
    const expanded = Math.max(collapsed, Math.floor(target));
    last_expanded = expanded;
    set_prop(expand, "--ds-choice-amount-expanded", `${expanded}px`);
  }

  function sync_state({ animate = false, force_wrap = false } = {}) {
    const was_wrapped = expand.hasAttribute("data-ds-wrapped");
    const active = radio.checked;
    if (!animate || reduced_motion() || (!active && was_wrapped))
      expand.removeAttribute("data-ds-animate");
    else expand.setAttribute("data-ds-animate", "");

    last_checked = active;
    const disabled = is_disabled();
    input.disabled = !active || disabled;
    if (!active) {
      expand.removeAttribute("data-ds-typing");
      expand.removeAttribute("data-ds-wrapped");
    }
    sync_sizes();
    if (
      expand.hasAttribute("data-ds-animate") &&
      last_collapsed === last_expanded &&
      is_invalid()
    )
      expand.removeAttribute("data-ds-animate");
    if (active && !disabled && (force_wrap || !input_focused()))
      check_blur_wrap();
    sync_error();
  }

  /** @param {boolean} on */
  function set_wrapped(on) {
    expand.removeAttribute("data-ds-animate");
    if (on) expand.setAttribute("data-ds-wrapped", "");
    else expand.removeAttribute("data-ds-wrapped");
    sync_sizes();
    sync_error();
  }

  function check_blur_wrap() {
    if (
      !radio.checked ||
      is_disabled() ||
      expand.hasAttribute("data-ds-animate")
    )
      return;
    const { collapsed, remaining, row_w, needed } = metrics();
    const fits_row = remaining >= collapsed;
    if (!fits_row || remaining >= row_w - 1) {
      if (expand.hasAttribute("data-ds-wrapped")) set_wrapped(false);
      return;
    }
    const wrapped = expand.hasAttribute("data-ds-wrapped");
    if (!wrapped) {
      if (input.scrollWidth > input.clientWidth + 1 || needed > remaining)
        set_wrapped(true);
    } else if (needed <= remaining) {
      set_wrapped(false);
      if (input.scrollWidth > input.clientWidth + 1) set_wrapped(true);
    }
  }

  let via_pointer = false;
  let pointer_on_expand = false;
  let last_checked = radio.checked;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let reset_timer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let pointer_timer;

  function clear_pointer() {
    clearTimeout(pointer_timer);
    pointer_timer = undefined;
    if (!via_pointer) return;
    via_pointer = false;
    pointer_on_expand = false;
    if (radio.checked && !is_disabled() && !input_focused()) {
      check_blur_wrap();
      sync_error();
    }
  }

  root.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || !e.isPrimary || !(e.target instanceof Node)) return;
      const chip_el =
        e.target instanceof Element
          ? e.target.closest(
              ".ds-choice-amount-chip, .ds-choice-amount-option, .ds-choice-amount-face"
            )
          : null;
      const target_radio =
        e.target instanceof HTMLInputElement && e.target.type === "radio"
          ? e.target
          : chip_el?.querySelector('input[type="radio"]');
      if (
        !(target_radio instanceof HTMLInputElement) ||
        target_radio.disabled ||
        is_disabled()
      )
        return;
      clearTimeout(pointer_timer);
      via_pointer = true;
      pointer_on_expand = face.contains(e.target);
    },
    { signal }
  );

  win?.addEventListener(
    "pointerup",
    () => {
      if (!via_pointer) return;
      clearTimeout(pointer_timer);
      pointer_timer = setTimeout(clear_pointer, 400);
    },
    { signal }
  );
  win?.addEventListener("pointercancel", clear_pointer, { signal });
  input.addEventListener(
    "focus",
    () => {
      clearTimeout(pointer_timer);
      via_pointer = false;
      pointer_on_expand = false;
    },
    { signal }
  );

  // clicking the currency prefix or pill padding focuses the input without
  // disturbing caret placement when clicking directly inside the input
  editor.addEventListener(
    "pointerdown",
    (e) => {
      if (
        e.button !== 0 ||
        !e.isPrimary ||
        e.target === input ||
        input.disabled
      )
        return;
      e.preventDefault();
      input.focus();
    },
    { signal }
  );

  root.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.type !== "radio")
        return;

      if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown"
      ) {
        via_pointer = false;
        pointer_on_expand = false;
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        via_pointer = false;
        if (!target.checked) {
          pointer_on_expand = target === radio && !is_disabled();
          target.click();
          return;
        }
        if (target === radio && !is_disabled()) {
          input.disabled = false;
          input.focus();
        }
        return;
      }

      if (e.key === " ") {
        via_pointer = false;
        if (target === radio) {
          e.preventDefault();
          if (!radio.checked) {
            pointer_on_expand = !is_disabled();
            radio.click();
            return;
          }
          if (!is_disabled()) {
            input.disabled = false;
            input.focus();
          }
        }
      }
    },
    { signal }
  );

  root.addEventListener(
    "change",
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.type !== "radio")
        return;
      const focus_input = pointer_on_expand && target === radio;
      const animate = via_pointer;
      via_pointer = false;
      pointer_on_expand = false;

      sync_state({ animate });
      if (focus_input && radio.checked && !is_disabled()) {
        input.disabled = false;
        input.focus();
      }
    },
    { signal }
  );

  // early typing immediately reveals the editor at full opacity and grows
  // within available row space for long numbers
  for (const type of /** @type {const} */ (["input", "compositionstart"]))
    input.addEventListener(
      type,
      () => {
        expand.setAttribute("data-ds-typing", "");
        if (!expand.hasAttribute("data-ds-wrapped")) {
          const prev = last_expanded;
          sync_sizes();
          if (last_expanded !== prev) expand.removeAttribute("data-ds-animate");
        }
        sync_error();
      },
      { signal }
    );

  input.addEventListener(
    "blur",
    () => {
      if (via_pointer && !pointer_on_expand) return;
      check_blur_wrap();
      sync_error();
    },
    { signal }
  );
  input.addEventListener("invalid", sync_error, { signal });

  expand.addEventListener(
    "transitionend",
    (e) => {
      if (
        e.target === expand &&
        (e.propertyName === "inline-size" ||
          e.propertyName === "width" ||
          (e.propertyName === "background-color" &&
            last_collapsed === last_expanded))
      ) {
        expand.removeAttribute("data-ds-animate");
        if (radio.checked && !is_disabled() && !input_focused())
          check_blur_wrap();
        sync_error();
      }
    },
    { signal }
  );

  // form reset fires before controls revert, so sync on the next tick;
  // pageshow covers bfcache restore
  const form = root.closest("form");
  form?.addEventListener(
    "reset",
    () => {
      expand.removeAttribute("data-ds-animate");
      clearTimeout(reset_timer);
      reset_timer = setTimeout(() =>
        sync_state({ animate: false, force_wrap: true })
      );
    },
    { signal }
  );
  win?.addEventListener(
    "pageshow",
    () => sync_state({ animate: false, force_wrap: true }),
    { signal }
  );

  // keep measurements and error alignment accurate on resize, zoom, font load
  // and controlled framework updates (without animating); defer resize sync to
  // the next frame so width updates never trigger a ResizeObserver loop
  /** @type {number | undefined} */
  let resize_raf;
  const resize = new ResizeObserver(() => {
    if (resize_raf !== undefined) win?.cancelAnimationFrame(resize_raf);
    resize_raf = win?.requestAnimationFrame(() => {
      resize_raf = undefined;
      if (signal.aborted) return;
      expand.removeAttribute("data-ds-animate");
      sync_sizes();
      if (radio.checked && !is_disabled() && !input_focused())
        check_blur_wrap();
      sync_error();
    });
  });
  resize.observe(row);

  const observer = new MutationObserver(() => {
    const now_checked = radio.checked;
    if (now_checked !== last_checked) {
      last_checked = now_checked;
      sync_state({ animate: false });
    } else {
      const disabled = is_disabled();
      const want_disabled = !radio.checked || disabled;
      if (input.disabled !== want_disabled) input.disabled = want_disabled;
      sync_sizes();
      if (radio.checked && !disabled && !input_focused()) check_blur_wrap();
      sync_error();
    }
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["checked", "disabled", "aria-invalid", "value"],
  });

  root.ownerDocument.fonts?.ready.then(() => {
    if (!signal.aborted) {
      sync_sizes();
      if (radio.checked && !is_disabled() && !input_focused())
        check_blur_wrap();
      sync_error();
    }
  });

  function sync_external() {
    const active = radio.checked;
    if (active !== last_checked) {
      sync_state({ animate: false });
      return;
    }
    const disabled = is_disabled();
    const want_disabled = !active || disabled;
    if (input.disabled !== want_disabled) input.disabled = want_disabled;
    sync_sizes();
    if (active && !disabled && !input_focused()) check_blur_wrap();
    sync_error();
  }

  instances.set(root, sync_external);
  sync_state({ animate: false, force_wrap: true });

  return () => {
    instances.delete(root);
    clearTimeout(reset_timer);
    clearTimeout(pointer_timer);
    if (resize_raf !== undefined) win?.cancelAnimationFrame(resize_raf);
    resize.disconnect();
    observer.disconnect();
    ctl.abort();
  };
}
