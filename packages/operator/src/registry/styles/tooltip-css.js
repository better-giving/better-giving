// tooltip-css: opens and closes the `.ds-tip` popovers of tooltip-css.css. no
// dependency; load it once, as <script type="module" src="tooltip-css.js">.
// a control opens the tip its aria-describedby or data-ds-tip names: on
// mouseenter and keyboard focus, shut on mouseleave, blur, a press and Escape,
// and when the control leaves the page, is disabled or hidden. on a control
// with data-ds-tip-press="open" a press opens the tip instead, and the next
// press, there or elsewhere, closes it. Escape on a tip that focus or a press
// opened closes the tip alone, and the next one closes the dialog around it.
// the browser's anchor positioning places the tip; where it has
// none, the script places it from the control's box.
const anchored = CSS.supports("position-area", "block-end");
let open = null;
// the control last pressed: its tip stays shut until the pointer or focus
// leaves it, or a press opens it again
let pressed = null;
// the last press came from a finger
let touch = false;

// a control names its tip in aria-describedby; one whose aria-label already
// says the same words names it in data-ds-tip instead, since a description
// that repeats the name is read twice even from a hidden tip
function tip_of(el) {
  if (!(el instanceof Element)) return null;
  const ids = `${el.getAttribute("aria-describedby") ?? ""} ${el.getAttribute("data-ds-tip") ?? ""}`;
  for (const id of ids.split(/\s+/)) {
    const tip = id ? document.getElementById(id) : null;
    if (tip?.classList.contains("ds-tip")) return tip;
  }
  return null;
}

// a press lands on the control or on something inside it, such as its icon
function control_of(node) {
  for (let el = node; el instanceof Element; el = el.parentElement)
    if (tip_of(el)) return el;
  return null;
}

// a control that only informs opts in to a press that opens its tip
const informs = (el) => el.getAttribute("data-ds-tip-press") === "open";

// one anchor name per tip, counted, so no two tips share one whatever their
// ids. it is added to the control's own anchor-name, never in place of it,
// and stays on the control after the tip closes, so the tip fades out where
// it stood; it moves when the tip opens on another control
let count = 0;
const names = new WeakMap();
// tip -> the control holding its name
const owners = new WeakMap();
// control -> its own inline and computed anchor-name, and the tip names it holds
const held = new WeakMap();
function write(el) {
  const { inline, own, tips } = held.get(el);
  if (!tips.size) {
    el.style.setProperty("anchor-name", inline);
    held.delete(el);
    return;
  }
  const list = [...tips].join(", ");
  el.style.setProperty(
    "anchor-name",
    own === "none" ? list : `${own}, ${list}`
  );
}
function anchor(el, tip) {
  const owner = owners.get(tip);
  if (owner === el) return;
  let name = names.get(tip);
  if (!name) {
    name = `--ds-tip-${++count}`;
    names.set(tip, name);
  }
  if (owner) {
    held.get(owner).tips.delete(name);
    write(owner);
  }
  if (!held.has(el))
    held.set(el, {
      inline: el.style.getPropertyValue("anchor-name"),
      own: getComputedStyle(el).getPropertyValue("anchor-name") || "none",
      tips: new Set(),
    });
  held.get(el).tips.add(name);
  write(el);
  tip.style.setProperty("position-anchor", name);
  owners.set(tip, el);
}

function place({ el, tip }) {
  const a = el.getBoundingClientRect();
  const cs = getComputedStyle(tip);
  if (!anchored) {
    const gap = parseFloat(cs.marginBlockStart);
    const edge = parseFloat(cs.marginInlineStart);
    const view = document.documentElement;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const above =
      a.bottom + gap + h > view.clientHeight && a.top - gap - h >= 0;
    const left = Math.min(
      a.left + a.width / 2 - w / 2,
      view.clientWidth - w - edge
    );
    // the margins stay, so each offset is the box's edge less its margin
    tip.style.setProperty("position-area", "none");
    tip.style.left = `${Math.max(edge, left) - edge}px`;
    tip.style.top = `${above ? a.top - 2 * gap - h : a.bottom}px`;
  }
  // the arrow points at the control's middle, measured on the tip as it
  // rests: the box is read mid-scale while it fades in, so the scale about
  // its origin is taken back out
  const scale = cs.scale === "none" ? 1 : parseFloat(cs.scale);
  const r = tip.getBoundingClientRect();
  const left = r.left - parseFloat(cs.transformOrigin) * (1 - scale);
  const mid = a.left + a.width / 2;
  tip.dataset.side = r.top < a.top ? "above" : "below";
  tip.style.setProperty(
    "--ds-tip-center",
    `${
      (cs.direction === "rtl" ? left + tip.offsetWidth - mid : mid - left) -
      parseFloat(cs.borderInlineStartWidth)
    }px`
  );
}

// a control that goes away fires no mouseleave, and no blur in every engine:
// while a tip is open any change to the page checks that its control is
// still there, enabled and drawn
const gone = new MutationObserver(() => {
  const el = open?.el;
  if (
    el &&
    (!el.isConnected || el.matches(":disabled") || !el.getClientRects().length)
  )
    hide();
});
// without anchor positioning the tip, in the top layer, would follow its
// control under whatever box scrolled it out of sight: it closes instead.
// the observer's root is the viewport cut by every clipping ancestor
const seen = anchored
  ? null
  : new IntersectionObserver((entries) => {
      for (const e of entries)
        if (e.target === open?.el && !e.isIntersecting) hide();
    });

function watch(el) {
  gone.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden", "disabled"],
  });
  seen?.disconnect();
  seen?.observe(el);
}

function hide() {
  if (!open) return;
  const { tip } = open;
  open = null;
  gone.disconnect();
  seen?.disconnect();
  if (tip.matches(":popover-open")) tip.hidePopover();
}

// a tip several controls share moves to the one that opens it, without
// closing in between
function show(el) {
  const tip = tip_of(el);
  if (!tip || el === pressed || open?.el === el) return;
  if (open && open.tip !== tip) hide();
  if (anchored) anchor(el, tip);
  if (!tip.matches(":popover-open")) tip.showPopover();
  open = { el, tip };
  watch(el);
  place(open);
}

function press(el) {
  // the first press opens the tip, or keeps the one hover or focus opened
  if (informs(el) && !(open?.el === el && open.kept)) {
    pressed = null;
    show(el);
    open.kept = true;
    open.touch = touch;
    return;
  }
  pressed = el;
  if (open?.el === el) hide();
}

// mouseenter, mouseleave, focus and blur do not bubble; the capture phase
// still reaches the document, so one listener serves every control
const on = (type, fn) => document.addEventListener(type, fn, true);
on("mouseenter", (e) => show(e.target));
// keyboard focus only, as the React tip: a click's focus must not pop the tip
// open. focus a closed dialog hands back counts as keyboard focus once the
// keyboard has been used, so it can open the tip
on("focus", (e) => {
  if (!e.target.matches(":focus-visible")) return;
  show(e.target);
  if (open?.el === e.target) open.focused = true;
});
for (const type of ["mouseleave", "blur"])
  on(type, (e) => {
    if (pressed === e.target) pressed = null;
    if (open?.el !== e.target) return;
    // a mouse resting elsewhere on a touch laptop: the browser reports it as
    // leaving the control a finger just tapped
    if (type === "blur" || !open.touch) hide();
  });
// pointerdown comes before the focus and the touch tap's mouseenter, so a
// press never flashes the tip open; click is the press from the keyboard. a
// control that informs waits for the click, so a tap counts once and a swipe
// that starts on it opens nothing
on("pointerdown", (e) => {
  touch = e.pointerType === "touch";
  // not left to blur: a tapped button takes no focus in safari
  if (open && informs(open.el) && !open.el.contains(e.target)) hide();
  const el = control_of(e.target);
  if (!el) return;
  if (informs(el)) pressed = el;
  else press(el);
});
on("click", (e) => {
  const el = control_of(e.target);
  if (el) press(el);
});
on("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing || !open) return;
  // a key left alone also closes the dialog around the control. a tip only
  // hover opened leaves it, so a mouse user's one Escape closes the dialog
  if (open.focused || open.kept) e.preventDefault();
  hide();
});
// the tip follows its control: re-placed as the page scrolls or resizes
for (const type of ["scroll", "resize"])
  window.addEventListener(type, () => open && place(open), true);
