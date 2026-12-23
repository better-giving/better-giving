import { describe, expect, it } from 'vitest';
import { countriesByName, countryChoices } from './countries';

const COUNTRIES = countriesByName();

describe('the countries', () => {
	it('names each once, in the order of the names', () => {
		const names = COUNTRIES.map(({ name }) => name);

		expect(names).toHaveLength(250);
		expect(new Set(names).size).toBe(names.length);
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
		expect(COUNTRIES).toContainEqual({ code: 'US', name: 'United States' });
		// a code the runtime has no name for comes back as itself.
		expect(COUNTRIES.filter(({ code, name }) => code === name)).toEqual([]);
	});
});

describe('the lines of a box', () => {
	it.each(['US', 'us', 'United States', 'united states'])('keeps a held %s as spelled', (held) => {
		const lines = countryChoices(COUNTRIES, held);

		expect(lines).toHaveLength(COUNTRIES.length);
		expect(lines.filter(({ value }) => value === held)).toEqual([
			{ value: held, label: 'United States' }
		]);
	});

	it('posts any other country by its name', () => {
		expect(countryChoices(COUNTRIES, 'US')).toContainEqual({ value: 'Rwanda', label: 'Rwanda' });
	});

	it('keeps held words that name no country here', () => {
		const lines = countryChoices(COUNTRIES, 'The Netherlands');

		expect(lines[0]).toEqual({ value: 'The Netherlands', label: 'The Netherlands' });
		expect(lines).toHaveLength(COUNTRIES.length + 1);
	});

	it('opens a blank box on a line that holds nothing', () => {
		expect(countryChoices(COUNTRIES, '')[0]).toEqual({ value: '', label: 'Choose a country' });
	});
});
