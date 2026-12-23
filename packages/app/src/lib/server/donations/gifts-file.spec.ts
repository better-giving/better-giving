import { describe, expect, it } from 'vitest';
import { giftsFile } from './gifts-file';
import type { DonationListRow } from './queries';

// the gifts list as a file, over gifts written by hand. the headings are written out rather than
// read off the module: whoever keeps a spreadsheet of the file has its columns mapped to them.

const gift = (over: Partial<DonationListRow> = {}): DonationListRow =>
	({
		id: '019fb300-0000-7000-8000-000000000001',
		donorName: 'Maya Reyes',
		donorEmail: 'maya@example.org',
		totalMinor: 123_450,
		feeMinor: 0,
		currency: 'USD',
		receivedAt: new Date('2026-11-12T16:12:00.000Z'),
		source: null,
		note: null,
		formId: 'frm_yearend',
		formName: 'Year-end appeal',
		programName: null,
		interval: null,
		origin: { kind: 'form', name: 'Year-end appeal' },
		status: 'completed',
		rail: { method: 'card', provider: 'stripe' },
		providerTxnId: null,
		providerReference: null,
		coinReceived: null,
		tribute: null,
		match: null,
		...over
	}) as DonationListRow;

/** each heading of a file of one gift, with what is under it. */
function under(over: Partial<DonationListRow>): Record<string, string | undefined> {
	const [headings = '', values = ''] = giftsFile([gift(over)])
		.slice(1)
		.split('\r\n');
	const cells = values.split(',');
	return Object.fromEntries(headings.split(',').map((heading, i) => [heading, cells[i]]));
}

describe('giftsFile()', () => {
	it('opens with a byte order mark and the headings, over no gifts', () => {
		expect(giftsFile([])).toBe(
			'\uFEFFid,date,currency,amount,usd_value,program,payment method,frequency,donation origin,' +
				'form id,form tag,donor name,donor email,' +
				'match,status,dedication,message\r\n'
		);
	});

	it('writes a gift under them, blank where nothing is known', () => {
		expect(
			giftsFile([
				gift({
					programName: 'Clean water',
					interval: 'monthly',
					match: { status: null, employer: null },
					tribute: { kind: 'memory', honoree: 'Margaret Chen' },
					note: 'For the well'
				})
			]).split('\r\n')[1]
		).toBe(
			'019fb300-0000-7000-8000-000000000001,2026-11-12T16:12:00.000Z,USD,1234.50,1234.50,' +
				'Clean water,Card,Monthly,Donation form,frm_yearend,Year-end appeal,Maya Reyes,' +
				'maya@example.org,,Completed,In memory of Margaret Chen,For the well'
		);
	});

	it('states a crypto gift in its coin, with the dollars it was quoted at', () => {
		expect(under({ coinReceived: { coin: 'xrp', amount: '19.36121163' } })).toMatchObject({
			currency: 'XRP',
			amount: '19.36121163',
			usd_value: '1234.50'
		});
	});

	it.each([null, 'monthly'] as const)(
		'leaves the fee the donor covered out of a gift given every %s',
		(interval) => {
			expect(under({ interval, totalMinor: 1_054, feeMinor: 54 })).toMatchObject({
				amount: '10.00',
				usd_value: '10.00'
			});
		}
	);

	it('leaves the covered fee out of a crypto gift’s dollars, and its coin as it arrived', () => {
		const coinReceived = { coin: 'xrp', amount: '19.36121163' };

		expect(under({ coinReceived, totalMinor: 1_054, feeMinor: 54 })).toMatchObject({
			amount: '19.36121163',
			usd_value: '10.00'
		});
	});

	it('states no dollars for a gift in another currency', () => {
		expect(under({ currency: 'EUR' })).toMatchObject({
			currency: 'EUR',
			amount: '1234.50',
			usd_value: ''
		});
	});

	it('says where a gift’s employer match stands, and leaves the employer out', () => {
		const file = giftsFile([gift({ match: { status: 'matched', employer: 'Northwind' } })]);

		expect(under({ match: { status: 'matched', employer: 'Northwind' } }).match).toBe('Matched');
		expect(file).not.toContain('Northwind');
	});

	it('dates a gift in hand by the day staff typed', () => {
		const received = { method: 'check', provider: null } as DonationListRow['rail'];

		expect(under({ rail: received, receivedAt: new Date('2026-11-12T00:00:00.000Z') }).date).toBe(
			'2026-11-12'
		);
	});

	it.each([
		[null, 'One-time'],
		['monthly', 'Monthly'],
		['yearly', 'Yearly']
	] as const)('writes a gift every %s as %s', (interval, frequency) => {
		expect(under({ interval }).frequency).toBe(frequency);
	});

	it.each([
		['donation_page', 'Donation page'],
		['campaign', 'Campaign'],
		['supporter_page', 'Supporter page']
	] as const)('writes a gift from a %s as %s', (kind, origin) => {
		expect(under({ origin: { kind, name: 'Spring' } })['donation origin']).toBe(origin);
	});

	it.each([
		['program', { programName: '=1+1' }],
		['donation origin', { origin: null, source: '=1+1' }],
		['form tag', { formName: '=1+1' }],
		['donor name', { donorName: '=1+1' }],
		['donor email', { donorEmail: '=1+1' }],
		['message', { note: '=1+1' }]
	])('keeps a formula typed as the %s as words', (heading, over) => {
		expect(under(over)[heading]).toBe("'=1+1");
	});

	it('quotes a comma', () => {
		expect(giftsFile([gift({ note: 'For Ada, with love' })])).toContain('"For Ada, with love"');
	});
});
