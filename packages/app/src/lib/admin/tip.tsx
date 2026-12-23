import type { ReactNode } from 'react';

/** tooltip-css: a tip beside its control, named by that control. a screen drawing one calls `useTips`. */
export function Tip({
	id,
	hidden,
	children
}: {
	id: string;
	hidden?: true | undefined;
	children: ReactNode;
}) {
	return (
		<span id={id} className="ds-tip" popover="manual" role="tooltip" aria-hidden={hidden}>
			{children}
		</span>
	);
}
