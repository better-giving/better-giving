import { Combobox, createListCollection } from '@ark-ui/react/combobox';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import {
	MAX_ALLOWED_ORIGINS,
	ORIGIN_PROBLEMS,
	readOriginList,
	sameOrigin,
	sameSite,
	siteLabel
} from '@better-giving/operator/origins';
import { type KeyboardEvent, useEffect, useMemo, type ReactNode, useRef, useState } from 'react';
import { FORM_FIELD_LABELS } from '$lib/forms/fields';
import { siteSentence } from '$lib/forms/input-schema';
import { OWN_SITE_LABEL } from '$lib/forms/sites';

// a form's allowed_origins is the only list there is. the suggestions come from the other
// forms (readSiteUses in $lib/server/forms/queries.ts). removing a chip changes only this form.
//
// the deployment's own address is on every form and stored on none (formSites in $lib/forms/sites.ts),
// so its fixed chip submits nothing.
// the admin's input submits as new_site even before Enter, so saving a typed address keeps it
// (formInputValues in $lib/server/forms/form-input.ts). a member's search has no name. newSitesIn
// in the same file checks their picks on save.
//
// one of the group components — see ./name-fields.tsx for why each takes its own boxes rather than
// a form.

type SiteUse = { site: string; forms: string[] };

type FormOriginsFieldsProps = {
	readonly box: {
		readonly id: string;
		readonly name: string;
		readonly errors?: string[] | undefined;
		readonly selected: readonly string[];
	};
	readonly newSite: {
		readonly id: string;
		readonly name: string;
		readonly errors?: string[] | undefined;
		readonly initialValue?: string | undefined;
	} | null;
	readonly sites: readonly SiteUse[];
	readonly ownSite: string;
	/** the edit screen saves this group separately. create has one submit for all four groups. */
	readonly footer?: ReactNode;
};

const SITES_HINT = 'The form will only load on sites listed here.';
const MEMBER_HINT = 'Only an admin can add a new site.';

function otherForms(names: string[]) {
	if (names.length === 0) return null;
	if (names.length === 1) return `On your ${names[0]} form`;
	if (names.length === 2) return `On your ${names[0]} and ${names[1]} forms`;
	return `On your ${names[0]}, ${names[1]} and ${names.length - 2} more forms`;
}

// readOriginList accepts single labels too. keep "bl" as a search while typing,
// but never substitute a suggested subdomain for a whole address on Enter.
function completeSite(query: string) {
	return (
		(query.includes('.') || query.includes(':') || query.includes('/') || query === 'localhost') &&
		readOriginList([query]).problem === null
	);
}

export function FormOriginsFields(props: FormOriginsFieldsProps) {
	// Validation changes the errors while the saved values stay put. Remounting on an
	// error would restore the old list and discard the address the operator needs to fix.
	const seed = JSON.stringify([props.box.selected, props.newSite?.initialValue]);
	return (
		<>
			<Sites key={seed} {...props} />
			{props.footer ? <div className="adm-actions">{props.footer}</div> : null}
		</>
	);
}

function Sites({ box, newSite, sites, ownSite }: FormOriginsFieldsProps) {
	const input = useRef<HTMLInputElement>(null);
	const chips = useRef<HTMLUListElement>(null);
	const [selected, setSelected] = useState(() =>
		box.selected.filter((site) => !sameOrigin(site, ownSite))
	);
	const [typed, setTyped] = useState(newSite?.initialValue ?? '');
	const [open, setOpen] = useState(false);
	const [highlight, setHighlight] = useState<string | null>();
	const [message, setMessage] = useState('');
	const [localError, setError] = useState<string>();
	const error = localError ?? newSite?.errors?.[0] ?? box.errors?.[0];
	const member = newSite === null;
	const labelId = `${box.id}-label`;
	const errorId = `${box.id}-error`;
	const hintId = `${box.id}-hint`;
	const inputId = newSite?.id ?? box.id;

	// react sets the picks without an input event, so conform is told by hand, through the one box
	// that is always there: a removed one has no form by the time conform looks. it is disabled when
	// the last chip goes, so the group submits no key.
	const first = useRef<HTMLInputElement>(null);
	const previous = useRef(selected);
	useEffect(() => {
		if (previous.current === selected) return;
		previous.current = selected;
		first.current?.dispatchEvent(new Event('input', { bubbles: true }));
	}, [selected]);

	// ark moves the caret to the end in the frame after the picker opens, so the rest of a fix made
	// mid-address would land there. the caret is read before ark's callback in that frame and put back
	// after it: across two frames, a key pressed between them would lose its place.
	useEffect(() => {
		const box = input.current;
		if (!open || !box) return;
		let start: number | null = null;
		let end: number | null = null;
		requestAnimationFrame(() => {
			start = box.selectionStart;
			end = box.selectionEnd;
		});
		queueMicrotask(() => requestAnimationFrame(() => box.setSelectionRange(start, end)));
	}, [open]);

	// members can undo a removal before saving even when no other form uses that address.
	// keep the saved port on the chip if another form uses the same host on a different port.
	const choices = useMemo(() => {
		const others = sites.filter(({ site }) => !sameOrigin(site, ownSite));
		if (!member) return others;
		const saved = box.selected.filter(
			(site) => !sameOrigin(site, ownSite) && !others.some((row) => row.site === site)
		);
		return [...others, ...saved.map((site) => ({ site, forms: [] }))].sort((a, b) =>
			a.site.localeCompare(b.site)
		);
	}, [sites, member, box.selected, ownSite]);

	const query = typed.trim().toLowerCase();
	const collection = useMemo(
		() =>
			createListCollection({
				items: choices.filter(
					({ site }) =>
						siteLabel(site).toLowerCase().includes(query) &&
						!selected.some((value) => sameSite(site, value))
				),
				itemToString: (row) => siteLabel(row.site),
				itemToValue: (row) => row.site
			}),
		[query, choices, selected]
	);
	const hasChoices = choices.length > 0;
	const showInput = !member || hasChoices;
	// a member's list stays open to say that nothing matches. an admin's closes, because what they
	// typed can be added as it is.
	const noMatch =
		collection.size > 0 ? null : query ? `No site matches ${typed.trim()}` : 'No sites available';
	// drawn on the input and the list, not told to ark: closing its machine mid-word moves the caret to
	// the end of the text.
	const expanded = open && hasChoices && (member || noMatch === null);
	const suggested = member || (query && !completeSite(query)) ? collection.firstValue : null;

	function add(value: string) {
		if (!value) return;
		setOpen(false);
		const read = readOriginList([value]);
		const site = read.origins[0];
		if (read.problem !== null || site === undefined) {
			setError(siteSentence(read.problem ?? ORIGIN_PROBLEMS.invalid));
			return;
		}
		const existing = sameOrigin(ownSite, site)
			? ownSite
			: selected.find((item) => sameSite(item, site));
		if (existing !== undefined) {
			setMessage(`${existing === ownSite ? OWN_SITE_LABEL : siteLabel(existing)} is already added`);
		} else if (selected.length >= MAX_ALLOWED_ORIGINS) {
			setError(siteSentence(ORIGIN_PROBLEMS.tooMany));
			return;
		} else {
			setSelected([...selected, site]);
			setMessage(`Added ${siteLabel(site)}`);
		}
		setTyped('');
		setError(undefined);
	}

	// focus moves to the next chip's ×, else the one before, else the field, so it never goes with
	// the chip.
	function remove(site: string) {
		const at = selected.indexOf(site);
		const presses = chips.current?.querySelectorAll('button');
		(presses?.[at + 1] ?? presses?.[at - 1] ?? input.current)?.focus();
		setSelected(selected.filter((item) => item !== site));
		setMessage(`Removed ${siteLabel(site)}`);
		setError(undefined);
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;
		const { key, currentTarget } = event;
		const modified = event.ctrlKey || event.shiftKey || event.metaKey || event.altKey;
		if (!member && (key === 'Home' || key === 'End') && !modified) {
			// ark gives these to the list. an admin edits an address here, so they move in the text.
			event.preventDefault();
			const at = key === 'Home' ? 0 : currentTarget.value.length;
			currentTarget.setSelectionRange(at, at);
			return;
		}
		if (key === 'Enter' || (key === ',' && !member)) {
			// ark handles Enter on a highlighted row. otherwise keep Enter from submitting the form.
			if (
				!event.ctrlKey &&
				!event.shiftKey &&
				key === 'Enter' &&
				expanded &&
				currentTarget.hasAttribute('aria-activedescendant')
			)
				return;
			event.preventDefault();
			if (!member) add(currentTarget.value.trim());
		}
	}

	function type(value: string) {
		setTyped(value);
		setHighlight(undefined);
		setMessage('');
		setError(undefined);
	}

	const inputProps = {
		ref: input,
		'aria-describedby': error ? `${hintId} ${errorId}` : hintId,
		'aria-invalid': error ? true : undefined,
		autoComplete: 'off',
		autoCapitalize: 'none',
		spellCheck: false,
		placeholder: member ? 'Pick a site' : 'Pick or type a site',
		onKeyDown
	};

	return (
		<Combobox.Root
			className="ds-field"
			ids={{ input: inputId, label: labelId }}
			collection={collection}
			open={open && hasChoices}
			openOnClick
			onOpenChange={(details) => setOpen(details.open)}
			value={[]}
			allowCustomValue
			selectionBehavior="preserve"
			highlightedValue={highlight === undefined ? suggested : highlight}
			onHighlightChange={({ highlightedValue }) => setHighlight(highlightedValue)}
			inputValue={typed}
			onInputValueChange={(details) => type(details.inputValue)}
			onValueChange={(details) => {
				const row = details.items[0];
				if (row) add(row.site);
			}}
		>
			<div className="adm-fieldset">
				{showInput ? (
					<h2>
						<Combobox.Label>{FORM_FIELD_LABELS.allowed_origins}</Combobox.Label>
					</h2>
				) : (
					<h2 id={labelId} tabIndex={-1}>
						{FORM_FIELD_LABELS.allowed_origins}
					</h2>
				)}
				<p className="adm-hint" id={hintId}>
					{member ? `${SITES_HINT} ${MEMBER_HINT}` : SITES_HINT}
				</p>
				{showInput &&
					(hasChoices ? (
						<Combobox.Control className="ds-field-input-container ds-select-combo">
							<Combobox.Input
								{...inputProps}
								className="adm-siteinput"
								name={newSite?.name}
								aria-expanded={expanded}
							/>
							<Mark name="chevron-down" className="ds-select-chevron" />
							<Combobox.Content className="ds-listbox" hidden={!expanded}>
								{collection.items.map((row) => {
									const meta = otherForms(row.forms);
									return (
										<Combobox.Item
											key={row.site}
											item={row}
											className="ds-option"
											data-value={row.site}
											persistFocus
										>
											<span>
												<Combobox.ItemText className="ds-option-label">
													{siteLabel(row.site)}
												</Combobox.ItemText>
												{meta && <span className="ds-option-meta">{meta}</span>}
											</span>
										</Combobox.Item>
									);
								})}
								{member && noMatch && (
									<div
										className="ds-option"
										role="option"
										tabIndex={-1}
										aria-selected="false"
										aria-disabled="true"
									>
										{noMatch}
									</div>
								)}
							</Combobox.Content>
						</Combobox.Control>
					) : (
						<div className="ds-field-input-container">
							<input
								{...inputProps}
								className="adm-siteinput"
								id={inputId}
								name={newSite?.name}
								inputMode="url"
								value={typed}
								onChange={(event) => type(event.currentTarget.value)}
							/>
						</div>
					))}
			</div>
			<p className="ds-field-err" id={errorId} role="alert">
				{error && <MarkedText text={error} />}
			</p>
			{/* biome-ignore lint/a11y/noRedundantRoles: the registry removes list markers, which drops the implicit list in Safari. */}
			<ul role="list" ref={chips} className="ds-chip-list" aria-labelledby={labelId}>
				<li className="ds-chip ds-chip-fixed adm-ownsite" data-value={ownSite} title={ownSite}>
					<Mark name="house" />
					<span className="ds-chip-label">{OWN_SITE_LABEL}</span>
					<span className="ds-sr-only">, default, {ownSite}</span>
				</li>
				{selected.map((site) => (
					<li key={site} className="ds-chip" data-value={site}>
						<span className="ds-chip-label" title={siteLabel(site)}>
							{siteLabel(site)}
						</span>
						<button
							type="button"
							className="ds-icon-bare ds-chip-remove adm-chipremove"
							aria-label={`Remove ${siteLabel(site)}`}
							onClick={() => remove(site)}
						>
							<Mark name="circle-x" />
						</button>
					</li>
				))}
			</ul>
			{/* checkboxes and not hidden inputs: conform's reset, which every save ends in, matches a
			    checkbox by its value but writes a list's first value into every hidden input. */}
			<input
				ref={first}
				type="checkbox"
				hidden
				name={box.name}
				value={selected[0] ?? ''}
				checked={selected.length > 0}
				disabled={selected.length === 0}
				readOnly
			/>
			{selected.slice(1).map((site) => (
				<input key={site} type="checkbox" hidden name={box.name} value={site} checked readOnly />
			))}
			<p className="ds-sr-only" role="status" aria-live="polite">
				{expanded && noMatch ? noMatch : message}
			</p>
		</Combobox.Root>
	);
}
