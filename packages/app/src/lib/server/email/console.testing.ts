import { format } from 'node:util';
import { onTestFinished, vi } from 'vitest';

/** every line the test writes to the console, by whichever method, as node prints it. */
export function consoleLines(): { readonly method: string; readonly line: string }[] {
	const lines: { method: string; line: string }[] = [];
	const sink = console as unknown as Record<string, (...args: unknown[]) => void>;
	for (const method of Object.keys(sink)) {
		if (typeof sink[method] !== 'function') continue;
		const spy = vi.spyOn(sink, method).mockImplementation((...args) => {
			lines.push({ method, line: format(...args) });
		});
		onTestFinished(() => spy.mockRestore());
	}
	return lines;
}
