// the types an importer of `@better-giving/operator/registry/styles/choice-amount-css.js` reads,
// in place of ../registry/styles/choice-amount-css.js (the "types" condition in package.json
// `exports`). a registry copy is never edited (`pnpm design:check`).

/**
 * wires intrinsic width measurement, synchronous focus on pointer/Space/Enter activation,
 * non-trapping arrow-key radio navigation, early typing reveal, oversized-value blur wrap, and
 * inline-start error alignment on a `.ds-choice-amount` fieldset. returns a cleanup function.
 */
export function choice_amount(root: HTMLElement): () => void;

/**
 * re-syncs disabled state, width, blur-wrap state, and error offset for a mounted
 * `.ds-choice-amount` root after controlled framework updates to `input.value`, `radio.checked`,
 * or error state.
 */
export function sync_choice_amount(root: HTMLElement): void;
