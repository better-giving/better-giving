// country and US state data for the donor postal address asked on the details step when
// `askDonorAddress` is on.
//
// leaf module: imports nothing from this package or anywhere else. country codes match
// `packages/app/src/lib/org/countries.ts` (ISO 3166-1 alpha-2 plus `XK`). max lengths match
// `DONOR_ADDRESS_MAX` in `packages/app/src/lib/server/donations/donor-address.ts`.

export const MAX_STREET = 200;
export const MAX_CITY = 100;
export const MAX_STATE = 100;
export const MAX_POSTAL_CODE = 32;
export const MAX_COUNTRY = 100;

export const UNITED_STATES = 'United States';

/** ISO 3166-1 alpha-2 codes and Kosovo's `XK`. */
const COUNTRY_CODES = `
	AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS
	BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE
	EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM
	HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC
	LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA
	NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW
	SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO
	TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW
`
	.trim()
	.split(/\s+/);

export type CountryOption = { readonly code: string; readonly name: string };

export type StateOption = { readonly code: string; readonly name: string };

/** 50 US states and District of Columbia, sorted alphabetically by name. */
export const US_STATES: readonly StateOption[] = [
	{ code: 'AL', name: 'Alabama' },
	{ code: 'AK', name: 'Alaska' },
	{ code: 'AZ', name: 'Arizona' },
	{ code: 'AR', name: 'Arkansas' },
	{ code: 'CA', name: 'California' },
	{ code: 'CO', name: 'Colorado' },
	{ code: 'CT', name: 'Connecticut' },
	{ code: 'DE', name: 'Delaware' },
	{ code: 'DC', name: 'District of Columbia' },
	{ code: 'FL', name: 'Florida' },
	{ code: 'GA', name: 'Georgia' },
	{ code: 'HI', name: 'Hawaii' },
	{ code: 'ID', name: 'Idaho' },
	{ code: 'IL', name: 'Illinois' },
	{ code: 'IN', name: 'Indiana' },
	{ code: 'IA', name: 'Iowa' },
	{ code: 'KS', name: 'Kansas' },
	{ code: 'KY', name: 'Kentucky' },
	{ code: 'LA', name: 'Louisiana' },
	{ code: 'ME', name: 'Maine' },
	{ code: 'MD', name: 'Maryland' },
	{ code: 'MA', name: 'Massachusetts' },
	{ code: 'MI', name: 'Michigan' },
	{ code: 'MN', name: 'Minnesota' },
	{ code: 'MS', name: 'Mississippi' },
	{ code: 'MO', name: 'Missouri' },
	{ code: 'MT', name: 'Montana' },
	{ code: 'NE', name: 'Nebraska' },
	{ code: 'NV', name: 'Nevada' },
	{ code: 'NH', name: 'New Hampshire' },
	{ code: 'NJ', name: 'New Jersey' },
	{ code: 'NM', name: 'New Mexico' },
	{ code: 'NY', name: 'New York' },
	{ code: 'NC', name: 'North Carolina' },
	{ code: 'ND', name: 'North Dakota' },
	{ code: 'OH', name: 'Ohio' },
	{ code: 'OK', name: 'Oklahoma' },
	{ code: 'OR', name: 'Oregon' },
	{ code: 'PA', name: 'Pennsylvania' },
	{ code: 'RI', name: 'Rhode Island' },
	{ code: 'SC', name: 'South Carolina' },
	{ code: 'SD', name: 'South Dakota' },
	{ code: 'TN', name: 'Tennessee' },
	{ code: 'TX', name: 'Texas' },
	{ code: 'UT', name: 'Utah' },
	{ code: 'VT', name: 'Vermont' },
	{ code: 'VA', name: 'Virginia' },
	{ code: 'WA', name: 'Washington' },
	{ code: 'WV', name: 'West Virginia' },
	{ code: 'WI', name: 'Wisconsin' },
	{ code: 'WY', name: 'Wyoming' }
];

const US_STATE_CODES = new Set(US_STATES.map((entry) => entry.code));

let cachedCountries: readonly CountryOption[] | null = null;
let cachedCountryNames: ReadonlyMap<string, string> | null = null;

/** English display names for every supported country code, sorted alphabetically. */
export function countriesByName(): readonly CountryOption[] {
	if (cachedCountries !== null) return cachedCountries;
	const display =
		typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
			? new Intl.DisplayNames('en', { type: 'region' })
			: null;
	cachedCountries = COUNTRY_CODES.map((code) => ({
		code,
		name: display?.of(code) ?? code
	})).sort((a, b) => a.name.localeCompare(b.name, 'en'));
	return cachedCountries;
}

/** canonical English name when `input` matches a supported country name case-insensitively. */
export function matchCountryName(input: string): string | null {
	const trimmed = input.trim();
	if (trimmed.length === 0 || trimmed.length > MAX_COUNTRY) return null;
	if (cachedCountryNames === null) {
		cachedCountryNames = new Map(
			countriesByName().map((country) => [country.name.toLowerCase(), country.name])
		);
	}
	return cachedCountryNames.get(trimmed.toLowerCase()) ?? null;
}

export function isUnitedStates(country: string): boolean {
	return matchCountryName(country) === UNITED_STATES;
}

export function isUsStateCode(code: string): boolean {
	return US_STATE_CODES.has(code.trim());
}
