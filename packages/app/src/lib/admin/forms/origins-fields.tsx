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

// a form's allowed_origins is the only list there is. the suggestions come from the other
// forms (readSiteUses in $lib/server/forms/queries.ts). removing a tag changes only this form.
//
// the deployment's donation page works whatever the list holds, so its fixed tag submits nothing.
// the admin's input submits as new_site even before Enter, so saving a typed address keeps it
// (formInputValues in $lib/server/forms/form-input.ts). a member's search has no name. newSitesIn
// in the same file checks their picks on save.
//
// one of the group components — see ./name-fields.tsx for why each takes its own boxes rather than
// a form.

const WALLETS_AFTER_SAVE =
	'A few minutes after you save, donors see Apple Pay in Safari on an Apple device with a card in Wallet, and Google Pay in Chrome with a card saved in Google.';

export const ORIGINS_TITLE = 'Where it may be used';
export const ADMIN_ADDS_SITES = 'Only an admin can add a new site.';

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
	readonly walletsAvailable: boolean;
	/** the edit screen saves this group separately. create has one submit for all four groups. */
	readonly footer?: ReactNode;
};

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

function hint(member: boolean, suggestions: boolean) {
	if (member)
		return suggestions ? `Pick a site your other forms use. ${ADMIN_ADDS_SITES}` : ADMIN_ADDS_SITES;
	return suggestions
		? 'Pick a site your other forms use, or type a new one and press Enter.'
		: 'Type each site you’ll paste this form on and press Enter.';
}

export function FormOriginsFields(props: FormOriginsFieldsProps) {
	// Validation changes the errors while the saved values stay put. Remounting on an
	// error would restore the old list and discard the address the operator needs to fix.
	const seed = JSON.stringify([props.box.selected, props.newSite?.initialValue]);
	return (
		<>
			<h2>{ORIGINS_TITLE}</h2>
			<div className="adm-fieldset">
				<Sites key={seed} {...props} />
				{props.walletsAvailable && <p className="adm-hint">{WALLETS_AFTER_SAVE}</p>}
			</div>
			{props.footer ? <div className="adm-actions">{props.footer}</div> : null}
		</>
	);
}

function Sites({ box, newSite, sites, ownSite }: FormOriginsFieldsProps) {
	const input = useRef<HTMLInputElement>(null);
	const tags = useRef<HTMLUListElement>(null);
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
	const hintId = `${box.id}-hint`;
	const errorId = `${box.id}-error`;
	const inputId = newSite?.id ?? box.id;

	// a removed input has no form by the time conform observes it. notify through the first
	// hidden input, disabled when the last tag goes so the group submits no key.
	const first = useRef<HTMLInputElement>(null);
	const previous = useRef(selected);
	useEffect(() => {
		if (previous.current === selected) return;
		previous.current = selected;
		first.current?.dispatchEvent(new Event('input', { bubbles: true }));
	}, [selected]);

	// members can undo a removal before saving even when no other form uses that address.
	// keep the saved port on the tag if another form uses the same host on a different port.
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
	const expanded = open && hasChoices;
	const suggested = query && (member || !completeSite(query)) ? collection.firstValue : null;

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
			setMessage(`${siteLabel(existing)} is already added`);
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

	function remove(site: string) {
		setSelected(selected.filter((item) => item !== site));
		setMessage(`Removed ${siteLabel(site)}`);
		setError(undefined);
		input.current?.focus();
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;
		const { key, currentTarget } = event;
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
		} else if (key === 'Backspace' && !currentTarget.value) {
			const last = tags.current?.querySelector<HTMLButtonElement>('li:last-child button');
			if (!last) return;
			event.preventDefault();
			setOpen(false);
			last.focus();
		}
	}

	function type(value: string) {
		setTyped(value);
		setHighlight(undefined);
		setMessage('');
		setError(undefined);
	}

	const inputProps = {
		className: 'ds-multi-input',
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
			open={expanded}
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
			{showInput ? (
				<Combobox.Label className="ds-label">{FORM_FIELD_LABELS.allowed_origins}</Combobox.Label>
			) : (
				<span className="ds-label" id={labelId}>
					{FORM_FIELD_LABELS.allowed_origins}
				</span>
			)}
			<p className="ds-field-hint" id={hintId}>
				{hint(
					member,
					choices.some((row) => row.forms.length > 0)
				)}
			</p>
			{showInput && (
				<div className="ds-multi-anchor">
					<Combobox.Control className="ds-field-input-container ds-multi">
						<div className="ds-multi-body">
							{hasChoices ? (
								<Combobox.Input {...inputProps} name={newSite?.name} />
							) : (
								<input
									{...inputProps}
									id={inputId}
									name={newSite?.name}
									inputMode="url"
									value={typed}
									onChange={(event) => type(event.currentTarget.value)}
								/>
							)}
						</div>
						{hasChoices && (
							<Combobox.Trigger
								className="ds-icon-bare ds-multi-chevron"
								tabIndex={-1}
								aria-label="Toggle suggestions"
							>
								<Mark name="chevron-down" />
							</Combobox.Trigger>
						)}
					</Combobox.Control>
					{hasChoices && (
						<Combobox.Content className="ds-listbox ds-multi-popup">
							{collection.size > 0 ? (
								<div className="ds-multi-list">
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
								</div>
							) : (
								<div className="ds-multi-status">
									<p className="ds-combobox-message">
										{query ? `No site matches “${typed}”.` : 'All sites are selected.'}
									</p>
								</div>
							)}
						</Combobox.Content>
					)}
				</div>
			)}
			<div className="adm-tags-under">
				{/* biome-ignore lint/a11y/noRedundantRoles: the registry removes list markers, which drops the implicit list in Safari. */}
				<ul role="list" ref={tags} className="ds-multi-tags" aria-labelledby={labelId}>
					<li className="ds-tag ds-tag-fixed" data-value={ownSite}>
						<span className="ds-tag-label">{siteLabel(ownSite)}</span>
					</li>
					{selected.map((site) => (
						<li key={site} className="ds-tag" data-value={site}>
							<span className="ds-tag-label" title={siteLabel(site)}>
								{siteLabel(site)}
							</span>
							<button
								type="button"
								className="ds-icon-bare ds-icon-bare-sm"
								aria-label={`Remove ${siteLabel(site)}`}
								onClick={() => remove(site)}
								onKeyDown={(event) => {
									if (event.key !== 'Backspace' && event.key !== 'Delete') return;
									event.preventDefault();
									remove(site);
								}}
							>
								<Mark name="x" />
							</button>
						</li>
					))}
				</ul>
			</div>
			<p className="ds-field-err" id={errorId} role="alert">
				{error && <MarkedText text={error} />}
			</p>
			<input
				type="hidden"
				ref={first}
				name={box.name}
				disabled={!selected.length}
				value={selected[0] ?? ''}
			/>
			{selected.slice(1).map((site) => (
				<input key={site} type="hidden" name={box.name} value={site} />
			))}
			<p className="ds-sr-only" role="status" aria-live="polite">
				{message}
			</p>
		</Combobox.Root>
	);
}
