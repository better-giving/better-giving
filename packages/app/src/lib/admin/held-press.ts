import type { MouseEvent } from 'react';

/**
 * a press the page already knows can't work. it is held with `aria-disabled` rather than
 * `disabled`, so it still takes the focus, and it is described by the line beside it that says why.
 */
export const heldFor = (reasonId: string) => ({
	'aria-disabled': true as const,
	'aria-describedby': reasonId,
	onClick: (event: MouseEvent<HTMLElement>) => event.preventDefault()
});
