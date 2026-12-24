import { onTestFinished } from 'vitest';

/**
 * the platform's popover, which happy-dom has none of: `showPopover` and `hidePopover` mark the
 * tip the way the browser's top layer would, and `:popover-open` answers from that mark.
 */
export function popoverLayer() {
	const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
	const matches = Element.prototype.matches;
	proto.showPopover = function (this: HTMLElement) {
		this.setAttribute('data-popover-open', '');
	};
	proto.hidePopover = function (this: HTMLElement) {
		this.removeAttribute('data-popover-open');
	};
	Element.prototype.matches = function (this: Element, selector: string) {
		return selector === ':popover-open'
			? this.hasAttribute('data-popover-open')
			: matches.call(this, selector);
	} as typeof Element.prototype.matches;
	onTestFinished(() => {
		Reflect.deleteProperty(proto, 'showPopover');
		Reflect.deleteProperty(proto, 'hidePopover');
		Element.prototype.matches = matches;
	});
}
