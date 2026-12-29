import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { DonorAddressCard, type DonorAddressCardProps } from './donor-address-card';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(tree: ReactNode) {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return {
		root,
		rerender(next: ReactNode) {
			act(() => mounted.render(next));
		}
	};
}

function props(over: Partial<DonorAddressCardProps> = {}): DonorAddressCardProps {
	return {
		enabled: false,
		pendingEnabled: undefined,
		refusal: undefined,
		onChange: vi.fn(),
		...over
	};
}

const toggle = (root: HTMLElement) => {
	const input = root.querySelector('input[role="switch"]');
	if (!(input instanceof HTMLInputElement)) throw new Error('no switch input');
	return input;
};

const describedText = (el: Element) =>
	(el.getAttribute('aria-describedby') ?? '')
		.split(/\s+/)
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent ?? '');

const statusText = (root: HTMLElement) => root.querySelector('[role="status"]')?.textContent;
const alertText = (root: HTMLElement) => root.querySelector('[role="alert"]')?.textContent;

describe('DonorAddressCard', () => {
	it('names the card and wires the switch to its visible label and hint', () => {
		const { root } = mount(createElement(DonorAddressCard, props()));
		const section = root.querySelector('section');
		const input = toggle(root);
		const labelId = input.getAttribute('aria-labelledby') ?? '';

		expect(
			document.getElementById(section?.getAttribute('aria-labelledby') ?? '')?.textContent
		).toBe('Donations');
		expect(document.getElementById(labelId)?.textContent).toBe(
			'Ask donors for their postal address'
		);
		expect(describedText(input)).toEqual(['Adds five address fields to every donation form.']);
		expect(statusText(root)).toBe('');
		expect(alertText(root)).toBe('');
	});

	it('calls onChange with the next boolean when toggled off or on', () => {
		const onChange = vi.fn();
		const { root, rerender } = mount(createElement(DonorAddressCard, props({ onChange })));

		act(() => toggle(root).click());
		expect(onChange).toHaveBeenLastCalledWith(true);

		rerender(createElement(DonorAddressCard, props({ enabled: true, onChange })));
		act(() => toggle(root).click());
		expect(onChange).toHaveBeenLastCalledWith(false);
	});

	it('holds toggles, keeps the pending value, hides refusal and announces Saving… while saving', () => {
		const onChange = vi.fn();
		const refusal = 'Could not save. Try again.';
		const { root, rerender } = mount(createElement(DonorAddressCard, props({ onChange })));

		expect(statusText(root)).toBe('');

		rerender(
			createElement(
				DonorAddressCard,
				props({ enabled: false, pendingEnabled: true, refusal, onChange })
			)
		);
		const input = toggle(root);
		expect(input.checked).toBe(true);
		expect(input.getAttribute('aria-busy')).toBe('true');
		expect(input.getAttribute('aria-disabled')).toBe('true');
		expect(statusText(root)).toBe('Saving…');
		expect(alertText(root)).toBe('');
		expect(describedText(input)).toEqual(['Adds five address fields to every donation form.']);

		act(() => input.click());
		expect(onChange).not.toHaveBeenCalled();
		expect(input.checked).toBe(true);
	});

	it('shows refusal and links it in aria-describedby when not saving', () => {
		const refusal = 'Could not save. Try again.';
		const { root } = mount(createElement(DonorAddressCard, props({ refusal })));
		const input = toggle(root);

		expect(alertText(root)).toBe(refusal);
		expect(describedText(input)).toEqual([
			'Adds five address fields to every donation form.',
			refusal
		]);
		expect(input.hasAttribute('aria-busy')).toBe(false);
		expect(input.hasAttribute('aria-disabled')).toBe(false);
	});
});
