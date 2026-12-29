// the types an importer of `@better-giving/operator/registry/styles/image-cropper-css.js` reads, in
// place of ../registry/styles/image-cropper-css.js (the "types" condition in package.json
// `exports`), for ./sortable-list-css.d.ts's reason.

/**
 * draws the cropper into the empty `.ds-image-cropper` in `root`, and returns the cleanup to run as
 * the dialog closes. the `[data-ds-apply]` button in `root` is disabled until `src` has loaded, and
 * a press on it hands `on_crop` the cut at the size of the source's own pixels.
 */
export function image_cropper(
	root: HTMLElement,
	options: {
		readonly src: string;
		/** width over height of the cut. */
		readonly aspect: number;
		/** shows the cut as a circle; what `on_crop` is handed is a square. */
		readonly round?: boolean;
		readonly on_crop: (canvas: HTMLCanvasElement) => void;
	}
): () => void;
