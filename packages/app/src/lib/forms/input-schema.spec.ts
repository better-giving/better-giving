import { MAX_ORIGIN_LENGTH, ORIGIN_PROBLEMS } from '@better-giving/operator/origins';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { MAX_SUGGESTED_AMOUNTS } from './amounts';
import {
	FORM_ORIGINS_INPUT,
	FORM_ORIGINS_MEMBER_INPUT,
	FORM_SETTINGS_INPUT,
	INVERTED_BOUNDS,
	NEW_FORM_INPUT,
	REQUIRED,
	siteSentence
} from './input-schema';

// what a donation form's boxes may hold, checked with no database and no browser — these are the
// schemas `$lib/admin/use-admin-form.ts` hands conform and the two form actions parse a body
// against, so a case here is a case about both sides of the wire at once.

/**
 * a form every rule accepts, which each case below spoils one box of. a card's schema strips the
 * boxes it does not state, so the one fixture stands for both cards.
 */
const FORM_BOXES = {
	name: 'Gala 2026',
	status: 'draft',
	min_minor: '5.00',
	max_minor: '10000.00',
	benefit_description: '',
	benefit_value_minor: '',
	suggested_amounts: ['25.00'],
	allowed_origins: [],
	program_mode: 'none',
	program_id: '',
	giving_choice: 'site'
};

/**
 * what `refusals` below reads a submission against.
 *
 * the base type rather than either schema's own, because the groups are different objects and a
 * union of them is a value assignable to neither: what every case here needs is `safeParse` and
 * the issues it hands back.
 */
type Schema = z.ZodType;

/**
 * every message one box was refused with, keyed the way conform keys it.
 *
 * the key is the input's own `name`, which for a row of the amounts editor is indexed —
 * `suggested_amounts[1]`. `@conform-to/zod`'s `parseWithZod` composes exactly this from the issue
 * path, so a case here reads the key a screen's `getFieldList()` row reads its errors from.
 */
function refusals(schema: Schema, values: Record<string, unknown>): Record<string, string[]> {
	const parsed = schema.safeParse(values);
	if (parsed.success) return {};
	const errors: Record<string, string[]> = {};
	for (const issue of parsed.error.issues) {
		const key = issue.path.reduce<string>(
			(name, segment) =>
				typeof segment === 'number' ? `${name}[${segment}]` : `${name}${String(segment)}`,
			''
		);
		(errors[key] ??= []).push(issue.message);
	}
	return errors;
}

describe('the two gift bounds', () => {
	it('refuses a pair the wrong way round, under the largest gift', () => {
		// an inverted pair rejects every gift the form will ever be offered, and the browser says so
		// before a round trip does. keyed to the largest gift because that is the box the sentence
		// names.
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			min_minor: '50.00',
			max_minor: '20.00'
		});
		expect(errors.max_minor).toEqual([INVERTED_BOUNDS]);
	});

	it('says nothing about an inverted pair when a bound could not be read', () => {
		// the ruler is the thing that could not be read, so a sentence about the pair would be about
		// a bound nobody set. it is zod's doing rather than a branch: the bound rules abort, and an
		// object check does not run over a value one of whose fields did.
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			min_minor: 'lots',
			max_minor: '20.00'
		});
		expect(errors.max_minor).toBeUndefined();
		expect(errors.min_minor).toHaveLength(1);
	});

	it('still measures the suggested amounts when the pair is inverted', () => {
		// an issue pushed from one object check stops every check chained after it unless it says
		// `continue: true`, so this pins the pair rule to running first and continuing: otherwise
		// `parseFormGiving` in `$lib/server/forms/form-input.ts`, which measures the amounts whatever
		// the bounds did, would refuse a save the screen had called fine.
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			min_minor: '50.00',
			max_minor: '20.00',
			suggested_amounts: ['25.00']
		});
		expect(errors.max_minor).toEqual([INVERTED_BOUNDS]);
		expect(errors['suggested_amounts[0]']).toHaveLength(1);
	});

	it('accepts a pair that is equal, which is a form offering one amount', () => {
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			min_minor: '25.00',
			max_minor: '25.00',
			suggested_amounts: ['25.00']
		});
		expect(errors).toEqual({});
	});
});

describe('the suggested amounts', () => {
	it('keys a refused row to its own box, and says nothing under a good one', () => {
		// each row is an `<input>` with an indexed name, so the sentence about a figure is drawn
		// under the box holding it rather than as one message about the group — an operator with
		// three rows and two mistakes reads which two.
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			suggested_amounts: ['25.00', 'lots', '1.00']
		});
		expect(errors['suggested_amounts[0]']).toBeUndefined();
		expect(errors['suggested_amounts[1]']).toEqual(['must be an amount, write 25.00 for $25.00']);
		expect(errors['suggested_amounts[2]']).toEqual(['must be more than smallest gift of $5']);
		// and nothing on the group itself: the count cap is the only message that belongs there.
		expect(errors.suggested_amounts).toBeUndefined();
	});

	it('numbers a row by where it sits, so a blank row above it does not shift the key', () => {
		// what a row editor is full of: the spare box Add leaves behind. renumbered around it, the
		// message would mark up the row above the one that is wrong.
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			suggested_amounts: ['', 'lots']
		});
		expect(errors['suggested_amounts[1]']).toEqual(['must be an amount, write 25.00 for $25.00']);
		expect(errors['suggested_amounts[0]']).toBeUndefined();
	});

	it('answers the count cap on the group and nothing per row', () => {
		// the cap is a fact about the list, so it is the one message with no box to sit under: a
		// paste of fifty would otherwise come back as fifty sentences, none of which is the problem.
		const many = Array.from({ length: MAX_SUGGESTED_AMOUNTS + 1 }, (_, i) => String(10 + i));
		const errors = refusals(FORM_SETTINGS_INPUT, { ...FORM_BOXES, suggested_amounts: many });
		expect(errors.suggested_amounts).toEqual([`at most ${MAX_SUGGESTED_AMOUNTS}`]);
		expect(errors['suggested_amounts[0]']).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// the program group.
// ---------------------------------------------------------------------------

describe('the program group', () => {
	it('refuses a pinned form that names no program, under the program box', () => {
		// the two boxes are one decision — `form_program_pinned_check` in
		// `$lib/server/db/schema.ts` holds them to one answer — so a mode the operator chose with
		// the box beneath it left blank is a save the browser turns down before a round trip does.
		// keyed to the program box because that is the one to fill in: the mode is what they meant.
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			program_mode: 'pinned',
			program_id: ''
		});
		expect(errors.program_id).toEqual([REQUIRED]);
	});

	it('accepts a pinned form that names one', () => {
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			program_mode: 'pinned',
			program_id: '019fb100-0000-7000-8000-0000000000aa'
		});
		expect(errors).toEqual({});
	});

	it('says nothing about a program box the other two modes leave blank', () => {
		// the box is hidden in those modes and submits the blank it was drawn with, so a refusal
		// here would be one nobody can reach a control to answer.
		for (const mode of ['none', 'choice']) {
			const errors = refusals(FORM_SETTINGS_INPUT, {
				...FORM_BOXES,
				program_mode: mode,
				program_id: ''
			});
			expect(errors, mode).toEqual({});
		}
	});

	it('refuses a mode that is not one of the three', () => {
		// the check constraint on the column is derived from the same list, so a value that passes
		// here is one the database accepts by construction. the message is stated rather than left
		// to zod, which would list the column values it expected.
		const errors = refusals(FORM_SETTINGS_INPUT, { ...FORM_BOXES, program_mode: 'everything' });
		expect(errors.program_mode).toEqual([REQUIRED]);
	});
});

describe('the settings card', () => {
	it('refuses each box under its own name in one go, across its groups', () => {
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			name: '',
			program_mode: 'pinned',
			program_id: '',
			suggested_amounts: ['25.00', 'lots']
		});
		expect(Object.keys(errors).sort()).toEqual(['name', 'program_id', 'suggested_amounts[1]']);
	});
});

describe('what a donor gets back', () => {
	it('passes both boxes filled, and refuses one without the other under the blank one', () => {
		const both = { benefit_description: 'two gala tickets', benefit_value_minor: '5' };
		expect(refusals(FORM_SETTINGS_INPUT, { ...FORM_BOXES, ...both })).toEqual({});
		expect(
			refusals(FORM_SETTINGS_INPUT, { ...FORM_BOXES, benefit_description: 'two gala tickets' })
		).toEqual({ benefit_value_minor: ['required'] });
		expect(refusals(FORM_SETTINGS_INPUT, { ...FORM_BOXES, benefit_value_minor: '5' })).toEqual({
			benefit_description: ['required']
		});
	});

	it('refuses a smallest gift below its value, beside every other refusal', () => {
		const errors = refusals(FORM_SETTINGS_INPUT, {
			...FORM_BOXES,
			benefit_description: 'two gala tickets',
			benefit_value_minor: '50',
			suggested_amounts: ['nonsense']
		});
		expect(errors.min_minor).toEqual(['must be at least fair market value of $50']);
		expect(errors['suggested_amounts[0]']).toHaveLength(1);
	});
});

describe('the sites', () => {
	it('refuses a typed site it cannot read, under the add box', () => {
		const errors = refusals(FORM_ORIGINS_INPUT, { ...FORM_BOXES, new_site: 'not a site' });
		expect(errors.new_site).toEqual([
			'Type the site’s address as it shows in your browser, like www.example.org.'
		]);
	});

	it('refuses a typed site starting http:// that is not this computer', () => {
		const errors = refusals(FORM_ORIGINS_INPUT, { ...FORM_BOXES, new_site: 'http://example.org' });
		expect(errors.new_site).toEqual(['Use the address that starts with https://']);
	});

	it('takes a typed test address on this computer over http://', () => {
		expect(
			refusals(FORM_ORIGINS_INPUT, { ...FORM_BOXES, new_site: 'http://localhost:5173' })
		).toEqual({});
	});

	it('takes a typed site with a path, which the save cuts back to the site', () => {
		expect(
			refusals(FORM_ORIGINS_INPUT, { ...FORM_BOXES, new_site: 'www.example.org/give' })
		).toEqual({});
	});

	it('refuses a typed site that would be the 51st, under the add box', () => {
		const selected = Array.from({ length: 50 }, (_, n) => `https://s${n}.example.org`);
		const errors = refusals(FORM_ORIGINS_INPUT, {
			...FORM_BOXES,
			allowed_origins: selected,
			new_site: 'www.example.org'
		});
		expect(errors.new_site).toEqual(['A form can go on up to 50 sites']);
	});

	it('says nothing about an empty add box', () => {
		expect(refusals(FORM_ORIGINS_INPUT, { ...FORM_BOXES, new_site: '' })).toEqual({});
	});

	// the selected sites alone, as a member's session submits them, against the same rules.
	const SITE_SCHEMAS = [
		['the sites group', FORM_ORIGINS_INPUT],
		['the sites group from a member', FORM_ORIGINS_MEMBER_INPUT]
	] as const;

	for (const [label, schema] of SITE_SCHEMAS) {
		it(`refuses a selected site too long to store, in ${label}`, () => {
			const errors = refusals(schema, {
				...FORM_BOXES,
				allowed_origins: [`https://${'a'.repeat(MAX_ORIGIN_LENGTH)}.example`]
			});
			expect(errors.allowed_origins).toEqual(['This address is too long']);
		});

		it(`takes a site selected twice without a word, in ${label}`, () => {
			// a repeat is not a refusal on a form screen: the save stores it once
			// (`formInputValues` in $lib/server/forms/form-input.ts).
			expect(
				refusals(schema, {
					...FORM_BOXES,
					allowed_origins: ['https://example.org', 'https://EXAMPLE.org']
				})
			).toEqual({});
		});
	}

	it('words every problem a form screen refuses, so none reaches the screen as a code', () => {
		for (const problem of Object.values(ORIGIN_PROBLEMS)) {
			if (problem === ORIGIN_PROBLEMS.duplicate) continue;
			expect(siteSentence(problem)).not.toBe(problem);
		}
	});

	it('draws one sentence for a list wrong two ways, the first', () => {
		expect(siteSentence(`${ORIGIN_PROBLEMS.httpsOnly}, ${ORIGIN_PROBLEMS.tooLong}`)).toBe(
			'Use the address that starts with https://'
		);
	});
});

describe('a new form', () => {
	const NEW = { program_id: undefined, name: 'Gala', new_id: 'frm_0123456789abcdef' };

	it('takes a name alone, with no program', () => {
		expect(NEW_FORM_INPUT.parse(NEW)).toEqual({ ...NEW, program_id: null });
	});

	it('refuses a blank name and an id no page mints', () => {
		expect(refusals(NEW_FORM_INPUT, { ...NEW, name: '  ' }).name).toEqual([REQUIRED]);
		// `i`, `l`, `o` and `u` are left out of a form's id.
		for (const new_id of ['', 'gala', 'frm_0123456789abcdei', 'frm_0123456789abcdef0']) {
			expect(refusals(NEW_FORM_INPUT, { ...NEW, new_id }).new_id, new_id).toHaveLength(1);
		}
	});
});
