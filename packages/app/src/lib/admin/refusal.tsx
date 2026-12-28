import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import type { ReactNode } from 'react';

/**
 * why a press did not land, beside it. the region is there before it speaks, so the
 * words are announced as they arrive, and it is empty until there are any.
 */
export function Refusal({
	id,
	className,
	children
}: {
	/** what the press is described by, where nothing around this carries an id for it. */
	readonly id?: string | undefined;
	readonly className?: string | undefined;
	readonly children: string | null | undefined;
}) {
	return (
		<p className={className} id={id} role="alert">
			{children ? (
				<StatusWord register="momentary" blocked mark="circle-alert">
					{children}
				</StatusWord>
			) : null}
		</p>
	);
}

/**
 * a press on a page and, right over it, why the last one did not land, or why it is held. a
 * dialog's press takes `Dialog`'s own `refusal` instead
 * (packages/operator/src/components/shell/Dialog.jsx).
 */
export function PressAnswer({
	id,
	refusal,
	children
}: {
	/** what the press is described by while a line stands over it. */
	readonly id: string;
	/** a refusal, which announces itself, or the reason a press is held, or nothing. */
	readonly refusal: ReactNode;
	readonly children: ReactNode;
}) {
	return (
		<div className="adm-pressanswer">
			{refusal ? <div id={id}>{refusal}</div> : null}
			{children}
		</div>
	);
}
