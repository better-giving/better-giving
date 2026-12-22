import { FloatingField, InputGroup } from '@better-giving/operator/components/forms/InputGroup';

/*
 * separate 56px inset-floating-label boxes in an 8px grid, in both container breakpoints
 * (`address` at 36rem, `pair` at 20rem) and every resting, filled, optional and per-box error
 * state.
 *
 * the error specimen pairs an invalid box with a valid sibling on the same row (`City` beside
 * `State, province or county`, `Postal code` beside `Country`) to show `align-items: flex-start`
 * holding the valid box at 56px while the refusal sits 4px under the invalid one.
 */
export default function FormsInputGroupPreview() {
	return (
		<div className="adm-stack">
			<InputGroup legend="Address on receipts">
				<FloatingField
					id="forms-ig-filled-street"
					label="Street"
					span={2}
					autoComplete="address-line1"
					defaultValue="1420 NW Flanders St"
				/>
				<FloatingField
					id="forms-ig-filled-line2"
					label="Suite, floor or unit"
					optional
					span={2}
					autoComplete="address-line2"
					defaultValue="Suite 302"
				/>
				<FloatingField
					id="forms-ig-filled-city"
					label="City"
					autoComplete="address-level2"
					defaultValue="Portland"
				/>
				<FloatingField
					id="forms-ig-filled-region"
					label="State, province or county"
					optional
					autoComplete="address-level1"
					defaultValue="Oregon"
				/>
				<FloatingField
					id="forms-ig-filled-postal"
					label="Postal code"
					optional
					autoComplete="postal-code"
					defaultValue="97209"
				/>
				<FloatingField
					id="forms-ig-filled-country"
					label="Country"
					autoComplete="country-name"
					defaultValue="United States"
				/>
			</InputGroup>

			<InputGroup legend="Address on receipts (empty and optional)">
				<FloatingField id="forms-ig-empty-street" label="Street" span={2} />
				<FloatingField id="forms-ig-empty-line2" label="Suite, floor or unit" optional span={2} />
				<FloatingField id="forms-ig-empty-city" label="City" />
				<FloatingField id="forms-ig-empty-region" label="State, province or county" optional />
				<FloatingField id="forms-ig-empty-postal" label="Postal code" optional />
				<FloatingField id="forms-ig-empty-country" label="Country" />
			</InputGroup>

			<InputGroup legend="Address on receipts (per-box errors)">
				<FloatingField
					id="forms-ig-err-street"
					label="Street"
					span={2}
					defaultValue="1240 Martin Luther King Jr. Boulevard, North Community Services Wing"
				/>
				<FloatingField
					id="forms-ig-err-line2"
					label="Suite, floor or unit"
					optional
					span={2}
					defaultValue="Building B, West Annex, Floor 4"
				/>
				<FloatingField id="forms-ig-err-city" label="City" error="required" />
				<FloatingField
					id="forms-ig-err-region"
					label="State, province or county"
					optional
					defaultValue="North Carolina"
				/>
				<FloatingField
					id="forms-ig-err-postal"
					label="Postal code"
					optional
					defaultValue="97209-4410-EXTRA-LONG"
					error="This is 21 characters, over the 20-character limit."
				/>
				<FloatingField id="forms-ig-err-country" label="Country" defaultValue="United States" />
			</InputGroup>

			<InputGroup legend="Your name" variant="pair">
				<FloatingField id="forms-ig-pair-first" label="First name" defaultValue="Hannah" />
				<FloatingField id="forms-ig-pair-last" label="Last name" defaultValue="Okafor" />
			</InputGroup>

			<InputGroup variant="pair" aria-label="Your name">
				<FloatingField id="forms-ig-unlegended-a" label="First name" />
				<FloatingField id="forms-ig-unlegended-b" label="Last name" optional />
			</InputGroup>

			<InputGroup legend="Disabled, read-only and group-refused states">
				<FloatingField id="forms-ig-disabled-empty" label="Street" disabled />
				<FloatingField
					id="forms-ig-disabled-filled"
					label="City"
					defaultValue="Portland"
					disabled
				/>
				<FloatingField
					id="forms-ig-readonly"
					label="Country"
					defaultValue="United States"
					readOnly
				/>
				<FloatingField
					id="forms-ig-refused-no-err"
					label="Postal code"
					optional
					defaultValue="97209"
					aria-invalid="true"
				/>
			</InputGroup>

			<FloatingField
				id="forms-ig-standalone"
				label="Custodian"
				defaultValue="Fidelity Charitable"
			/>
		</div>
	);
}
