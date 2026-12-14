/** one value a filter can take: `value` is what the URL carries (lowercase,
 *  no comma), `label` what the list, the chip and the name read. */
export type FilterOption<K extends string = string> = {
  value: K;
  label: string;
};

/** a filter's current state, for `filter_chips`. */
export type FilterGroup<
  G extends string = string,
  K extends string = string,
> = {
  /** the URL key and the chip's `group`: "status". */
  group: G;
  /** the column's name: "Status". the first chip reads "Status: …". */
  label: string;
  options: readonly FilterOption<K>[];
  selected: readonly K[];
  /** the selection with no filter applied; `[]` is no filter at all, every
   *  value shown. */
  default_sel: readonly K[];
  /** the chip and the name for every value: "All statuses". */
  all_label: string;
};

/** a removable chip of an active filter. */
export type FilterChip<G extends string = string> = {
  group: G;
  /** the value its × removes; `null` on a collapsed or All chip, which resets
   *  its whole group. */
  value: string | null;
  label: string;
  /** "Status:", on the first chip of each group. */
  prefix?: string;
  /** what the × is named for: "Remove filter: {name}". */
  name: string;
};

/** a group with this many values or more collapses to one chip. */
export const COLLAPSE_AT = 4;

/** the values of `options` that `set` holds, in option order, each once. */
const in_order = <K extends string>(
  options: readonly FilterOption<K>[],
  set: ReadonlySet<string>
): K[] => options.map((o) => o.value).filter((v) => set.has(v));

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** an empty selection is the default; with an empty default every value is
 *  already shown, so the full set is the default too. */
const settle = <K extends string>(
  sel: K[],
  options: readonly FilterOption<K>[],
  default_sel: readonly K[]
): K[] => {
  if (sel.length === 0) return [...default_sel];
  if (default_sel.length === 0 && sel.length === options.length) return [];
  return sel;
};

/** a URL value (`"pending,failed"`) as a selection: each value trimmed and
 *  lowercased, unknown ones dropped, each once, in option order. `all` is every
 *  option; nothing left is the default. */
export function parse_filter<K extends string>(
  raw: string | null | undefined,
  options: readonly FilterOption<K>[],
  default_sel: readonly K[]
): K[] {
  const named = new Set(
    (raw ?? "").split(",").map((v) => v.trim().toLowerCase())
  );
  const sel = named.has("all")
    ? options.map((o) => o.value)
    : in_order(options, named);
  return settle(sel, options, default_sel);
}

/** a selection as its URL value: `null` for the default (leave the key out),
 *  `"all"` for every option, otherwise a comma list in option order. */
export function filter_param<K extends string>(
  selected: readonly K[],
  options: readonly FilterOption<K>[],
  default_sel: readonly K[]
): string | null {
  const sel = in_order(options, new Set(selected));
  if (sel.length === 0 || same(sel, in_order(options, new Set(default_sel))))
    return null;
  if (sel.length === options.length)
    return default_sel.length === 0 ? null : "all";
  return sel.join(",");
}

/** a row ticked (`next`) or unticked: in option order, and unticking the last
 *  value returns to the default, so the table is never empty by accident. */
export function toggle_value<K extends string>(
  selected: readonly K[],
  value: K,
  next: boolean,
  options: readonly FilterOption<K>[],
  default_sel: readonly K[]
): K[] {
  const set = new Set<string>(selected);
  if (next) set.add(value);
  else set.delete(value);
  return settle(in_order(options, set), options, default_sel);
}

/** the top row: every value, or the default when every value is already on. */
export function select_all<K extends string>(
  selected: readonly K[],
  options: readonly FilterOption<K>[],
  default_sel: readonly K[]
): K[] {
  const sel = in_order(options, new Set(selected));
  const full =
    sel.length === options.length ||
    (default_sel.length === 0 && sel.length === 0);
  return full
    ? [...default_sel]
    : settle(
        options.map((o) => o.value),
        options,
        default_sel
      );
}

/** the group after its chip's ×: the value gone, or with `null` (a collapsed
 *  or All chip) the whole group reset; an emptied group is the default. */
export function without_value<K extends string>(
  selected: readonly K[],
  value: string | null,
  default_sel: readonly K[]
): K[] {
  const next = value === null ? [] : selected.filter((v) => v !== value);
  return next.length ? next : [...default_sel];
}

/** a filter control's accessible name: "Status filter: Pending, Failed". up
 *  to two values by label, then "{n} selected"; none or every value reads
 *  `all_label`. */
export function filter_name<K extends string>(
  label: string,
  selected: readonly K[],
  options: readonly FilterOption<K>[],
  all_label: string
): string {
  const sel = options.filter((o) => selected.includes(o.value));
  const shown =
    sel.length === 0 || sel.length === options.length
      ? all_label
      : sel.length > 2
        ? `${sel.length} selected`
        : sel.map((o) => o.label).join(", ");
  return `${label} filter: ${shown}`;
}

function group_chips<G extends string>(g: FilterGroup<G>): FilterChip<G>[] {
  const prefix = `${g.label}:`;
  const sel = g.options.filter((o) => g.selected.includes(o.value));
  const whole = (label: string): FilterChip<G>[] => [
    { group: g.group, value: null, label, prefix, name: `${prefix} ${label}` },
  ];
  if (sel.length === g.options.length) return whole(g.all_label);
  if (sel.length >= COLLAPSE_AT) return whole(`${sel.length} selected`);
  return sel.map((o, i) => ({
    group: g.group,
    value: o.value,
    label: o.label,
    prefix: i === 0 ? prefix : undefined,
    name: o.label,
  }));
}

/** the removable chips of the active filters, group by group in the order
 *  given; none for a group on its default. a group off its default lists every
 *  value it holds, a default one included, so every ticked value is visible. */
export function filter_chips<G extends string>(
  groups: readonly FilterGroup<G>[]
): FilterChip<G>[] {
  return groups.flatMap((g) =>
    filter_param(g.selected, g.options, g.default_sel) === null
      ? []
      : group_chips(g)
  );
}
