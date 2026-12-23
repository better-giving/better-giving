// a donor's page opens from two lists, and its trail names the one it was opened from. the Subscribers
// list's links carry this state; a page opened from All donors, or by its address, has none.

export const FROM_SUBSCRIBERS = { from: 'subscribers' } as const;

export function fromSubscribers(state: unknown): boolean {
	return (
		typeof state === 'object' &&
		state !== null &&
		'from' in state &&
		state.from === FROM_SUBSCRIBERS.from
	);
}
