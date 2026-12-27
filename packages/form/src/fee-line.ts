import type { FormConfig } from './v1';

/**
 * the line under the fee switch on the review step, drawn while a covered fee adds to the total:
 * what the nonprofit receives for it. `gift` is the amount given, or `null` for a coin gift, whose
 * value moves until it arrives.
 *
 * a file of its own, so a fork that keeps something besides the processing fee from a gift changes
 * the line here and edits no view. an empty answer draws none.
 */
export function coveredFeeLine(config: FormConfig, gift: string | null): string {
	return `${config.orgLegalName} receives ${gift === null ? 'your full gift' : `the full ${gift}`}.`;
}
