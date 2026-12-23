import { PAYMENT_METHODS } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import {
	benefitOf,
	floorProblem,
	MAX_BENEFIT_DESCRIPTION,
	overGiftProblem,
	readBenefit,
	takesBenefit
} from './benefit';

const TICKETS = { description: 'two gala tickets', valueMinor: 5_000 };

describe('readBenefit', () => {
	it('reads the two boxes as one benefit, trimmed', () => {
		expect(readBenefit('  two gala tickets ', ' 50.00 ')).toEqual({
			benefit: TICKETS,
			problems: {}
		});
	});

	it('reads two blanks as nothing given back', () => {
		expect(readBenefit('', '  ')).toEqual({ benefit: null, problems: {} });
	});

	it.each([
		['a value with nothing named', '', '50', { description: 'required' }],
		['a thing with no value', 'two gala tickets', '', { value: 'required' }],
		['a value of zero', 'two gala tickets', '0', { value: 'must not be zero' }],
		[
			'a description past the cap',
			'x'.repeat(MAX_BENEFIT_DESCRIPTION + 1),
			'50',
			{ description: `must be at most ${MAX_BENEFIT_DESCRIPTION} characters` }
		]
	])('refuses %s under its own box', (_, description, value, problems) => {
		expect(readBenefit(description, value)).toEqual({ benefit: null, problems });
	});

	it('refuses a value that is no amount, beside whatever is wrong with the description', () => {
		const { benefit, problems } = readBenefit(' ', 'lots');
		expect(benefit).toBeNull();
		expect(problems.description).toBe('required');
		expect(problems.value).toContain('must be an amount');
	});
});

describe('benefitOf', () => {
	it('reads the two columns together, and neither alone', () => {
		expect(benefitOf({ benefitDescription: 'two gala tickets', benefitValueMinor: 5_000 })).toEqual(
			TICKETS
		);
		expect(benefitOf({ benefitDescription: null, benefitValueMinor: 5_000 })).toBeNull();
		expect(
			benefitOf({ benefitDescription: 'two gala tickets', benefitValueMinor: null })
		).toBeNull();
	});
});

describe('takesBenefit', () => {
	it('leaves out the rails that may buy nothing and the ones priced on arrival', () => {
		expect(PAYMENT_METHODS.filter((rail) => !takesBenefit(rail)).sort()).toEqual([
			'crypto',
			'daf',
			'ira_qcd',
			'stock'
		]);
	});
});

describe('the two figures a benefit is measured against', () => {
	it('refuses a smallest gift below the value, and takes one that equals it', () => {
		expect(floorProblem(4_999, TICKETS)).toBe('must be at least fair market value of $50');
		expect(floorProblem(5_000, TICKETS)).toBeNull();
		expect(floorProblem(1, null)).toBeNull();
	});

	it('refuses a value above the gift, and takes one that equals it', () => {
		expect(overGiftProblem(4_900, TICKETS)).toBe('must be at most amount of $49');
		expect(overGiftProblem(5_000, TICKETS)).toBeNull();
		expect(overGiftProblem(1, null)).toBeNull();
	});
});
