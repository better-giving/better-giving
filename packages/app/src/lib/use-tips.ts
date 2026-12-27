import { useEffect } from 'react';

// the registry script listens on the document and opens a tip on hover, on keyboard focus, and on a
// press of a control marked `data-ds-tip-press="open"`.
export function useTips() {
	useEffect(() => {
		if ('showPopover' in HTMLElement.prototype) {
			import('@better-giving/operator/registry/styles/tooltip-css.js').catch(() => {});
		}
	}, []);
}
