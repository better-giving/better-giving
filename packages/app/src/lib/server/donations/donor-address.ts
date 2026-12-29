import type { PostalAddress } from '@better-giving/emails';
import { countriesByName } from '../../org/countries';

/** max lengths for a donor postal address, matching `packages/form/src/address.ts`. */
export const DONOR_ADDRESS_MAX = {
	street: 200,
	city: 100,
	state: 100,
	postalCode: 32,
	country: 100
} as const;

export const UNITED_STATES = 'United States';

export type DonorAddressColumns = {
	readonly donorStreet: string | null;
	readonly donorCity: string | null;
	readonly donorState: string | null;
	readonly donorPostalCode: string | null;
	readonly donorCountry: string | null;
};

let cachedCountryNames: ReadonlyMap<string, string> | null = null;

/** canonical English country name when `input` matches a supported country case-insensitively. */
export function matchCountryName(input: string): string | null {
	const trimmed = input.trim();
	if (trimmed === '' || trimmed.length > DONOR_ADDRESS_MAX.country) return null;
	if (cachedCountryNames === null) {
		cachedCountryNames = new Map(
			countriesByName().map((country) => [country.name.toLowerCase(), country.name])
		);
	}
	return cachedCountryNames.get(trimmed.toLowerCase()) ?? null;
}

function trimmedOrNull(value: string | null): string | null {
	if (value === null) return null;
	const trimmed = value.trim();
	return trimmed === '' ? null : trimmed;
}

/** `null` when all five columns are null or blank; otherwise trimmed values. */
export function donorAddressOf(row: DonorAddressColumns): PostalAddress | null {
	const street = trimmedOrNull(row.donorStreet);
	const city = trimmedOrNull(row.donorCity);
	const state = trimmedOrNull(row.donorState);
	const postalCode = trimmedOrNull(row.donorPostalCode);
	const country = trimmedOrNull(row.donorCountry);
	if (
		street === null &&
		city === null &&
		state === null &&
		postalCode === null &&
		country === null
	) {
		return null;
	}
	return { street, city, state, postalCode, country };
}

/** column values for `donation` and `pledge`; all `null` when `address` is `null`. */
export function donorAddressColumns(address: PostalAddress | null): DonorAddressColumns {
	if (address === null) {
		return {
			donorStreet: null,
			donorCity: null,
			donorState: null,
			donorPostalCode: null,
			donorCountry: null
		};
	}
	return {
		donorStreet: trimmedOrNull(address.street),
		donorCity: trimmedOrNull(address.city),
		donorState: trimmedOrNull(address.state),
		donorPostalCode: trimmedOrNull(address.postalCode),
		donorCountry: trimmedOrNull(address.country)
	};
}
