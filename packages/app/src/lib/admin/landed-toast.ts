import { useToast } from '@better-giving/operator/components/status/Toasts';
import { useEffect, useRef } from 'react';

/**
 * a toast for a press that landed, shown once for each `reading` that reports it.
 *
 * `reading` is the object the report came in: the screen's loader data or the flash in it, or an
 * action's answer. two equal saves are two objects, so the second is told as the first was, and a
 * render that brings the same object again tells nothing.
 *
 * `text` is null for a reading with nothing to tell.
 */
export function useLandedToast(reading: unknown, text: string | null): void {
	const show = useToast();
	const told = useRef<unknown>(null);
	useEffect(() => {
		if (text === null || told.current === reading) return;
		told.current = reading;
		show(text);
	}, [reading, text, show]);
}
