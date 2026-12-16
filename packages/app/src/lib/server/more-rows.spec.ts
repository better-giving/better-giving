import { describe, expect, it, vi } from 'vitest';
import { moreRows } from './more-rows';

// what a Load more route answers: a batch, a cursor it cannot take, and a read that failed.

const parse = (text: string) => (text.startsWith('past-') ? text.slice('past-'.length) : null);

describe('moreRows', () => {
	it('answers the batch past the cursor', async () => {
		const read = vi.fn(async () => ({ rows: ['b', 'c'], next: 'past-c', total: 9 }));

		expect(await moreRows(new URLSearchParams({ after: 'past-a' }), 'gifts', parse, read)).toEqual({
			kind: 'rows',
			rows: ['b', 'c'],
			next: 'past-c',
			total: 9
		});
		expect(read).toHaveBeenCalledExactlyOnceWith('a');
	});

	it.each([
		['no cursor', {}],
		['text that is no cursor of this list', { after: 'zz' }]
	])('refuses %s with a 400, reading nothing', async (_, search) => {
		const read = vi.fn(async () => ({ rows: [], next: null }));

		expect(await moreRows(new URLSearchParams(search), 'gifts', parse, read)).toMatchObject({
			data: { kind: 'refused' },
			init: { status: 400 }
		});
		expect(read).not.toHaveBeenCalled();
	});

	it('answers a failed read with a 500 and leaves the failure in the log', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = new Error('the database is away');

		expect(
			await moreRows(new URLSearchParams({ after: 'past-a' }), 'gifts', parse, async () => {
				throw failure;
			})
		).toMatchObject({ data: { kind: 'refused' }, init: { status: 500 } });
		expect(logged).toHaveBeenCalledExactlyOnceWith('reading more gifts failed:', failure);
	});
});
