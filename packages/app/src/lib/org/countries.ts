// the countries an organization's headquarters is picked from. the profile stores a country as the
// words a receipt prints rather than as a code (`country` on `org_profile`,
// $lib/server/db/schema.ts), so a pick posts the name.

/** ISO 3166-1's codes, and Kosovo's `XK`. */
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

export type Country = { readonly code: string; readonly name: string };

/**
 * every country under its English name, in the names' order. a loader calls it and sends the answer:
 * a browser's own names can differ from the server's, and a list drawn from both would not hydrate.
 */
export function countriesByName(): Country[] {
	const names = new Intl.DisplayNames('en', { type: 'region' });
	return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
		a.name.localeCompare(b.name, 'en')
	);
}

/**
 * the select's lines for a box holding `held`. a held code or name keeps its own spelling as its
 * country's value, so drawing the box changes nothing that is stored; words that name no country
 * here are a line of their own, and a blank box opens on a line asking for one.
 */
export function countryChoices(
	countries: readonly Country[],
	held: string
): { readonly value: string; readonly label: string }[] {
	const wanted = held.trim().toLowerCase();
	const holds = ({ code, name }: Country) =>
		wanted === code.toLowerCase() || wanted === name.toLowerCase();
	const lines = countries.map((country) => ({
		value: holds(country) ? held : country.name,
		label: country.name
	}));
	if (wanted === '') return [{ value: '', label: 'Choose a country' }, ...lines];
	return countries.some(holds) ? lines : [{ value: held, label: held }, ...lines];
}
