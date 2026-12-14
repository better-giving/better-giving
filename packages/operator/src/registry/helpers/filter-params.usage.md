# filter-params

Registry item `filter-params` (file: `helpers/filter-params.ts`). Pure functions with no registry item and no npm package under them: no React, no router.

A table's column filters live in the URL, so a filtered view can be linked, reloaded and paged. The rules for reading and writing them are the same in every app, so a link made in one reads the same in another. This file holds those rules. The router glue differs by framework and stays in the app (the `column-filter` note has a recipe).

## The URL

- A filter is one search key holding a comma list: `?status=pending,failed&method=card,cash`.
- A filter on its default is left out of the URL.
- `all` means every value: `?status=all`.
- Values are lowercase and hold no comma. A link someone typed by hand still reads: each value is trimmed and lowercased, a value no option has is dropped, a repeat counts once, the order is the options' order, and nothing left is the default.

## API

```ts
import {
  filter_chips, filter_name, filter_param, parse_filter,
  select_all, toggle_value, without_value,
} from "./helpers/filter-params";

const STATUS = [
  { value: "paid", label: "Paid" },
  { value: "pending", label: "Awaiting payment" },
  { value: "failed", label: "Failed" },
] as const;
type Status = (typeof STATUS)[number]["value"];
const STATUS_DEFAULT: Status[] = ["paid"];
```

Each function takes the options and the default, so one set of functions serves every filter. Every selection it returns is a new array, in option order.

- `parse_filter(raw, options, default_sel)`: a URL value (`string | null`) as a selection. `"all"` anywhere in the list is every option.
- `filter_param(selected, options, default_sel)`: a selection as its URL value: `null` for the default (delete the key), `"all"` for every option, otherwise a comma list.
- `toggle_value(selected, value, next, options, default_sel)`: a row ticked (`next` true) or unticked. Unticking the last value returns to the default, so the table is never empty by accident.
- `select_all(selected, options, default_sel)`: the list's top row. It selects every value, or returns to the default when every value is already on.
- `without_value(selected, value, default_sel)`: a chip's ×. It drops `value`, or with `null` (an All or collapsed chip) resets the group. An emptied group is the default.
- `filter_chips(groups)`: the chips for `FilterChips`, from `{ group, label, options, selected, default_sel, all_label }` per filter, in the order given. The rules are in the `filter-chips` note.
- `filter_name(label, selected, options, all_label)`: a filter control's accessible name, `"Status filter: Awaiting payment, Failed"`. It lists up to two values by label, then `"{n} selected"`, and reads `all_label` for every value or none.
- `COLLAPSE_AT`: `4`. A group with this many values or more is one chip.

Types: `FilterOption` (`{ value, label }`), `FilterGroup` and `FilterChip`.

## Two kinds of default

- **One value or a few** (Status shows `paid` until someone asks for more). Every value is `"all"` in the URL and one All chip. The list's top row is mixed over a partial set.
- **No filter** (`[]`: Method shows every method). Every value is the same as no filter, so it is `[]` again: no key in the URL, no chip, and `filter_param` never writes `"all"`. The list's top row is ticked only while nothing else is.

## Reading and writing the search

The pure part of the router recipe. Build the next search from the current one, and drop the page cursor, since a new filter starts the list again:

```ts
const status = parse_filter(search.get("status"), STATUS, STATUS_DEFAULT);

function with_status(search: URLSearchParams, next: Status[]) {
  const out = new URLSearchParams(search);
  const v = filter_param(next, STATUS, STATUS_DEFAULT);
  if (v === null) out.delete("status");
  else out.set("status", v);
  out.delete("cursor");
  return out;
}

// a tick in the list
with_status(search, toggle_value(status, "failed", true, STATUS, STATUS_DEFAULT));
```

The server reads the same key through the same `parse_filter`, so an unknown or hand-typed value never reaches a query. Load more copies the current search and adds `cursor`, so the filters stay.
