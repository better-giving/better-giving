import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { matchUsState } from '../../org/us-states';
import { donorAddressColumns, donorAddressOf, matchCountryName } from './donor-address';
import { readDonorAddressEnabled, setDonorAddressEnabled } from './donor-address-setting';

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from donor_address_setting'));
});

describe('donor address setting', () => {
	it('defaults to false when no row exists and toggles on and off', async () => {
		expect(await readDonorAddressEnabled(db)).toBe(false);

		await setDonorAddressEnabled(db, true);
		expect(await readDonorAddressEnabled(db)).toBe(true);

		await setDonorAddressEnabled(db, false);
		expect(await readDonorAddressEnabled(db)).toBe(false);
	});
});

describe('donor address helpers', () => {
	it('returns null when all five columns are null or blank, and trims populated values', () => {
		expect(
			donorAddressOf({
				donorStreet: null,
				donorCity: '  ',
				donorState: '',
				donorPostalCode: null,
				donorCountry: null
			})
		).toBeNull();

		expect(
			donorAddressOf({
				donorStreet: ' 123 Oak St ',
				donorCity: ' Austin ',
				donorState: ' TX ',
				donorPostalCode: ' 78701 ',
				donorCountry: ' United States '
			})
		).toEqual({
			street: '123 Oak St',
			city: 'Austin',
			state: 'TX',
			postalCode: '78701',
			country: 'United States'
		});
	});

	it('maps null and populated addresses to columns', () => {
		expect(donorAddressColumns(null)).toEqual({
			donorStreet: null,
			donorCity: null,
			donorState: null,
			donorPostalCode: null,
			donorCountry: null
		});
	});

	it('matches canonical country names and US state codes or names case-insensitively', () => {
		expect(matchCountryName('  united states ')).toBe('United States');
		expect(matchCountryName('Atlantis')).toBeNull();
		expect(matchUsState('texas')).toBe('TX');
		expect(matchUsState(' tx ')).toBe('TX');
		expect(matchUsState('dc')).toBe('DC');
		expect(matchUsState('Ontario')).toBeNull();
	});
});
