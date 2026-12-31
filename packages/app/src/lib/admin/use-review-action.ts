import { useFetcher } from 'react-router';
import { WHICH_FORM } from '$lib/forms/definition';
import type { AdminActionData } from './use-admin-form';

export function useReviewAction() {
	const fetcher = useFetcher<AdminActionData>();
	return {
		pending: fetcher.state !== 'idle',
		sending: fetcher.formData?.get(WHICH_FORM) ?? null,
		answer: fetcher.data,
		submit: (body: FormData) => fetcher.submit(body, { method: 'post', preventScrollReset: true })
	};
}
