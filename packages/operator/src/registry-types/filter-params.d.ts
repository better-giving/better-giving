// the types an importer of `@better-giving/operator/registry/helpers/filter-params` reads, in place
// of ../registry/helpers/filter-params.ts (the "types" condition in package.json `exports`).
// the copied helper's `group_chips` writes `prefix: undefined` into a `prefix?: string`, which the
// repo's `exactOptionalPropertyTypes` refuses, and a registry copy is never edited
// (`pnpm design:check`). this declaration is that file's surface with the one optional property
// widened to `string | undefined`.
//
// ../../conformance/filter-params.ts fails `pnpm check` when this file and the copy disagree.

export type FilterOption<K extends string = string> = {
	value: K;
	label: string;
};

export type FilterGroup<G extends string = string, K extends string = string> = {
	group: G;
	label: string;
	options: readonly FilterOption<K>[];
	selected: readonly K[];
	default_sel: readonly K[];
	all_label: string;
};

export type FilterChip<G extends string = string> = {
	group: G;
	value: string | null;
	label: string;
	prefix?: string | undefined;
	name: string;
};

export const COLLAPSE_AT: 4;

export function parse_filter<K extends string>(
	raw: string | null | undefined,
	options: readonly FilterOption<K>[],
	default_sel: readonly K[]
): K[];

export function filter_param<K extends string>(
	selected: readonly K[],
	options: readonly FilterOption<K>[],
	default_sel: readonly K[]
): string | null;

export function toggle_value<K extends string>(
	selected: readonly K[],
	value: K,
	next: boolean,
	options: readonly FilterOption<K>[],
	default_sel: readonly K[]
): K[];

export function select_all<K extends string>(
	selected: readonly K[],
	options: readonly FilterOption<K>[],
	default_sel: readonly K[]
): K[];

export function without_value<K extends string>(
	selected: readonly K[],
	value: string | null,
	default_sel: readonly K[]
): K[];

export function filter_name<K extends string>(
	label: string,
	selected: readonly K[],
	options: readonly FilterOption<K>[],
	all_label: string
): string;

export function filter_chips<G extends string>(groups: readonly FilterGroup<G>[]): FilterChip<G>[];
