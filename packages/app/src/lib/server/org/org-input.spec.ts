import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	OPTIONAL_ORG_FIELDS,
	ORG_PROFILE_FIELDS,
	parseOrgDetails,
	parseOrgPage,
	parseOrgProfile,
	parseOrgSocialLinks,
	type OptionalOrgField,
	type OrgProfileFieldErrors,
	type OrgProfileFormValues,
	type ParseOrgOptions,
	type ParsedOrgProfile
} from './org-input';

// node pool, no database — the same split `contact-input.spec.ts` makes, for the same
// reason: every rule asserted here is decidable from the submitted values alone.

/**
 * the smallest submission that parses: the five fields the row cannot exist without.
 *
 * the legal name, the three address parts a receipt is printed from, and the EIN a donation form is
 * served under — so every case below that spreads this one is asserting its own rule against a
 * submission that is otherwise saveable, rather than against one that would have been refused
 * anyway.
 *
 * `deductibility_statement` is on no submission here and is not a field this parser has: no screen
 * posts a wording, and ./deductibility.ts is what a served form reads instead.
 */
const MINIMAL: OrgProfileFormValues = {
	legal_name: 'Hope Foundation',
	tax_id: '12-3456789',
	address_line1: '12 Kigali Road',
	city: 'Kigali',
	country: 'Rwanda'
};

/** unwraps a result that must have parsed, reporting the errors if it did not. */
function parsed<TOptional extends OptionalOrgField = never>(
	values: OrgProfileFormValues,
	socialLinks: readonly string[] = [],
	options?: ParseOrgOptions<TOptional>
): ParsedOrgProfile<TOptional> {
	const result = parseOrgProfile(values, socialLinks, options ?? {});
	if (!result.ok) {
		throw new Error(`expected these values to parse, got ${JSON.stringify(result.errors)}`);
	}
	return result.value;
}

/** the mirror: unwraps the error map from a result that must have been rejected. */
function rejected<TOptional extends OptionalOrgField = never>(
	values: OrgProfileFormValues,
	socialLinks: readonly string[] = [],
	options?: ParseOrgOptions<TOptional>
): OrgProfileFieldErrors {
	const result = parseOrgProfile(values, socialLinks, options ?? {});
	if (result.ok) {
		throw new Error(`expected these values to be rejected, got ${JSON.stringify(result.value)}`);
	}
	return result.errors;
}

describe('parseOrgProfile — legal name', () => {
	it('rejects a missing legal name', () => {
		expect(rejected({}).legal_name).toBeDefined();
	});

	it('rejects a legal name that is only whitespace', () => {
		// the column's check would refuse this too — this is the layer that says so in a
		// sentence instead of an SQLITE_CONSTRAINT_CHECK.
		expect(rejected({ legal_name: ' \t\n' }).legal_name).toBeDefined();
	});

	it('rejects a legal name that is only a non-breaking space', () => {
		// U+00A0 is what a paste out of a word processor produces; it renders as a blank
		// cell on every screen. JS `.trim()` covers it, and so does the column's check.
		expect(rejected({ legal_name: ' ' }).legal_name).toBeDefined();
	});

	it('trims the value it stores', () => {
		expect(parsed({ ...MINIMAL, legal_name: '  Hope Foundation  ' }).legalName).toBe(
			'Hope Foundation'
		);
	});
});

/**
 * the three address boxes a receipt is printed from, refused on the legal name's precedent.
 *
 * asserted here and not only against the settings form, because the two stages have to refuse the
 * same submission: the header of `@better-giving/operator/console/org-rules` states that a rule
 * declared twice
 * drifts, and that the half that drifts silently is the client's — a form that refuses a value
 * this parser accepts leaves nobody able to tell which of the two was right. `.nullable()` on
 * these three here is precisely how that drift would be reintroduced: a blank is already `null` by
 * the time this stage runs, and a nullable wrapper answers `null` without ever running the rule
 * underneath it.
 *
 * the word is written out rather than imported: a test that reads its expectation out of the
 * module under test asserts nothing about the wording — the same rule the length limits below are
 * pinned by. it is one word and names no field, because the box it is drawn under is labelled and
 * the key names it to a machine.
 */
describe('parseOrgProfile — the address a receipt is printed from', () => {
	it.each(['address_line1', 'city', 'country'] as const)('rejects an absent %s', (field) => {
		const values = { ...MINIMAL };
		delete values[field];
		expect(rejected(values)[field]).toBe('required');
	});

	it.each(['address_line1', 'city', 'country'] as const)(
		'rejects a %s that is only whitespace',
		(field) => {
			// the clean stage turns a blank into `null` before any rule runs, so this is the same arm
			// an absent box lands on — and it is the one an operator actually produces, by typing a
			// space into a box and pressing Save.
			expect(rejected({ ...MINIMAL, [field]: ' \t\n' })[field]).toBeDefined();
		}
	);

	it('accepts the smallest submission a receipt could be printed from', () => {
		expect(parsed(MINIMAL)).toMatchObject({
			legalName: 'Hope Foundation',
			addressLine1: '12 Kigali Road',
			city: 'Kigali',
			country: 'Rwanda'
		});
	});
});

/**
 * the EIN, which is the one box a donation form is refused over that is not an address.
 *
 * what a blank costs here is sharper than a gap on a receipt, which is why it is its own block
 * rather than one more row above: `publishedConfig` (../forms/published-config.ts) serves no form
 * at all while it is empty, so a deployment that saved a blank has no working donation form
 * anywhere and finds out from a donor.
 *
 * asserted here and not only against the settings form for the reason the address block above
 * gives: the two stages have to refuse the same submission, and `.nullable()` on this one in
 * `FIELD_LIMITS` is precisely how the drift would come back — a nullable wrapper answers `null`
 * without ever running the rule underneath it.
 */
describe('parseOrgProfile — the EIN a donation form is served under', () => {
	it('rejects an absent EIN', () => {
		const values = { ...MINIMAL };
		delete values.tax_id;
		expect(rejected(values).tax_id).toBe('required');
	});

	it('rejects an EIN that is only whitespace', () => {
		// the clean stage turns a blank into `null` before any rule runs, so this is the same arm an
		// absent box lands on — and it is the one an operator actually produces, by clearing the box
		// and pressing Save.
		expect(rejected({ ...MINIMAL, tax_id: ' \t\n' }).tax_id).toBe('required');
	});
});

describe('parseOrgProfile — optional fields', () => {
	it('stores an omitted field as null, never as an empty string', () => {
		// `''` in a nullable column is "stated as nothing", which is the one the check on
		// each of these columns refuses. every field that may be omitted at all is here — the
		// five `MINIMAL` carries are refused blank instead, and are covered above.
		expect(parsed(MINIMAL)).toMatchObject({
			addressLine2: null,
			region: null,
			postalCode: null
		});
	});

	it('treats a blank submitted field as absent', () => {
		expect(parsed({ ...MINIMAL, region: '   ', postal_code: '' })).toMatchObject({
			region: null,
			postalCode: null
		});
	});

	it('trims and stores every address part it was given', () => {
		expect(
			parsed({
				...MINIMAL,
				address_line1: ' 12 Kigali Road ',
				address_line2: 'Suite 4',
				city: 'Kigali',
				region: 'Kigali City',
				postal_code: '00000',
				country: 'Rwanda'
			})
		).toMatchObject({
			addressLine1: '12 Kigali Road',
			addressLine2: 'Suite 4',
			city: 'Kigali',
			region: 'Kigali City',
			postalCode: '00000',
			country: 'Rwanda'
		});
	});
});

/**
 * the EIN's shape, which this product has because it is for US 501(c)(3) organisations.
 *
 * one stored spelling for the four an operator can produce, so nothing downstream has to normalise
 * again: a receipt prints the column, and two deployments that typed the same number differently
 * would print it differently.
 */
describe('parseOrgProfile — what an EIN may look like', () => {
	it.each([
		['as the IRS prints it', '47-1234567'],
		['with no dash', '471234567'],
		['with spaces around the dashed form', '  47-1234567  '],
		['with spaces around the bare digits', ' 471234567 ']
	])('stores %s as `47-1234567`', (_label, typed) => {
		expect(parsed({ ...MINIMAL, tax_id: typed }).taxId).toBe('47-1234567');
	});

	it.each([
		['eight digits', '4712345'],
		['ten digits', '47-12345678'],
		['a registration number from another jurisdiction', 'GB 123 4567 89'],
		['a dash in the wrong place', '4712-34567'],
		['letters mixed into the digits', '47-123456X']
	])('rejects %s', (_label, typed) => {
		expect(rejected({ ...MINIMAL, tax_id: typed }).tax_id).toContain('Nine digits');
	});

	it('says what an EIN looks like, rather than only refusing', () => {
		// the key names the box; the sentence is the shape. "invalid" leaves an operator guessing
		// whether the dash was the problem.
		expect(rejected({ ...MINIMAL, tax_id: '4712345' }).tax_id).toContain('12-3456789');
	});
});

describe('parseOrgProfile — country', () => {
	it('stores a country name as typed rather than demanding a code', () => {
		// deliberately free text; see the column comment in db/schema.ts for the trade.
		expect(parsed({ ...MINIMAL, country: 'United States' }).country).toBe('United States');
	});
});

describe('parseOrgProfile — reporting', () => {
	it('reports every offending field at once, not the first', () => {
		// a form that reports one problem per round trip is how a ten-field save takes
		// ten submissions.
		const errors = rejected({
			...MINIMAL,
			legal_name: '',
			tax_id: 'not-an-ein',
			city: 'x'.repeat(5000)
		});
		expect(Object.keys(errors).sort()).toEqual(['city', 'legal_name', 'tax_id']);
	});

	it('keys every error to a field name that exists', () => {
		const errors = rejected({ tax_id: 'nope' });
		for (const key of Object.keys(errors)) {
			expect(ORG_PROFILE_FIELDS).toContain(key);
		}
	});

	it('does not put a column name in front of a fundraiser', () => {
		// CLAUDE.md: the schema's names never reach a screen. the key is what a machine
		// reads; the message is a sentence.
		const errors = rejected({});
		expect(errors.legal_name).not.toContain('legal_name');
		expect(errors.legal_name).not.toContain('org_profile');
	});
});

describe('parseOrgProfile — length limits', () => {
	it('rejects an overlong value on the field it was typed into', () => {
		const errors = rejected({ ...MINIMAL, address_line1: 'x'.repeat(5000) });
		expect(errors.address_line1).toBeDefined();
		expect(errors.legal_name).toBeUndefined();
	});

	// the boundary, field by field. the limits are generous by design — they exist to stop a
	// pathological row, not to model a real value — so the failure worth catching is an
	// off-by-one that refuses a value at the limit, which reads to an operator as the app
	// rejecting something it plainly said was allowed. the numbers are restated here rather
	// than imported: the constants are private, and a test that reads its expectation out of
	// the code under test asserts nothing about the number.
	it('accepts a legal name of exactly 200 characters and refuses 201', () => {
		expect(parsed({ ...MINIMAL, legal_name: 'x'.repeat(200) }).legalName).toHaveLength(200);
		expect(rejected({ ...MINIMAL, legal_name: 'x'.repeat(201) }).legal_name).toBeDefined();
	});

	// the EIN has no cap of its own and needs none: nine digits is the whole of what it may be, and
	// the block above is where that is asserted.

	it('accepts an address line of exactly 200 characters and refuses 201', () => {
		expect(parsed({ ...MINIMAL, address_line2: 'x'.repeat(200) }).addressLine2).toHaveLength(200);
		expect(rejected({ ...MINIMAL, address_line2: 'x'.repeat(201) }).address_line2).toBeDefined();
	});

	it('accepts a locality of exactly 100 characters and refuses 101', () => {
		expect(parsed({ ...MINIMAL, city: 'x'.repeat(100) }).city).toHaveLength(100);
		expect(rejected({ ...MINIMAL, city: 'x'.repeat(101) }).city).toBeDefined();
	});

	it('accepts a postal code of exactly 20 characters and refuses 21', () => {
		expect(parsed({ ...MINIMAL, postal_code: 'x'.repeat(20) }).postalCode).toHaveLength(20);
		expect(rejected({ ...MINIMAL, postal_code: 'x'.repeat(21) }).postal_code).toBeDefined();
	});

	it('measures the trimmed value, not what was typed', () => {
		// `clean` runs first, so surrounding whitespace is not part of the length. a value that
		// fits once trimmed must not be refused for the spaces around it.
		expect(parsed({ ...MINIMAL, legal_name: `  ${'x'.repeat(200)}  ` }).legalName).toHaveLength(
			200
		);
	});

	it('names the length and the limit, so the operator knows how much to cut', () => {
		// CLAUDE.md: an error body names the offending value and where to fix it. "too long"
		// leaves someone deleting characters one at a time.
		const message = rejected({ ...MINIMAL, postal_code: 'x'.repeat(21) }).postal_code;
		expect(message).toContain('21');
		expect(message).toContain('20');
	});
});

describe('parseOrgProfile — the mission and the vision', () => {
	it('trims what was typed and keeps the line breaks inside it', () => {
		expect(
			parsed({
				...MINIMAL,
				mission: '  Clean water.\nFor everyone.  ',
				vision: 'A dry well nowhere.'
			})
		).toMatchObject({ mission: 'Clean water.\nFor everyone.', vision: 'A dry well nowhere.' });
	});

	it('stores a blank or omitted one as null', () => {
		expect(parsed({ ...MINIMAL, mission: '  \n ' })).toMatchObject({ mission: null, vision: null });
	});

	it.each(['mission', 'vision'] as const)(
		'accepts a %s of exactly 2000 characters and refuses 2001',
		(field) => {
			expect(parsed({ ...MINIMAL, [field]: 'x'.repeat(2000) })[field]).toHaveLength(2000);
			expect(rejected({ ...MINIMAL, [field]: 'x'.repeat(2001) })[field]).toBe(
				'This is 2001 characters, over the 2000-character limit.'
			);
		}
	);
});

describe('parseOrgProfile — the brand colour', () => {
	it('stores a colour typed in capitals in lowercase', () => {
		expect(parsed({ ...MINIMAL, brand_colour: ' #AABBCC ' }).brandColour).toBe('#aabbcc');
	});

	it('stores a blank or omitted one as null', () => {
		expect(parsed({ ...MINIMAL, brand_colour: ' ' }).brandColour).toBeNull();
		expect(parsed(MINIMAL).brandColour).toBeNull();
	});

	it.each(['#abc', 'red', 'aabbcc', '#aabbcg', '#aabbccdd'])('refuses %s', (typed) => {
		expect(rejected({ ...MINIMAL, brand_colour: typed }).brand_colour).toBe(
			'A `#` and six hex digits, like `#1f6feb`.'
		);
	});
});

describe('parseOrgProfile — the social links', () => {
	it('stores each link on its platform, in the order typed, skipping the blank boxes', () => {
		expect(
			parsed(MINIMAL, [
				'https://www.facebook.com/x',
				'',
				'youtu.be/dQw4w9WgXcQ',
				'   ',
				'twitter.com/hope'
			]).socialLinks
		).toEqual([
			{ platform: 'facebook', href: 'https://www.facebook.com/x' },
			{ platform: 'youtube', href: 'https://youtu.be/dQw4w9WgXcQ' },
			{ platform: 'x', href: 'https://twitter.com/hope' }
		]);
	});

	it('stores none where none were sent', () => {
		expect(parsed(MINIMAL).socialLinks).toEqual([]);
	});

	it.each(['https://example.org', 'ftp://facebook.com/hope'])(
		'refuses %s, naming it and the platforms',
		(typed) => {
			expect(rejected(MINIMAL, [typed]).social_links).toBe(
				`${typed} is not a Facebook, LinkedIn, X, Instagram, YouTube, TikTok or Discord address.`
			);
		}
	);

	it('refuses two Instagram links, naming Instagram', () => {
		expect(
			rejected(MINIMAL, ['https://instagram.com/hope', 'https://instagram.com/hope2']).social_links
		).toContain('Instagram');
	});

	it('reports a refused link beside every refused box', () => {
		expect(Object.keys(rejected({ ...MINIMAL, city: '' }, ['https://example.org'])).sort()).toEqual(
			['city', 'social_links']
		);
	});
});

describe('one block of Settings', () => {
	it('reads the organization’s boxes and none of another block’s', () => {
		expect(parseOrgDetails({ ...MINIMAL, tax_id: '123456789', mission: 'Not this block' })).toEqual(
			{
				ok: true,
				value: {
					legalName: 'Hope Foundation',
					taxId: '12-3456789',
					addressLine1: '12 Kigali Road',
					addressLine2: null,
					city: 'Kigali',
					region: null,
					postalCode: null,
					country: 'Rwanda'
				}
			}
		);
		expect(parseOrgDetails({})).toMatchObject({
			ok: false,
			errors: { legal_name: 'required', address_line1: 'required' }
		});
	});

	it('reads the page’s boxes and refuses a color under its own', () => {
		expect(parseOrgPage({ mission: ' Clean water. ', brand_colour: '#AABBCC' })).toEqual({
			ok: true,
			value: { mission: 'Clean water.', vision: null, brandColour: '#aabbcc' }
		});
		expect(parseOrgPage({ brand_colour: 'red' })).toMatchObject({
			ok: false,
			errors: { brand_colour: expect.any(String) }
		});
	});

	const boxes = (typed: Record<string, string>) => {
		const body = new FormData();
		for (const [name, value] of Object.entries(typed)) body.set(name, value);
		return body;
	};

	it('reads the social boxes in one order, leaving out the blank ones', () => {
		expect(
			parseOrgSocialLinks(
				boxes({ discord: 'discord.gg/hope', x: ' ', facebook: 'facebook.com/hope' })
			)
		).toEqual({
			ok: true,
			value: {
				socialLinks: [
					{ platform: 'facebook', href: 'https://facebook.com/hope' },
					{ platform: 'discord', href: 'https://discord.gg/hope' }
				]
			}
		});
	});

	it('refuses every wrong address under its own box', () => {
		expect(
			parseOrgSocialLinks(
				boxes({ facebook: 'https://x.com/hope', x: 'x.com/hope', tiktok: 'https://example.org' })
			)
		).toEqual({
			ok: false,
			errors: {
				facebook: 'https://x.com/hope is not an address on Facebook.',
				tiktok: 'https://example.org is not an address on TikTok.'
			}
		});
	});
});

describe('parseOrgProfile — optional fields option', () => {
	it('accepts omitted optional fields as null and narrows only those fields at the type level', () => {
		const allOptional = parsed({ legal_name: 'Hope Foundation' }, [], {
			optional: OPTIONAL_ORG_FIELDS
		});
		expect(allOptional).toMatchObject({
			legalName: 'Hope Foundation',
			taxId: null,
			addressLine1: null,
			city: null,
			country: null
		});
		// pin checked by `pnpm check` (`expectTypeOf` is a runtime no-op without vitest typecheck).
		expectTypeOf(allOptional.taxId).toEqualTypeOf<string | null>();
		expectTypeOf(allOptional.legalName).toEqualTypeOf<string>();

		const taxOptional = parsed(
			{
				legal_name: 'Hope Foundation',
				address_line1: '12 Kigali Rd',
				city: 'Kigali',
				country: 'RW'
			},
			[],
			{ optional: ['tax_id'] }
		);
		expect(taxOptional.taxId).toBeNull();
		expectTypeOf(taxOptional.taxId).toEqualTypeOf<string | null>();
		expectTypeOf(taxOptional.city).toEqualTypeOf<string>();
	});

	it.each([
		['tax_id', 'taxId'],
		['address_line1', 'addressLine1'],
		['city', 'city'],
		['country', 'country']
	] as const)(
		'allows %s to be omitted individually while still requiring the rest',
		(field, col) => {
			const values = { ...MINIMAL };
			delete values[field];

			const accepted = parsed(values, [], { optional: [field] });
			expect(accepted[col]).toBeNull();

			const others = OPTIONAL_ORG_FIELDS.filter((f) => f !== field);
			const missingOther = { ...MINIMAL };
			for (const f of others) delete missingOther[f];
			const errors = rejected(missingOther, [], { optional: [field] });
			for (const f of others) expect(errors[f]).toBe('required');
		}
	);

	it('requires all four fields when optional is empty', () => {
		expect(rejected({ legal_name: 'Hope Foundation' }, [], { optional: [] })).toEqual({
			tax_id: 'required',
			address_line1: 'required',
			city: 'required',
			country: 'required'
		});
	});

	it('still validates non-blank values on optional fields and still requires un-exempted fields', () => {
		expect(
			rejected({ legal_name: 'Hope Foundation', tax_id: '123' }, [], {
				optional: OPTIONAL_ORG_FIELDS
			})
		).toEqual({
			tax_id: 'Nine digits, written `12-3456789`. The dash is optional.'
		});

		expect(
			rejected(
				{
					legal_name: 'Hope Foundation',
					address_line1: 'x'.repeat(201),
					city: 'x'.repeat(101),
					country: 'x'.repeat(101)
				},
				[],
				{ optional: OPTIONAL_ORG_FIELDS }
			)
		).toEqual({
			address_line1: 'This is 201 characters, over the 200-character limit.',
			city: 'This is 101 characters, over the 100-character limit.',
			country: 'This is 101 characters, over the 100-character limit.'
		});

		expect(
			rejected(
				{ legal_name: 'Hope Foundation', address_line1: '12 Kigali Rd', country: 'RW' },
				[],
				{ optional: ['tax_id'] }
			)
		).toEqual({ city: 'required' });
	});

	it('normalizes blank and whitespace-only optional fields to null while still rejecting blank required fields', () => {
		const blanksOptional = parsed(
			{
				legal_name: 'Hope Foundation',
				tax_id: '   ',
				address_line1: '',
				city: '  \t ',
				country: ''
			},
			[],
			{ optional: OPTIONAL_ORG_FIELDS }
		);
		expect(blanksOptional).toMatchObject({
			legalName: 'Hope Foundation',
			taxId: null,
			addressLine1: null,
			city: null,
			country: null
		});

		expect(
			rejected(
				{
					legal_name: 'Hope Foundation',
					tax_id: '   ',
					address_line1: '12 Kigali Rd',
					city: '   ',
					country: 'RW'
				},
				[],
				{ optional: ['tax_id'] }
			)
		).toEqual({ city: 'required' });
	});
});
