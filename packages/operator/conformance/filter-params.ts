// fails the type check when ../src/registry-types/filter-params.d.ts and the copied helper stop
// describing the same module: each export of one must be assignable to the other. it is outside
// src/ so ../tsconfig.json and ../tsconfig.specs.json, which exclude the copy, never reach it;
// ../tsconfig.registry.json does.
import type * as real from '../src/registry/helpers/filter-params';
import type * as shim from '../src/registry-types/filter-params';

type Both<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const same = <T extends true>() => undefined as unknown as T;

export const conforms = [
	same<Both<real.FilterOption, shim.FilterOption>>(),
	same<Both<real.FilterGroup, shim.FilterGroup>>(),
	same<Both<real.FilterChip, shim.FilterChip>>(),
	same<Both<typeof real.COLLAPSE_AT, typeof shim.COLLAPSE_AT>>(),
	same<Both<typeof real.parse_filter, typeof shim.parse_filter>>(),
	same<Both<typeof real.filter_param, typeof shim.filter_param>>(),
	same<Both<typeof real.toggle_value, typeof shim.toggle_value>>(),
	same<Both<typeof real.select_all, typeof shim.select_all>>(),
	same<Both<typeof real.without_value, typeof shim.without_value>>(),
	same<Both<typeof real.filter_name, typeof shim.filter_name>>(),
	same<Both<typeof real.filter_chips, typeof shim.filter_chips>>()
];

// a new export on the copy is a new line above; this one fails until it has been added.
type Missing = Exclude<keyof typeof real, keyof typeof shim>;
export const nothingMissing = same<[Missing] extends [never] ? true : false>();
