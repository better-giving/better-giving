// the types an importer of `@better-giving/operator/registry/styles/sortable-list-css.js` reads, in
// place of ../registry/styles/sortable-list-css.js (the "types" condition in package.json
// `exports`). the copied script indexes its rows without narrowing, which the repo's
// `noUncheckedIndexedAccess` refuses, and a registry copy is never edited (`pnpm design:check`).

/**
 * binds the rows of a `.ds-sortable` root for reordering, and returns what takes the listeners off.
 * `on_move` is handed the two positions, counted from 0, and the caller renders the new order.
 */
export function sortable_list(
	root: HTMLElement,
	on_move?: (from: number, to: number) => void
): () => void;
