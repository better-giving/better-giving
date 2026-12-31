import { useFetcher } from 'react-router';
import type { AdminActionData } from './use-admin-form';

export function useReviewAction() {
	const fetcher = useFetcher<AdminActionData>();
	return {
		pending: fetcher.state !== 'idle',
		answer: fetcher.data,
		submit: (body: FormData) => fetcher.submit(body, { method: 'post', preventScrollReset: true })
	};
}
