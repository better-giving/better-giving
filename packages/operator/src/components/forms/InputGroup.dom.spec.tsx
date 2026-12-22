import { describe, expect, it } from 'vitest';
import { render } from '../render.testing';
import { FloatingField, InputGroup } from './InputGroup.jsx';

/** the ids a box's description names, in the order it names them. */
function describedBy(root: HTMLElement): string[] {
	const tokens = root.querySelector('input')?.getAttribute('aria-describedby');
	return tokens === null || tokens === undefined || tokens === '' ? [] : tokens.split(' ');
}

/** the classes an element carries, as a list a case can ask about one at a time. */
function classesOf(element: Element | null): string[] {
	return (element?.getAttribute('class') ?? '').split(' ').filter(Boolean);
}

describe('an input group mounted into a document', () => {
	it('renders the registry fieldset, legend and address grid by default', () => {
		const root = render(InputGroup, {
			legend: 'Address on receipts',
			children: <FloatingField id="street" label="Street" span={2} />
		});

		const fieldset = root.querySelector('fieldset');
		expect(classesOf(fieldset)).toEqual(['ds-input-group-fieldset']);
		expect(fieldset?.querySelector('legend')?.className).toBe('ds-input-group-legend');
		expect(fieldset?.querySelector('legend')?.textContent).toBe('Address on receipts');
		expect(classesOf(fieldset?.querySelector(':scope > div') ?? null)).toEqual(['ds-input-group']);
	});

	it('renders the pair grid modifier when variant is pair', () => {
		const root = render(InputGroup, {
			legend: 'Your name',
			variant: 'pair',
			children: (
				<>
					<FloatingField id="first" label="First name" />
					<FloatingField id="last" label="Last name" />
				</>
			)
		});

		expect(classesOf(root.querySelector('fieldset > div'))).toEqual([
			'ds-input-group',
			'ds-input-group-pair'
		]);
	});

	it('omits the legend element when no legend is given', () => {
		const root = render(InputGroup, {
			children: <FloatingField id="city" label="City" />
		});

		expect(root.querySelector('fieldset')?.className).toBe('ds-input-group-fieldset');
		expect(root.querySelector('legend')).toBeNull();
	});

	it('forwards fieldset attributes and merges className onto the root fieldset', () => {
		const root = render(InputGroup, {
			variant: 'pair',
			className: 'adm-custom-group',
			'aria-label': 'Your name',
			'aria-describedby': 'group-err',
			disabled: true,
			children: <FloatingField id="first" label="First name" />
		});

		const fieldset = root.querySelector('fieldset');
		expect(classesOf(fieldset)).toEqual(['ds-input-group-fieldset', 'adm-custom-group']);
		expect(fieldset?.getAttribute('aria-label')).toBe('Your name');
		expect(fieldset?.getAttribute('aria-describedby')).toBe('group-err');
		expect(fieldset?.hasAttribute('disabled')).toBe(true);
	});
});

describe('a floating field mounted into a document', () => {
	it('pairs its input and inset label with the registry and operator classes', () => {
		const root = render(FloatingField, {
			id: 'org-street',
			label: 'Street',
			autoComplete: 'address-line1',
			className: 'adm-num'
		});

		const item = root.firstElementChild;
		const box = item?.querySelector('.ds-float-box');
		const input = box?.querySelector('input');
		const label = box?.querySelector('label');

		expect(classesOf(item)).toEqual(['ds-group-item']);
		expect(input?.getAttribute('id')).toBe('org-street');
		expect(input?.getAttribute('type')).toBe('text');
		expect(input?.getAttribute('placeholder')).toBe(' ');
		expect(input?.getAttribute('data-manual-invalid')).toBe('');
		expect(input?.getAttribute('aria-required')).toBe('true');
		expect(input?.getAttribute('autocomplete')).toBe('address-line1');
		expect(classesOf(input ?? null)).toEqual(['ds-float-input', 'adm-float-input', 'adm-num']);
		expect(label?.getAttribute('for')).toBe('org-street');
		expect(label?.className).toBe('ds-float-label');
		expect(label?.textContent).toBe('Street');
		expect(label?.hasAttribute('data-required')).toBe(false);
	});

	it('adds ds-group-span-2 when span is 2', () => {
		const root = render(FloatingField, { id: 'org-street', label: 'Street', span: 2 });

		expect(classesOf(root.firstElementChild)).toEqual(['ds-group-item', 'ds-group-span-2']);
	});

	it('marks an optional label with data-required="false" and omits aria-required', () => {
		const root = render(FloatingField, {
			id: 'org-line2',
			label: 'Suite, floor or unit',
			optional: true
		});

		expect(root.querySelector('label')?.getAttribute('data-required')).toBe('false');
		expect(root.querySelector('input')?.hasAttribute('aria-required')).toBe(false);
	});

	it('omits aria-required without marking the label optional when native required is set', () => {
		const root = render(FloatingField, {
			id: 'org-street',
			label: 'Street',
			required: true
		});

		expect(root.querySelector('input')?.hasAttribute('required')).toBe(true);
		expect(root.querySelector('input')?.hasAttribute('aria-required')).toBe(false);
		expect(root.querySelector('label')?.hasAttribute('data-required')).toBe(false);
	});

	it('respects an explicit aria-required="false" override verbatim', () => {
		const root = render(FloatingField, {
			id: 'org-street',
			label: 'Street',
			'aria-required': 'false'
		});

		expect(root.querySelector('input')?.getAttribute('aria-required')).toBe('false');
	});

	it('respects an explicit aria-required="true" override verbatim on an optional box', () => {
		const root = render(FloatingField, {
			id: 'org-line2',
			label: 'Suite, floor or unit',
			optional: true,
			'aria-required': 'true'
		});

		expect(root.querySelector('input')?.getAttribute('aria-required')).toBe('true');
	});

	it('omits the error paragraph and refusal attributes when valid', () => {
		const root = render(FloatingField, { id: 'org-city', label: 'City' });
		const input = root.querySelector('input');

		expect(root.querySelector('p')).toBeNull();
		expect(input?.hasAttribute('aria-invalid')).toBe(false);
		expect(input?.hasAttribute('aria-describedby')).toBe(false);
		expect(input?.hasAttribute('aria-errormessage')).toBe(false);
	});

	it('announces a per-box error and links aria-invalid, aria-describedby and aria-errormessage', () => {
		const root = render(FloatingField, {
			id: 'org-city',
			label: 'City',
			error: 'required'
		});
		const input = root.querySelector('input');
		const err = root.querySelector('p.ds-field-err');

		expect(err?.getAttribute('id')).toBe('org-city-err');
		expect(err?.getAttribute('role')).toBe('alert');
		expect(err?.querySelector('span')?.textContent).toBe('required');
		expect(input?.getAttribute('aria-invalid')).toBe('true');
		expect(describedBy(root)).toEqual(['org-city-err']);
		expect(input?.getAttribute('aria-errormessage')).toBe('org-city-err');
	});

	it('merges and deduplicates caller aria-describedby with the error id', () => {
		const root = render(FloatingField, {
			id: 'org-postal',
			label: 'Postal code',
			error: 'This is 25 characters, over the 20-character limit.',
			'aria-describedby': 'group-note org-postal-err extra-note group-note'
		});

		expect(describedBy(root)).toEqual(['org-postal-err', 'group-note', 'extra-note']);
	});

	it('preserves caller aria-describedby when there is no error', () => {
		const root = render(FloatingField, {
			id: 'org-postal',
			label: 'Postal code',
			'aria-describedby': 'group-note'
		});

		expect(describedBy(root)).toEqual(['group-note']);
		expect(root.querySelector('input')?.hasAttribute('aria-errormessage')).toBe(false);
	});

	it('marks the box invalid when aria-invalid is stated without an error message and preserves caller aria-errormessage', () => {
		const root = render(FloatingField, {
			id: 'org-city',
			label: 'City',
			'aria-invalid': 'true',
			'aria-errormessage': 'group-err'
		});
		const input = root.querySelector('input');

		expect(input?.getAttribute('aria-invalid')).toBe('true');
		expect(input?.getAttribute('aria-errormessage')).toBe('group-err');
		expect(root.querySelector('p')).toBeNull();
	});

	it('forwards a custom text input type', () => {
		const root = render(FloatingField, {
			id: 'org-email',
			label: 'Email',
			type: 'email'
		});

		expect(root.querySelector('input')?.getAttribute('type')).toBe('email');
	});

	it('normalizes boolean aria-invalid={true} to "true"', () => {
		const root = render(FloatingField, {
			id: 'org-email',
			label: 'Email',
			'aria-invalid': true
		});

		expect(root.querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
	});

	it('treats aria-invalid="false" as valid and omits aria-invalid and aria-errormessage', () => {
		const root = render(FloatingField, {
			id: 'org-city',
			label: 'City',
			'aria-invalid': 'false',
			'aria-errormessage': 'stale-err'
		});
		const input = root.querySelector('input');

		expect(input?.hasAttribute('aria-invalid')).toBe(false);
		expect(input?.hasAttribute('aria-errormessage')).toBe(false);
	});

	it('marks the box invalid with its error id when error is given alongside aria-invalid={false}', () => {
		const root = render(FloatingField, {
			id: 'org-street',
			label: 'Street',
			error: 'required',
			'aria-invalid': false
		});
		const input = root.querySelector('input');

		expect(input?.getAttribute('aria-invalid')).toBe('true');
		expect(input?.getAttribute('aria-errormessage')).toBe('org-street-err');
	});
});
