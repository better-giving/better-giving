import { useEffect } from 'react';

// the registry script listens on the document and calls showPopover on focus and hover.
export function useTips() {
	useEffect(() => {
		if ('showPopover' in HTMLElement.prototype) {
			import('@better-giving/operator/registry/styles/tooltip-css.js').catch(() => {});
		}
	}, []);
}
