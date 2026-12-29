import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ruleOf, rulesIn, sheet } from '../../styles/sheet-rule.testing';
import { render } from '../render.testing';
import { ChoiceChips, type ChoiceChipsProps } from './ChoiceChips.jsx';

// what a question drawn as chips is besides its look: native radios or checkboxes in one named
// group, so the platform's own keys walk it and a form submits it; the hint each control is
// described by; the taken chip's tint and edge, which with no tick drawn is the whole of what says
// a chip is taken; the cards a choice with a line under it is drawn as; the group's refusal; and the Other chip, whose
// box opens with it, closes with it, and submits under a name of its own.
//
// the arrow keys inside a radio group and Space on a checkbox are the platform's, which happy-dom
// does not walk; what is asserted is the markup that hands them to the platform.

const WHO = [
	{ value: 'Local families', label: 'Local families' },
	{ value: 'Children', label: 'Children' },
	{ value: 'Animals', label: 'Animals' }
];

function Bound(props: Partial<ChoiceChipsProps>) {
	return (
		<form>
			<ChoiceChips
				id="who"
				name="who"
				legend="Who do your gifts mostly help?"
				options={WHO}
				other={{ name: 'who:other', placeholder: 'In your words' }}
				{...props}
			/>
		</form>
	);
}

function submitted(root: HTMLElement): string[] {
	const form = root.querySelector('form');
	if (form === null) throw new Error('the case drew no form to read');
	return [...new FormData(form)].map(([name, value]) => `${name}=${String(value)}`);
}

function chip(root: HTMLElement, words: string): HTMLInputElement {
	const label = [...root.querySelectorAll('label')].find((one) => one.textContent === words);
	const input = label?.querySelector('input');
	if (!input) throw new Error(`no chip reading ${words}`);
	return input;
}

/** the text of every element an `aria-describedby` names, in order. */
function describedBy(input: Element): string[] {
	return (input.getAttribute('aria-describedby') ?? '')
		.split(' ')
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent ?? `(nothing answers ${id})`);
}

const KINDS = [
	{ value: 'year_end', label: 'Year-end appeal', description: 'The giving-season ask' },
	{ value: 'emergency', label: 'Emergency response', description: 'A crisis, right now' }
];

const otherBox = (root: HTMLElement) => root.querySelector<HTMLInputElement>('input[type="text"]');

async function take(input: HTMLInputElement) {
	await act(async () => {
		input.focus();
		input.click();
	});
}

describe('choice chips mounted into a document', () => {
	it('are native radios in one fieldset named by the question, each named by its own words', () => {
		const root = render(Bound, {});
		const group = root.querySelector('fieldset');

		expect(group?.querySelector('legend')?.textContent).toBe('Who do your gifts mostly help?');
		const radios = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
		expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual([
			'Local families',
			'Children',
			'Animals',
			'Other'
		]);
		expect(new Set(radios.map((radio) => radio.name))).toEqual(new Set(['who']));
		expect(radios.every((radio) => radio.closest('fieldset') === group)).toBe(true);
	});

	it('are checkboxes when several may be taken, and submit each one taken', async () => {
		const root = render(Bound, { type: 'checkbox', other: undefined });
		await take(chip(root, 'Children'));
		await take(chip(root, 'Animals'));

		expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
		expect(submitted(root)).toEqual(['who=Children', 'who=Animals']);
	});

	it('take one at a time as radios', async () => {
		const root = render(Bound, {});
		await take(chip(root, 'Children'));
		await take(chip(root, 'Animals'));

		expect(submitted(root)).toEqual(['who=Animals']);
	});

	it('draw the answer their caller holds, and hand a press to it without taking it themselves', async () => {
		const onChange = vi.fn();
		const root = render(Bound, {
			other: undefined,
			options: WHO.map((one) => ({ ...one, checked: one.value === 'Children', onChange }))
		});
		await take(chip(root, 'Animals'));

		expect(onChange).toHaveBeenCalledOnce();
		expect(onChange.mock.calls[0]?.[0].target.value).toBe('Animals');
		expect(submitted(root)).toEqual(['who=Children']);
	});

	it('describe every control by the hint', () => {
		const root = render(Bound, { hint: 'Pick the closest.' });
		const hint = root.querySelector('.adm-hint');

		expect(hint?.textContent).toBe('Pick the closest.');
		for (const input of root.querySelectorAll('input')) {
			expect(input.getAttribute('aria-describedby')).toBe(hint?.id);
		}
	});

	it('draw a choice’s note only while it is taken, and describe that chip by it either way', () => {
		const note = 'Every cat and dog in the county.';
		const options = WHO.map((one) => (one.value === 'Animals' ? { ...one, note } : one));

		for (const taken of ['Children', 'Animals']) {
			const root = render(Bound, { options, other: undefined, taken });
			const lines = [...root.querySelectorAll<HTMLElement>('.adm-hint')];
			expect(lines.map((line) => line.hidden)).toEqual([taken !== 'Animals']);
			expect(describedBy(chip(root, 'Animals'))).toEqual([note]);
			expect(describedBy(chip(root, 'Children'))).toEqual([]);
		}
	});

	describe('the tick no chip draws', () => {
		// a taken chip is told by its tint and its edge, and a question taking several answers says
		// so in its hint, so a checkbox chip is drawn as a radio chip is.
		it.each([
			['checkbox', { type: 'checkbox' }],
			['radio', {}],
			['checkbox card', { type: 'checkbox', options: KINDS, other: undefined, cards: true }],
			['radio card', { options: KINDS, other: undefined, cards: true }]
		] as const)('stands in no %s chip', (_, props) => {
			const root = render(Bound, props);

			expect(root.querySelectorAll('label.adm-choicechip').length).toBeGreaterThan(0);
			expect(root.querySelector('.adm-choicechip__tick')).toBeNull();
		});
	});

	describe('the taken chip', () => {
		// the sheet's rule is keyed on the control inside the label, so the markup is what the case
		// matches it against, and the rule is what the case reads the look from.
		const TAKEN = '.adm-choicechip:has(input:checked)';

		it('is the one chip the taken rule matches', async () => {
			const root = render(Bound, {});
			await take(chip(root, 'Children'));

			const matched = [...root.querySelectorAll('label.adm-choicechip')]
				.filter((label) => label.matches(TAKEN))
				.map((label) => label.textContent);
			expect(matched).toEqual(['Children']);
		});

		it('paints the accent’s selected step inside the accent edge, under the accent’s deep ink', () => {
			const taken = ruleOf(sheet('adm.css'), TAKEN);

			expect([taken.get('background'), taken.get('border-color'), taken.get('color')]).toEqual([
				'var(--admin-accent-selected)',
				'var(--admin-accent-edge)',
				'var(--admin-accent-deep)'
			]);
		});

		it('still answers a pointer, its edge stepping to the accent’s hovered border', () => {
			const css = sheet('adm.css');
			// the pinned twin stands last in the pointer's own list, so a specimen draws what a pointer does.
			const pointer = rulesIn(css).find((rule) =>
				rule.selector.split(',').some((one) => one.trim() === `${TAKEN}:hover`)
			);
			expect(pointer?.selector.split(',').map((one) => one.trim())).toEqual([
				`${TAKEN}:hover`,
				`${TAKEN}.is-hover`
			]);
			const hovered = pointer?.stated ?? new Map<string, string>();
			expect(hovered.get('border-color')).toBe('var(--admin-accent-edge-hover)');
			// the selected step is the top of the element ladder, so the ground stays on it.
			expect(hovered.get('background')).toBeUndefined();
		});

		it('rings a focused taken chip outside a band of its ground, never flush on its accent edge', () => {
			const css = sheet('adm.css');
			const ring = ruleOf(css, '.adm-choicechip:has(input:checked.is-focus)').get('box-shadow');
			expect(ring).toBe(
				'0 0 0 var(--admin-border-width) var(--_ground, var(--admin-page)), 0 0 0 calc(var(--admin-border-width) + var(--admin-focus-width)) var(--admin-focus-ring)'
			);
		});
	});

	describe('as cards', () => {
		it('draws each choice as its label over its line, named by the label and described by the line', () => {
			const root = render(Bound, { options: KINDS, other: undefined, cards: true });
			const radios = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];

			expect(root.querySelector('.adm-choicechips--cards')).not.toBeNull();
			expect(
				radios
					.map((radio) => document.getElementById(radio.getAttribute('aria-labelledby') ?? ''))
					.map((label) => label?.textContent)
			).toEqual(['Year-end appeal', 'Emergency response']);
			expect(radios.map(describedBy)).toEqual([['The giving-season ask'], ['A crisis, right now']]);
			expect(
				[...root.querySelectorAll('.adm-choicechip__desc')].map((line) => line.textContent)
			).toEqual(['The giving-season ask', 'A crisis, right now']);
		});

		it('say a refusal between the question and the cards, so it is on screen above the first', () => {
			const root = render(Bound, {
				options: KINDS,
				other: undefined,
				cards: true,
				error: 'pick one'
			});
			const said = root.querySelector('.adm-field__error');
			const grid = root.querySelector('.adm-choicechips');
			const legend = root.querySelector('legend');
			if (said === null || grid === null || legend === null) throw new Error('nothing to order');

			expect(legend.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			expect(said.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		});

		it('bring the card the focus lands on into view, the first under the refusal while there is one', () => {
			const shown = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
			const root = render(Bound, {
				options: KINDS,
				other: undefined,
				cards: true,
				error: 'pick one'
			});
			const card = (value: string) => {
				const radio = root.querySelector<HTMLInputElement>(`input[value="${value}"]`);
				if (radio === null) throw new Error(`no ${value} card`);
				return radio;
			};

			act(() => card('year_end').focus());
			expect(shown.mock.contexts).toEqual([
				root.querySelector('.adm-field__error'),
				card('year_end').closest('label')
			]);

			shown.mockClear();
			act(() => card('emergency').focus());
			expect(shown.mock.contexts).toEqual([card('emergency').closest('label')]);
			expect(shown.mock.calls).toEqual([[{ block: 'nearest' }]]);
		});

		it('submit the value of the one taken', async () => {
			const root = render(Bound, { options: KINDS, other: undefined, cards: true });
			const emergency = root.querySelector<HTMLInputElement>('input[value="emergency"]');
			if (emergency === null) throw new Error('no emergency card');
			await take(emergency);

			expect(submitted(root)).toEqual(['who=emergency']);
		});
	});

	describe('refused', () => {
		it('says it after the chips in a row of chips', () => {
			const root = render(Bound, { error: 'required' });
			const said = root.querySelector('.adm-field__error');
			const row = root.querySelector('.adm-choicechips');
			if (said === null || row === null) throw new Error('nothing to order');

			expect(row.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		});

		it('says why once under the group, and marks and describes every control by it', () => {
			const root = render(Bound, { hint: 'Pick the closest.', error: 'required' });
			const said = root.querySelectorAll('.adm-field__error');

			expect(said).toHaveLength(1);
			expect(said[0]?.textContent).toBe('required');
			expect(said[0]?.closest('fieldset')).toBe(root.querySelector('fieldset'));
			for (const input of root.querySelectorAll('input')) {
				expect(input.getAttribute('aria-invalid')).toBe('true');
				expect(describedBy(input)).toEqual(['Pick the closest.', 'required']);
			}
		});

		it('marks nothing while there is no refusal', () => {
			const root = render(Bound, {});

			expect(root.querySelector('.adm-field__error')).toBeNull();
			expect(root.querySelector('[aria-invalid]')).toBeNull();
		});
	});

	describe('the Other chip', () => {
		it('names its box by the question and its own words', async () => {
			const root = render(Bound, {});
			await take(chip(root, 'Other'));
			const names = (otherBox(root)?.getAttribute('aria-labelledby') ?? '')
				.split(' ')
				.map((id) => document.getElementById(id)?.textContent);

			expect(names.join(' ')).toBe('Who do your gifts mostly help? Other');
		});

		it('opens its box when taken, and leaves the focus on the chip', async () => {
			const root = render(Bound, {});
			expect(otherBox(root)).toBeNull();

			const other = chip(root, 'Other');
			await take(other);

			const box = otherBox(root);
			expect(box).not.toBeNull();
			expect(box?.placeholder).toBe('In your words');
			expect(document.activeElement).toBe(other);
		});

		it('submits empty under the group, and its words under a name of their own', async () => {
			const root = render(Bound, {});
			await take(chip(root, 'Other'));
			const box = otherBox(root);
			if (box === null) throw new Error('no Other box');
			act(() => {
				box.value = 'Veterans';
			});

			expect(submitted(root)).toEqual(['who=', 'who:other=Veterans']);
		});

		it('closes its box, words and all, when another radio is taken', async () => {
			const root = render(Bound, {});
			await take(chip(root, 'Other'));
			await take(chip(root, 'Children'));

			expect(otherBox(root)).toBeNull();
			expect(submitted(root)).toEqual(['who=Children']);
		});

		it('closes its box when unticked among checkboxes', async () => {
			const root = render(Bound, { type: 'checkbox' });
			const other = chip(root, 'Other');
			await take(other);
			expect(otherBox(root)).not.toBeNull();

			await take(other);
			expect(otherBox(root)).toBeNull();
		});
	});
});
