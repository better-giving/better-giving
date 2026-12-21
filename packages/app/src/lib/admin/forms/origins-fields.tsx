import { Button } from '@better-giving/operator/components/controls/Button';
import { CheckboxGroup } from '@better-giving/operator/components/forms/CheckboxGroup';
import { Field } from '@better-giving/operator/components/forms/Field';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { List } from '@better-giving/operator/components/shell/Layout';
import { MarkedText } from '@better-giving/operator/marked-text.react';
import {
	MAX_ALLOWED_ORIGINS,
	ORIGIN_PROBLEMS,
	readOriginList,
	sameSite,
	siteLabel
} from '@better-giving/operator/origins';
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import { FORM_FIELD_LABELS } from '$lib/forms/fields';
import { siteSentence } from '$lib/forms/input-schema';

// where a donation form may be used: one tick box per site any form of this deployment is on, with
// this form's own set ticked, and a box that adds a site to this form.
//
// a form's own `allowed_origins` is the only list there is. the boxes are drawn from the union of
// every form's list (`readFormSites` in `$lib/server/forms/queries.ts`), so a site added to one form
// is offered on the next, and unticking it here takes it off this form and no other.
//
// the deployment's own donation page leads, ticked and locked: a form loads on the address the
// deployment serves whatever it holds (`allowed_origins` in `$lib/forms/input-schema.ts`), so the
// box says so rather than offering a choice it cannot keep. it carries no name, so it submits
// nothing and the page is never stored as a site.
//
// one of the group components — see ./name-fields.tsx for why each takes its own boxes rather than
// a form.
//
// the add box submits as `new_site`, and Add turns what is typed into a ticked row without a round
// trip. the rules are `readOriginList` in `@better-giving/operator/origins` and their words are
// `siteSentence`, the same pair the save runs, so a site Add takes is one the save takes. a site
// still typed in the box when the form is saved is added rather than dropped (`formInputValues` in
// `$lib/server/forms/form-input.ts`), and a refusal about it comes back under the box.
//
// a site typed that is already a row is not added twice: its box is ticked and focused, so the
// press answers with the row it meant.
//
// whoever may not change a form's sites reads them in `FormOriginsRead` below instead, with no box
// and no press: the actions refuse their save, so a control there would have one answer.

/** what the hint over the boxes says where this form is the first to name a site. */
const FIRST_SITE = 'Add each site you’ll paste this form on.';
/** what it says where there are sites to tick. */
const TICK_SITES =
	'Tick each site you’ll paste this form on. Unticking one changes only this form.';
/** the second line under the donation page, which is ticked and locked. */
const OWN_SITE_NOTE = 'Your donation page, always included.';
/** the second line under a test address on the operator's own computer. */
const TEST_SITE_NOTE = 'A test address on this computer. Apple Pay and Google Pay never show here.';
/** where Apple Pay and Google Pay show, under the add box on a screen that changes the sites. */
const WALLETS_AFTER_SAVE =
	'A few minutes after you save, donors see Apple Pay in Safari on an Apple device with a card in Wallet, and Google Pay in Chrome with a card saved in Google.';
/** the same, on the screen that only reads them. */
const WALLETS_ON_SITES =
	'On each of these sites, donors see Apple Pay in Safari on an Apple device with a card in Wallet, and Google Pay in Chrome with a card saved in Google.';

/** the heading both views draw. */
export const ORIGINS_TITLE = 'Where it may be used';
/** what a reader who may not change the sites is told under it. */
export const ORIGINS_READ_ONLY = 'Only an admin can change these.';

type OriginsBox = {
	/** the group's own id, which the message under it is named from. */
	readonly id: string;
	/** the name every tick box carries, which is what the browser repeats per ticked value. */
	readonly name: string;
	/** whatever the last save refused the group with. one sentence for the whole group. */
	readonly errors?: string[] | undefined;
	/** the sites this form is on, as the form holds them. */
	readonly ticked: readonly string[];
};

type NewSiteBox = {
	readonly id: string;
	readonly name: string;
	/** whatever the last save refused the typed site with. */
	readonly errors?: string[] | undefined;
	/** what the box held when the last save was refused, so a refused site is still there to fix. */
	readonly initialValue?: string | undefined;
};

type FormOriginsFieldsProps = {
	/** the sites box, which is a group of controls rather than one. */
	readonly box: OriginsBox;
	/** the add box under it. */
	readonly newSite: NewSiteBox;
	/** every site any form of this deployment is on, sorted, as the loader read it. */
	readonly sites: readonly string[];
	/** the deployment's own address, which leads the list ticked and locked. */
	readonly ownSite: string;
	/**
	 * the group's own submit, at the foot of the group it saves. absent on the create screen, which
	 * has one submit for all four groups.
	 */
	readonly footer?: ReactNode;
};

/**
 * whether a stored site is a test address on the operator's own computer: the rules take `http://`
 * for those and nothing else (`isLoopbackHttp` in `@better-giving/operator/origins`).
 */
function isTestSite(origin: string): boolean {
	return origin.startsWith('http://');
}

/**
 * the rows under the donation page: every site offered, every site this form holds and every site
 * added on this screen, once each by the rule the save dedupes on, sorted, and never the page.
 */
function siteRows(ownSite: string, lists: readonly (readonly string[])[]): string[] {
	const rows: string[] = [];
	for (const site of lists.flat()) {
		if (sameSite(site, ownSite) || rows.some((row) => sameSite(row, site))) continue;
		rows.push(site);
	}
	return rows.sort();
}

export function FormOriginsFields({
	box,
	newSite,
	sites,
	ownSite,
	footer
}: FormOriginsFieldsProps) {
	const group = useRef<HTMLFieldSetElement>(null);
	// the rows' ids are stated from `useId`, because a second mount would otherwise give two boxes
	// one id and name the wrong note.
	const uid = useId();

	// the sites added on this screen since the boxes were last seeded, held against the seed they
	// were added under: a landed save, whose seed now holds them, starts the screen over rather than
	// keeping a row the save left out.
	const seed = box.ticked.join('\n');
	const [held, setHeld] = useState<{ seed: string; sites: string[] }>({ seed, sites: [] });
	const added = held.seed === seed ? held.sites : [];
	const [refusal, setRefusal] = useState<string | null>(null);

	const rows = siteRows(ownSite, [sites, box.ticked, added]);
	const typedError = refusal ?? newSite.errors?.[0];
	const originsError = box.errors?.[0];

	/** the tick box drawn for a site, if there is one. */
	function boxFor(site: string): HTMLInputElement | undefined {
		const boxes = group.current?.querySelectorAll<HTMLInputElement>(`input[name="${box.name}"]`);
		return [...(boxes ?? [])].find((each) => sameSite(each.value, site));
	}

	function add() {
		// found by its name inside the group rather than held by a ref: `Field` takes none.
		const input = group.current?.querySelector<HTMLInputElement>(`input[name="${newSite.name}"]`);
		const typed = input?.value.trim() ?? '';
		if (input == null || typed === '') return;

		const read = readOriginList([typed]);
		const origin = read.origins[0];
		if (read.problem !== null || origin === undefined) {
			setRefusal(siteSentence(read.problem ?? ORIGIN_PROBLEMS.invalid));
			return;
		}

		setRefusal(null);
		if (sameSite(origin, ownSite)) {
			input.value = '';
			return;
		}

		// a site already a row is ticked and focused rather than added twice. `click` and not a
		// write to `checked`, so the form hears the change as it hears a press.
		const existing = boxFor(origin);
		if (existing !== undefined) {
			if (!existing.checked) existing.click();
			existing.focus();
			input.value = '';
			return;
		}

		const ticked = group.current?.querySelectorAll(`input[name="${box.name}"]:checked`).length ?? 0;
		if (ticked >= MAX_ALLOWED_ORIGINS) {
			setRefusal(siteSentence(ORIGIN_PROBLEMS.tooMany));
			return;
		}

		setHeld({ seed, sites: [...added, origin] });
		input.value = '';
	}

	// Enter in the box adds the site rather than saving the form, which is what the button beside
	// it says the box is for.
	function onKeyDown(event: KeyboardEvent<HTMLElement>) {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		add();
	}

	const items = [
		{
			id: `${uid}-own`,
			label: siteLabel(ownSite),
			sub: OWN_SITE_NOTE,
			checked: true,
			readOnly: true,
			disabled: true
		},
		...rows.map((site) => ({
			id: `${uid}-${site}`,
			label: siteLabel(site),
			...(isTestSite(site) ? { sub: TEST_SITE_NOTE } : {}),
			name: box.name,
			value: site,
			defaultChecked: box.ticked.includes(site) || added.includes(site)
		}))
	];

	return (
		<>
			<h2>{ORIGINS_TITLE}</h2>

			<fieldset className="adm-fieldset" ref={group}>
				<legend className="adm-fieldset__legend">{FORM_FIELD_LABELS.allowed_origins}</legend>

				{/* the group without its own legend, because the fieldset above already names it and a
				    group nested in a group tells a reader there are two. each row names itself rather
				    than taking a name from the group, so the locked page row submits nothing. */}
				<CheckboxGroup
					id={box.id}
					items={items}
					hint={rows.length === 0 ? FIRST_SITE : TICK_SITES}
					error={originsError === undefined ? undefined : <MarkedText text={originsError} />}
				/>

				<Field
					id={newSite.id}
					name={newSite.name}
					label="Add a site"
					defaultValue={newSite.initialValue ?? ''}
					placeholder="www.example.org"
					inputMode="url"
					autoCapitalize="none"
					autoComplete="off"
					spellCheck={false}
					error={typedError === undefined ? undefined : <MarkedText text={typedError} />}
					onInput={() => setRefusal(null)}
					onKeyDown={onKeyDown}
					beside={
						<Button type="button" size="field" onClick={add}>
							Add
						</Button>
					}
				/>

				<p className="adm-hint">{WALLETS_AFTER_SAVE}</p>
			</fieldset>

			{footer ? <div className="adm-actions">{footer}</div> : null}
		</>
	);
}

/**
 * the same sites as a reader who may not change them sees them: the donation page, then every
 * site this form is on, and nothing to press.
 */
export function FormOriginsRead({
	ticked,
	ownSite
}: {
	readonly ticked: readonly string[];
	readonly ownSite: string;
}) {
	return (
		<>
			<h2>{ORIGINS_TITLE}</h2>
			<p className="adm-hint">{ORIGINS_READ_ONLY}</p>
			<h3>{FORM_FIELD_LABELS.allowed_origins}</h3>
			<List>
				<StatedValue value={siteLabel(ownSite)}>{OWN_SITE_NOTE}</StatedValue>
				{siteRows(ownSite, [ticked]).map((site) => (
					<StatedValue key={site} value={siteLabel(site)}>
						{isTestSite(site) ? TEST_SITE_NOTE : null}
					</StatedValue>
				))}
			</List>
			<p className="adm-hint">{WALLETS_ON_SITES}</p>
		</>
	);
}
