// searchable country combobox for the donor postal address group on the details step.
//
// `@zag-js/combobox` driven through `@zag-js/vanilla` owns the WAI-ARIA combobox behavior (live
// filtering, autohighlight, arrow keys, Enter to select, Escape to close, outside-press dismissal).
// `./zag.ts` owns top-layer popover display, CSP-safe style writes, and shadow-root lookup.

import * as zag from '@zag-js/combobox';
import { normalizeProps, VanillaMachine } from '@zag-js/vanilla';
import { countriesByName, matchCountryName, type CountryOption } from './address';
import { glyph } from './glyph';
import { part, partWhen } from './parts';
import { lostWhileOpen, type Props, rootNodeOf, showWhile, spread } from './zag';

export type CountryChoice = {
	readonly value: string;
	readonly maxLength?: number;
	readonly required?: boolean;
	readonly onChange: (value: string) => void;
};

export type CountryCombobox = {
	readonly box: HTMLElement;
	readonly input: HTMLInputElement;
	readonly label: HTMLLabelElement;
	readonly list: HTMLElement;
	readonly status: HTMLElement;
	update(choice: CountryChoice): void;
	close(): void;
	reattached(): void;
	stop(): void;
};

function filterCountries(
	countries: readonly CountryOption[],
	query: string
): readonly CountryOption[] {
	const needle = query.trim().toLowerCase();
	if (needle === '') return countries;
	const prefix: CountryOption[] = [];
	const contains: CountryOption[] = [];
	for (const country of countries) {
		const lower = country.name.toLowerCase();
		if (lower.startsWith(needle)) prefix.push(country);
		else if (lower.includes(needle)) contains.push(country);
	}
	return [...prefix, ...contains];
}

function place(parent: HTMLElement, children: readonly HTMLElement[]): void {
	children.forEach((child, at) => {
		const there = parent.children[at] ?? null;
		if (there !== child) parent.insertBefore(child, there);
	});
	while (parent.children.length > children.length) parent.lastElementChild?.remove();
}

export function createCountryCombobox(
	doc: Document,
	id: string,
	labelText: string
): CountryCombobox {
	const allCountries = countriesByName();
	const codeByName = new Map(allCountries.map((country) => [country.name, country.code]));

	const label = doc.createElement('label');
	label.setAttribute('part', part('label'));
	label.className = 'ds-float-label';
	label.htmlFor = id;
	label.textContent = labelText;

	const input = doc.createElement('input');
	input.id = id;
	input.type = 'text';
	input.setAttribute('part', part('field'));
	input.className = 'ds-float-input address-country-input';
	input.setAttribute('placeholder', ' ');
	input.setAttribute('data-manual-invalid', '');

	const chevron = glyph(doc, 'chevron', 'ds-float-chevron');

	const box = doc.createElement('div');
	box.className = 'ds-float-box';
	box.append(input, label, chevron);

	const content = doc.createElement('div');
	content.setAttribute('part', part('select-list'));
	const empty = doc.createElement('div');
	empty.setAttribute('role', 'option');
	empty.setAttribute('aria-disabled', 'true');
	empty.setAttribute('aria-selected', 'false');
	empty.className = 'address-country-empty';
	empty.textContent = 'No matching countries';
	empty.hidden = true;
	const status = doc.createElement('p');
	status.id = `${id}-status`;
	status.className = 'vh';
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');
	const list = doc.createElement('div');
	list.setAttribute('popover', 'manual');
	list.appendChild(content);

	const rows = new Map<string, { readonly row: HTMLElement; readonly tick: SVGElement }>();
	for (const country of allCountries) {
		const name = doc.createElement('span');
		name.textContent = country.name;
		const tick = glyph(doc, 'tick', 'tick');
		const row = doc.createElement('div');
		row.append(name, tick);
		rows.set(country.name, { row, tick });
	}

	let current: CountryChoice | null = null;
	let query = '';
	let filtering = false;
	let outside: AbortController | null = null;
	let listed: {
		readonly query: string;
		readonly filtering: boolean;
		readonly items: readonly CountryOption[];
		readonly collection: ReturnType<typeof zag.collection<CountryOption>>;
	} | null = null;

	const listing = () => {
		if (listed?.query === query && listed.filtering === filtering) return listed;
		const items = filtering ? filterCountries(allCountries, query) : allCountries;
		listed = {
			query,
			filtering,
			items,
			collection: zag.collection({
				items: [...items],
				itemToValue: (item) => item.name,
				itemToString: (item) => item.name
			})
		};
		return listed;
	};

	const machine = new VanillaMachine(zag.machine, () => {
		const matched = current === null ? null : matchCountryName(current.value);
		return {
			id,
			ids: {
				root: `${id}-root`,
				label: `${id}-label`,
				control: `${id}-control`,
				input: id,
				positioner: `${id}-positioner`,
				content: `${id}-list`,
				item: (value: string) => `${id}-option-${codeByName.get(value) ?? value}`
			},
			getRootNode: rootNodeOf(input, doc),
			collection: listing().collection,
			value: matched === null ? [] : [matched],
			inputValue: current?.value ?? '',
			inputBehavior: 'autohighlight' as const,
			selectionBehavior: 'replace' as const,
			allowCustomValue: true,
			openOnClick: true,
			openOnChange: true,
			closeOnSelect: true,
			positioning: {
				placement: 'bottom-start' as const,
				strategy: 'fixed' as const,
				gutter: 0,
				sameWidth: true
			},
			onInputValueChange: ({ inputValue, reason }: zag.InputValueChangeDetails) => {
				// ignore stale queued microtasks when blur or selection already updated `input.value`.
				if (reason !== 'input-change' || inputValue !== input.value) return;
				query = inputValue;
				filtering = true;
				if (inputValue !== current?.value) current?.onChange(inputValue);
				publish();
			},
			onSelect: ({ itemValue }: zag.SelectionDetails) => {
				query = itemValue;
				filtering = false;
				if (itemValue !== current?.value) current?.onChange(itemValue);
				publish();
			},
			onOpenChange: ({ open }: zag.OpenChangeDetails) => {
				if (!open && filtering) {
					filtering = false;
					publish();
				}
			}
		};
	});

	/**
	 * notifies zag of external prop changes (controlled `inputValue`, filtered `collection`) via
	 * `@zag-js/vanilla`'s runtime `notify` field; see `publish` in ./unit-panel.ts.
	 */
	const publish = (): void => (machine as unknown as { notify(): void }).notify();

	const stopOutside = (): void => {
		outside?.abort();
		outside = null;
	};

	// tracks clicks outside the combobox on the host document and the combobox's own root node,
	// because zag's default dismissable layer does not always catch pointerdown on host document
	// nodes outside a shadow boundary.
	const syncOutside = (open: boolean): void => {
		if (!open) {
			stopOutside();
			return;
		}
		if (outside !== null) return;
		outside = new AbortController();
		const { signal } = outside;
		const targets = new Set<EventTarget>([doc, box.getRootNode()]);
		for (const root of targets) {
			root.addEventListener(
				'pointerdown',
				(event) => {
					const path = event.composedPath();
					if (path.includes(box) || path.includes(list)) return;
					zag.connect(machine.service, normalizeProps).setOpen(false);
				},
				{ capture: true, signal }
			);
		}
	};

	const render = (): void => {
		const api = zag.connect(machine.service, normalizeProps);
		const { for: _for, ...labelProps } = api.getLabelProps() as Props;
		spread(label, labelProps, id);
		if (label.htmlFor !== id) label.htmlFor = id;
		spread(box, api.getControlProps() as Props, id);

		// preserve caret position when editing mid-string by skipping redundant `.value` writes;
		// views.ts owns `aria-invalid` and lines below own `required` and `autocomplete`, not zag.
		const {
			value: inputValue,
			defaultValue: _defaultValue,
			'aria-invalid': _ariaInvalid,
			'data-invalid': _dataInvalid,
			required: _required,
			autocomplete: _autocomplete,
			...inputProps
		} = api.getInputProps() as Props;
		spread(input, inputProps, id);
		if (input.getAttribute('autocomplete') !== 'country-name') {
			input.setAttribute('autocomplete', 'country-name');
		}
		if (typeof inputValue === 'string' && input.value !== inputValue) {
			input.value = inputValue;
		}
		if (current?.maxLength !== undefined) {
			const cap = String(current.maxLength);
			if (input.getAttribute('maxlength') !== cap) input.setAttribute('maxlength', cap);
		}
		if (current?.required === true) {
			if (!input.hasAttribute('required')) input.setAttribute('required', '');
		} else if (input.hasAttribute('required')) {
			input.removeAttribute('required');
		}

		spread(list, api.getPositionerProps() as Props, id);
		spread(content, api.getContentProps() as Props, id);

		const now = listing();
		const drawn: HTMLElement[] = [];
		for (const item of now.items) {
			const node = rows.get(item.name);
			if (node === undefined) continue;
			const state = api.getItemState({ item });
			spread(node.row, api.getItemProps({ item }) as Props, id);
			spread(node.tick, api.getItemIndicatorProps({ item }) as Props, id);
			node.row.setAttribute('part', partWhen('select-option', { selected: state.selected }));
			drawn.push(node.row);
		}
		empty.hidden = drawn.length > 0;
		place(content, drawn.length > 0 ? drawn : [empty]);
		// written only on a change: a live region rewritten with the same words may say them again.
		const announced = api.open && drawn.length === 0 ? 'No matching countries' : '';
		if (status.textContent !== announced) status.textContent = announced;
		syncOutside(api.open);
		showWhile(list, api.open);
	};

	input.addEventListener('blur', () => {
		const matched = matchCountryName(input.value);
		if (matched !== null && matched !== input.value) {
			query = matched;
			filtering = false;
			input.value = matched;
			current?.onChange(matched);
		}
	});

	machine.subscribe(render);
	machine.start();

	// zag's combobox ignores `INPUT.CHANGE` while in `closed.idle`, so unfocused browser autofill or
	// scripted `input` events without a prior `focusin` would otherwise be dropped. `spreadProps`
	// re-appends zag's `onInput` on each render and `VanillaMachine.send` queues `INPUT.CHANGE` in a
	// microtask, so this listener syncs `current` first and keeps filtering off only for a complete
	// country name autofilled while unfocused.
	input.addEventListener('input', () => {
		if (input.value === (current?.value ?? '')) return;
		const api = zag.connect(machine.service, normalizeProps);
		query = input.value;
		filtering = api.focused || matchCountryName(input.value) === null;
		current?.onChange(input.value);
		publish();
	});

	return {
		box,
		input,
		label,
		list,
		status,
		update(choice) {
			current = choice;
			if (!filtering) query = choice.value;
			publish();
		},
		close() {
			const api = zag.connect(machine.service, normalizeProps);
			if (api.open) api.setOpen(false);
		},
		reattached() {
			const api = zag.connect(machine.service, normalizeProps);
			if (lostWhileOpen(list, api.open)) api.setOpen(false);
		},
		stop() {
			stopOutside();
			status.textContent = '';
			machine.stop();
			showWhile(list, false);
		}
	};
}
