import { describe, expect, it } from 'vitest';
import { postalAddressLine } from './address';

describe('postalAddressLine', () => {
	it('joins trimmed US address parts with state and ZIP separated by one space', () => {
		expect(
			postalAddressLine({
				street: ' 410 Congress Ave ',
				city: ' Austin ',
				state: ' TX ',
				postalCode: ' 78701 ',
				country: ' United States '
			})
		).toBe('410 Congress Ave, Austin, TX 78701, United States');
	});

	it('leaves out missing state without leaving a gap', () => {
		expect(
			postalAddressLine({
				street: '10 Downing St',
				city: 'London',
				state: null,
				postalCode: 'SW1A 2AA',
				country: 'United Kingdom'
			})
		).toBe('10 Downing St, London, SW1A 2AA, United Kingdom');
	});

	it('leaves out blank state without leaving a leading space before postal code', () => {
		expect(
			postalAddressLine({
				street: '10 Rue de Rivoli',
				city: 'Paris',
				state: '   ',
				postalCode: '75001',
				country: 'France'
			})
		).toBe('10 Rue de Rivoli, Paris, 75001, France');
	});

	it('returns null when every part is null or blank', () => {
		expect(
			postalAddressLine({
				street: null,
				city: '   ',
				state: '',
				postalCode: null,
				country: '\t'
			})
		).toBeNull();
	});
});
