import { PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { Button } from '@better-giving/operator/components/controls/Button';
import {
	LOCK_ACTION_CLASS,
	LockNote,
	type SectionLock
} from '@better-giving/operator/components/forms/LockedSection';
import { href, Link } from 'react-router';
import { EVERY_WAY_TO_GIVE, type GivingChoice, methodsWithBenefit } from '$lib/forms/giving-choice';
import { MethodMark } from '../method-mark';
import { focusOneTime } from './form-ways-to-give';

/**
 * what a benefit waits on while no gift can carry one, on a donation form's screen and its
 * campaign's: a one-time gift by a method that takes a benefit, ticked in the list above it, or
 * offered by the site where the list has none to tick. a screen locks only an empty benefit, so one
 * already written stays in reach.
 */
export function benefitLock(
	offered: GivingChoice,
	/** whether the reader can open Payments. */
	deployer: boolean
): SectionLock {
	const inList = methodsWithBenefit(offered);
	const methods = inList.length === 0 ? methodsWithBenefit(EVERY_WAY_TO_GIVE) : inList;
	const [only, ...others] = methods;
	const need = (by: string) => (
		<>
			A benefit needs <span className="adm-nowrap">one-time</span> gifts by {by}
		</>
	);
	return {
		...(only !== undefined && others.length === 0
			? { need: need(PAYMENT_METHOD_LABELS[only]) }
			: {
					need: need('at least one of these'),
					options: methods.map((method) => ({
						key: method,
						mark: <MethodMark method={method} />,
						label: PAYMENT_METHOD_LABELS[method]
					}))
				}),
		answer:
			inList.length > 0 ? (
				<Button
					type="button"
					variant="primary"
					className={LOCK_ACTION_CLASS}
					onClick={() => focusOneTime(inList)}
				>
					Go to Ways to give
				</Button>
			) : deployer ? (
				<Button
					as={Link}
					to={href('/admin/payments')}
					variant="primary"
					className={LOCK_ACTION_CLASS}
				>
					Go to Payments
				</Button>
			) : (
				<LockNote>Ask whoever set up this site to turn one on.</LockNote>
			)
	};
}
