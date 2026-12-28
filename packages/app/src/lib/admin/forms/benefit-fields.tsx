import { Field } from '@better-giving/operator/components/forms/Field';
import type { SectionLock } from '@better-giving/operator/components/forms/LockedSection';
import { PairedFieldset } from '@better-giving/operator/components/forms/PairedFieldset';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import type { SyntheticEvent } from 'react';
import { FORM_FIELD_LABELS } from '$lib/forms/fields';
import { drawAmountEntry, keyInAmountBox, regroupAmountBox } from '../amount-box';
import { MoneyField } from '../page-edit/money-field';
import { type Box, boxProps } from '../use-admin-form';

// what a donor gets back for a gift and what it is worth, as every screen that states it draws it:
// a donation form, a campaign's settings, and a gift entered by hand. the rule is
// `$lib/forms/benefit.ts`, which keys each message to the box whose label it names.

/** what a benefit costs the form that carries one, which no other control on the screen shows. */
export const BENEFIT_LIMITS =
	'With a benefit, the form takes one-time gifts only, and none from stock, crypto, an IRA or a donor-advised fund.';

type BenefitFieldsProps = {
	readonly id: string;
	readonly boxes: { readonly benefit_description: Box; readonly benefit_value_minor: Box };
	readonly currency: string;
	/** `BENEFIT_LIMITS` on a form's settings; absent on a gift, which has nothing left to limit. */
	readonly hint?: string;
	/** the value names its currency at its end, on a screen whose other amounts do. */
	readonly affixed?: boolean;
	/** what the benefit waits on (./benefit-lock.tsx). */
	readonly lock?: SectionLock | undefined;
};

export function BenefitFields({
	id,
	boxes,
	currency,
	hint,
	affixed = false,
	lock
}: BenefitFieldsProps) {
	const { benefit_description: description, benefit_value_minor: value } = boxes;
	const regroup = (event: SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
		regroupAmountBox(event, currency);
	};
	const message = (box: Box) =>
		box.errors?.[0] === undefined ? undefined : <MarkedText text={box.errors[0]} />;
	return (
		<PairedFieldset id={id} legend="What the donor gets back" hint={hint} side lock={lock}>
			<Field
				label={FORM_FIELD_LABELS.benefit_description}
				optional
				placeholder="two gala tickets"
				{...boxProps(description, hint === undefined ? {} : { describedBy: `${id}-hint` })}
				error={message(description)}
			/>
			{affixed ? (
				<MoneyField
					id={value.id}
					name={value.name}
					label={FORM_FIELD_LABELS.benefit_value_minor}
					optional
					currency={currency}
					affix={currency}
					affixAt="end"
					defaultValue={value.defaultValue ?? ''}
					error={value.errors?.[0]}
				/>
			) : (
				<Field
					label={FORM_FIELD_LABELS.benefit_value_minor}
					className="adm-num"
					inputMode="decimal"
					optional
					{...boxProps(value)}
					defaultValue={
						value.defaultValue === undefined
							? undefined
							: drawAmountEntry(value.defaultValue, currency)
					}
					onKeyDown={(event) => keyInAmountBox(event, currency)}
					onInput={regroup}
					onCompositionEnd={regroup}
					error={message(value)}
				/>
			)}
		</PairedFieldset>
	);
}
