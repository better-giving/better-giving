import { describe, expect, it } from 'vitest';
import { MAX_FORM_NAME } from '../../forms/input-schema';
import type { ProgramInputFieldErrors, ProgramInputValues } from '../../programs/fields';
import { MAX_PROGRAM_DESCRIPTION, REQUIRED } from '../../programs/input-schema';
import { parseProgramInput, programInputValuesFrom } from './program-input';

// node pool, no database — the same split `../forms/form-input.spec.ts` makes, for the same
// reason: every rule asserted here is decidable from the submitted values alone.

/** a submission that parses, so every case below states only what it is about. */
function complete(over: Partial<ProgramInputValues> = {}): ProgramInputValues {
	return {
		name: 'Clean Water',
		description: 'Wells in the eastern districts.',
		goal_mode: 'none',
		goal_minor: '',
		...over
	};
}

/** unwraps a result that must have parsed, reporting the errors if it did not. */
function parsed(values: ProgramInputValues) {
	const result = parseProgramInput(values);
	if (!result.ok) {
		throw new Error(`expected these values to parse, got ${JSON.stringify(result.errors)}`);
	}
	return result.value;
}

/** the mirror: unwraps the error map from a result that must have been rejected. */
function rejected(values: ProgramInputValues): ProgramInputFieldErrors {
	const result = parseProgramInput(values);
	if (result.ok) {
		throw new Error(`expected these values to be rejected, got ${JSON.stringify(result.value)}`);
	}
	return result.errors;
}

describe('parseProgramInput', () => {
	it('hands back the values a cause is, and nothing else', () => {
		expect({ ...parsed(complete({ goal_mode: 'fixed', goal_minor: '25,000' })) }).toEqual({
			name: 'Clean Water',
			description: 'Wells in the eastern districts.',
			goalMinor: 2_500_000,
			goalSmart: false
		});
	});

	it('trims its boxes, because a name padded either side is a second cause on the list', () => {
		expect({ ...parsed(complete({ name: '  Clean Water  ', description: '  wells  ' })) }).toEqual({
			name: 'Clean Water',
			description: 'wells',
			goalMinor: null,
			goalSmart: false
		});
	});

	it('refuses a blank description, and one the body never carried', () => {
		expect(rejected(complete({ description: '   ' }))).toEqual({ description: REQUIRED });
		const values = complete();
		delete values.description;
		expect(rejected(values)).toEqual({ description: REQUIRED });
	});

	it('refuses a blank name, which no cause may have', () => {
		expect(rejected(complete({ name: '   ' }))).toEqual({ name: REQUIRED });
	});

	it('refuses a name over the cap, naming the cap', () => {
		expect(rejected(complete({ name: 'x'.repeat(MAX_FORM_NAME + 1) })).name).toContain(
			String(MAX_FORM_NAME)
		);
	});

	it('accepts a description at the cap and refuses the one past it', () => {
		expect(
			parsed(complete({ description: 'x'.repeat(MAX_PROGRAM_DESCRIPTION) })).description
		).toHaveLength(MAX_PROGRAM_DESCRIPTION);
		expect(
			rejected(complete({ description: 'x'.repeat(MAX_PROGRAM_DESCRIPTION + 1) })).description
		).toContain(String(MAX_PROGRAM_DESCRIPTION));
	});

	it('refuses a fixed goal of 0 or of nothing at the amount’s box', () => {
		const amount = (goal_minor: string) => complete({ goal_mode: 'fixed', goal_minor });
		expect(Object.keys(rejected(amount('0')))).toEqual(['goal_minor']);
		expect(rejected(amount(' '))).toEqual({ goal_minor: REQUIRED });
	});

	it('leaves behind an amount typed before the goal was changed, whatever it says', () => {
		for (const goal_minor of ['25,000', 'lots']) {
			expect(parsed(complete({ goal_mode: 'smart', goal_minor }))).toMatchObject({
				goalMinor: null,
				goalSmart: true
			});
			expect(parsed(complete({ goal_mode: 'none', goal_minor }))).toMatchObject({
				goalMinor: null,
				goalSmart: false
			});
		}
	});

	it('refuses a goal that is none of the three', () => {
		expect(rejected(complete({ goal_mode: 'stretch' }))).toEqual({ goal_mode: REQUIRED });
	});

	it('reports both offending boxes at once', () => {
		// one problem per round trip is how a save takes as many submissions as the form has boxes.
		expect(
			Object.keys(
				rejected(complete({ name: '', description: 'x'.repeat(MAX_PROGRAM_DESCRIPTION + 1) }))
			).sort()
		).toEqual(['description', 'name']);
	});
});

describe('programInputValuesFrom', () => {
	it('renders a stored cause back into the boxes that made it', () => {
		expect(
			programInputValuesFrom({
				name: 'Clean Water',
				description: 'Wells in the east.',
				goalMinor: 2_500_000,
				goalSmart: false
			})
		).toEqual({
			name: 'Clean Water',
			description: 'Wells in the east.',
			goal_mode: 'fixed',
			goal_minor: '25,000'
		});
	});

	it('renders a cause with no description and no goal as empty boxes', () => {
		// `null` is the column and `''` is the box: a record rendered as `null` would put the text
		// `null` in front of an operator.
		expect(
			programInputValuesFrom({
				name: 'General',
				description: null,
				goalMinor: null,
				goalSmart: false
			})
		).toEqual({ name: 'General', description: '', goal_mode: 'none', goal_minor: '' });
	});

	it('re-parses to the values it was rendered from', () => {
		// an edit page that renders a stored cause and saves it untouched must store the same cause.
		for (const goal of [
			{ goalMinor: 1_250_050, goalSmart: false },
			{ goalMinor: null, goalSmart: true },
			{ goalMinor: null, goalSmart: false }
		]) {
			const record = { name: 'Clean Water', description: 'Wells in the east.', ...goal };
			expect({ ...parsed(programInputValuesFrom(record)) }).toEqual(record);
		}
	});
});
