# month-bars-css

Registry item `month-bars-css` (files: `styles/month-bars-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `month-bars` item for a page that has only `variables`. Each bar's tip is a `tooltip-css` tip: add the `tooltip-css` item too, which a page opts into, so this item does not bring it.

## Markup contract

Import `styles/variables.css`, `styles/tooltip-css.css` and `styles/month-bars-css.css`, and load `styles/tooltip-css.js` once (see the `tooltip-css` note).

```html
<div class="ds-month-bars">
  <ol class="ds-month-bars-plot" aria-label="Gifts by month">
    <li class="ds-month-bars-period">
      <button type="button" class="ds-month-bars-hit" aria-label="Jan: $1,240" data-ds-tip="tip-jan" data-ds-tip-press="open">
        <span class="ds-month-bars-bar" style="--ds-bar: 100%"></span>
      </button>
      <div id="tip-jan" class="ds-tip" popover="manual" role="tooltip" aria-hidden="true">Jan: $1,240</div>
    </li>
    <li class="ds-month-bars-period" data-empty>
      <button type="button" class="ds-month-bars-hit" aria-label="Feb: —" data-ds-tip="tip-feb" data-ds-tip-press="open"></button>
      <div id="tip-feb" class="ds-tip" popover="manual" role="tooltip" aria-hidden="true">Feb: —</div>
    </li>
    <!-- … one item per period … -->
    <li class="ds-month-bars-period">
      <button type="button" class="ds-month-bars-hit" aria-label="Dec: $310" data-ds-tip="tip-dec" data-ds-tip-press="open">
        <span class="ds-month-bars-bar" data-unfinished style="--ds-bar: 25%"></span>
      </button>
      <div id="tip-dec" class="ds-tip" popover="manual" role="tooltip" aria-hidden="true">Dec: $310</div>
    </li>
  </ol>
  <div class="ds-month-bars-axis" aria-hidden="true">
    <span>Jan</span>
    <span data-now>Dec</span>
  </div>
</div>
```

- `ds-month-bars`: the root, a grid with 8px between the plot and the axis. It sets no margin.
- `ds-month-bars-plot`: the `<ol>`, 160px high, the periods side by side 4px apart and sharing its width; give it an `aria-label` that says what the bars count.
- `ds-month-bars-period`: one `<li>` per period. With `data-empty` (a value that is not known, or 0) it draws a 2px `--gray-6` line on the axis in place of a bar.
- `ds-month-bars-hit`: the `<button type="button">` filling the column, named by the period's text in `aria-label`, and naming its tip by `data-ds-tip`: the tip repeats the name, so the tip is `aria-hidden="true"` and the button carries no `aria-describedby`, as the `tooltip-css` note asks. It only informs, so it carries `data-ds-tip-press="open"`: a press opens the tip, which is how a touch reader gets it. Focus draws a 2px `--ring` outline 2px out.
- `ds-month-bars-bar`: the bar, inside the button; leave it out for an empty period. `--accent-5` under a 3px `--accent-9` top edge, top corners 2px. Its height is `--ds-bar`, the period's value over the largest value as a percentage, which the page computes. `data-unfinished` draws the period still running: an `--accent-3` fill and a 1.5px dashed `--accent-9` edge with no bottom edge.
- `ds-month-bars-axis`: the first and the last period's labels, `text-xs` in `--gray-11`, at the two ends; `aria-hidden="true"`. `data-now` on the last label, when its period is unfinished, draws it in `--accent-11`. With one period, write its label once.
- The text of a period: `"Jan: $1,240"`, and `"Feb: —"` for a value that is not known. The React item writes the same.
- `ds-tip`: a `tooltip-css` tip, one per bar, `popover="manual"`; it sits beside its button, and the top layer keeps it clear of the plot.

### States

- Empty (`data-empty`): no bar, the 2px axis line, the name with "—" (or the zero figure).
- Unfinished: `data-unfinished` on the bar; `data-now` on the last axis label.

## Accessibility

- A list of named buttons: a screen reader hears how many periods there are and each one's text; Tab reaches every bar and shows its tip, and so does a press.
- Under forced colours the bars are `Canvas` with a `Highlight` edge and a 1px `Highlight` outline; the unfinished one keeps its dashed edge and the empty line is `GrayText`.

## Theming

Reads only scale steps and `--ring` from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step and the type size Tailwind owns are declared on the class under `--ds-` names with the same values; the sizes are in rem, so the chart follows the reader's browser font size. They are `calc(… * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `MonthBars` in light and dark, in the default and the example themes, and under forced colours.
