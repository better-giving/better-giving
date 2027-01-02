export const REVIEW_STATES = ['waiting', 'expired', 'declined', 'live', 'ended'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
export const SUPPORTER_PAGE_STATUS_WORDS = {
	waiting: 'Waiting',
	expired: 'Request expired',
	declined: 'Declined',
	live: 'Live',
	ended: 'Ended'
} as const satisfies Record<ReviewState, string>;
