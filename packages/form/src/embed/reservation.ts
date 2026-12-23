// the app's scripts typecheck this module under a tsconfig that names no vite types, and it is the
// one module they reach that imports a sheet.
/// <reference types="vite/client" />
import {
	CONTRIBUTION_ASK,
	CONTRIBUTION_LABEL,
	contributionSponsor,
	sponsorShortName
} from '../contribution';
import { giftCurrency } from '../currency';
import { type MethodTrigger, methodRows, methodTrigger } from '../methods';
import avatarTriggerSheet from '../registry/styles/avatar-trigger-css.css?raw';
import buttonSheet from '../registry/styles/button-css.css?raw';
import fieldSheet from '../registry/styles/field-css.css?raw';
import textButtonSheet from '../registry/styles/text-button-css.css?raw';
import layoutSheet from '../styles/layout.css?raw';
import { conditionsOf, declarations, declared, firstOf, lastOf, px } from '../styles/lengths';
import partSheet from '../styles/parts.css?raw';
import seamSheet from '../styles/seams.css?raw';
import tokenSheet from '../styles/tokens.css?raw';
import { type FormConfig, PAYMENT_METHODS, type PaymentMethod } from '../v1';
import { asksFee, ONE_TIME_RAILS, takesContribution } from '../value';
import {
	FACE_SIZE,
	type Face,
	type FaceWeight,
	isFaceWeight,
	sizeOf,
	TRIGGER_LABEL_WIDTH,
	textWidth
} from './face';

/**
 * the box a host page holds for this element before it upgrades.
 *
 * the height is pasted into sites this project cannot reach, read, or update, so no test can hold
 * the copies in the field. what the tests bind is this repository to itself: `.loading`'s
 * `min-height` in ../styles/layout.css against this value, and this value against
 * custom-elements.json, docs/embed.md and the snippet /admin generates.
 *
 * the snippet loads the runtime `async`, so the parser reaches `<bg-donate-form>` before any of
 * this project's code has run: an unknown element is `display: inline` with no intrinsic size, the
 * host's page is laid out around a box of nothing, and everything below the card is pushed down by
 * the card's full height the moment the definition lands. every visitor to every embedding page
 * takes that reflow, and it is the largest thing this form does to a page it does not own.
 *
 * published rather than injected, because nothing this project ships can be early enough: a script
 * has to run to inject a rule, and running it is the upgrade. so the reservation is the host's own
 * rule, in the snippet they paste — which is why it is here rather than in a stylesheet, and why
 * `custom-elements.json` records it as part of the integration.
 *
 * this rule stops applying the moment the element is defined, and what carries the box from there
 * is `.loading { min-height }` in ../styles/layout.css — the wait, which is in the tree
 * synchronously inside the same `connectedCallback` the definition triggers, so the two are one
 * continuous floor across the join with no frame between them. it must stay that number. the two
 * never meet in a cascade — the sheet is adopted into a shadow root the page cannot see, and this
 * rule is in a document the sheet cannot reach — so nothing but "reserves exactly the height the
 * element's own sheet holds after it" in ../parts.spec.ts keeps them one number. `display: block`
 * is the other half and is not decoration: a `min-height` on an inline box reserves nothing at all.
 *
 * what it does not govern is the card. the wait ends and the floor ends with it: every real screen
 * stands at its own height, because this number is a guess at the tallest common shape and a short
 * step held at it is padded to a height nothing on it asked for. the host's page has already been
 * laid out around the reserve by then and gives the difference back once, which is a settle rather
 * than the reflow this rule exists to stop — that one is the page moving *down* by the card's whole
 * height, on a box it had reserved nothing for.
 *
 * the unit is `px`, and that is the half of it those two ends cannot state between them: written
 * font-relative they agree with each other while both move under the card, because `rem` resolves
 * against the host document's root in the pasted rule and inside the shadow root alike, and the
 * card's own scale does not — it is `clamp(15px, 1rem, 16px)` in ../styles/tokens.css and stops
 * following a root below 15px. a host running `html { font-size: 62.5% }` would reserve 62.5% of a
 * box the card never shrank into, which is the reflow this rule exists to stop, delivered by the
 * rule itself. every other unit a host can move is out for the same reason: `em` takes the
 * font-size of whatever the element was pasted into, `vh` measures the viewport rather than the
 * card. what is left is the unit the clamp already bounds the content in.
 *
 * the number is the first step of the form a deployment starts with, measured as it mounts — one
 * currency, the three suggestions and Other of `NEW_FORM` in packages/app/src/lib/forms/new-form.ts,
 * one-time and monthly, a way to give besides card and no cause to pick, at a 16px root — on a
 * 1440px viewport, where the card is 480px wide and takes the wider inset (`@container donate
 * (min-width: calc(26em - 2px))` in ../styles/layout.css), rounded up to the pixel. the
 * deployment's own donor pages draw no amount before the element mounts, so that card is the one
 * they reserve for. "the first step of a default deployment" in ../element.browser.spec.ts measures
 * it, and ./reservation.dom.spec.ts holds it to `firstStepHeight` below for the same form. a page that
 * knows its form's config reserves `firstStepHeight` instead; this number is for the pasted
 * snippet, which knows nothing of the form it names.
 *
 * one number for every width, because the box cannot see its own: `min-height` has no length that
 * reads the element's inline size, and a viewport unit measures a window the card may be a sidebar
 * of. so the taller card is the one held exactly, and the other gives a little back — on a 375px
 * viewport the same form is 335px wide with the narrower inset, its tiles in the same two rows of
 * three, and stands inside the reserve by the difference in inset. a page that comes back up closes
 * a gap under a card the donor is looking at; a page that moves *down* pushes what they were
 * reading out from under them, which is why the taller end is the one fitted. the rest of the range
 * is the deployment's own configuration and settles once, when the card replaces the wait: more
 * suggestions, a program to pick (`program.mode: 'choice'`) or a contribution to the sponsor stand
 * taller and move the page down by the difference; a form offering one-time alone, or card alone, stands
 * shorter and the page comes up.
 * a pasted snippet keeps whatever number it was copied with, so a change here reaches only the
 * snippets pasted after it and the deployment's own pages.
 *
 * a host who fills `<slot name="loading">` gets their own placeholder inside this box, and a host
 * who fills nothing — which is nearly all of them — gets an empty one of the same size.
 */
export const RESERVED_MIN_HEIGHT = '588px';

/**
 * the public custom property a page that knows its form's first step sets on the element, or on
 * anything above it, to the height it reserved: `firstStepHeight` below, at the width the page
 * draws the card. it inherits into the shadow root, so the wait stands at the page's own box rather
 * than at `RESERVED_MIN_HEIGHT`, and the box, the undefined element and the wait are one height.
 * custom-elements.json publishes it beside the seeds; it is no seed, and nothing registers it.
 */
export const RESERVE_PROPERTY = '--donate-reserve';

/**
 * the floor both ends hold, written out: the supplied height, or the fixed reserve where a page
 * supplies none. `.loading` in ../styles/layout.css carries this same text.
 */
export const RESERVED_FLOOR = `var(${RESERVE_PROPERTY}, ${RESERVED_MIN_HEIGHT})`;

/** the rule itself, which is what a host page's own stylesheet takes. */
export const PRE_UPGRADE_RESERVATION_CSS = [
	'bg-donate-form:not(:defined) {',
	'\tdisplay: block;',
	`\tmin-height: ${RESERVED_FLOOR};`,
	'}'
].join('\n');

/** the same rule as the block the snippet carries, indented into it. */
export const PRE_UPGRADE_RESERVATION = `<style>\n${PRE_UPGRADE_RESERVATION_CSS.replace(
	/^/gm,
	'\t'
)}\n</style>`;

/** what the page the element stands on decides about its first step. */
export type PageChoices = {
	/**
	 * the page holds the program rather than the form: a chooser of its own beside the card (the
	 * `program` attribute) or a program page's own (`program-id`), so the form draws no select.
	 */
	readonly programOnPage: boolean;
	/**
	 * the page mounts the element with `open-tribute`, so the dedication stands open on the first
	 * step.
	 */
	readonly openTribute: boolean;
	/**
	 * the page mounts the element with `open-monthly`, which leaves the contribution row out of a form
	 * that offers monthly: a repeating gift takes none.
	 */
	readonly openMonthly: boolean;
};

/**
 * the first step's mounted height in px, the card's hairlines included, for `config` on a card
 * `cardInlineSize` px wide under a 16px root — which a page that knows its form's config reserves
 * before the element upgrades, in place of `RESERVED_MIN_HEIGHT`.
 *
 * every length but the width of a word is read out of the sheets the card is drawn with
 * (../styles/lengths.ts), so a step moved there moves this; the words, the page's captions, the
 * contribution row's and the trigger's, are measured in red hat text, the face the deployment's
 * donor pages set the card in (./face.ts). the step's own order is `amountStep` in ../views.ts: the
 * head, the cadences where there is more than one, the amount with its tiles' captions, the
 * contribution row where the form asks one beside the gift it opens on, the fee switch where the
 * method the step rests on has a fee, the program where the form draws one, the note and the
 * dedication (its body too where the page opens it), and the button with the other-methods trigger under it, wrapped
 * onto a second line, its marks after the last word, where the card is too narrow for the words and
 * the marks on one. one thing it takes as given: no wallet, whose rows only a device that supports
 * one draws.
 * "the first step’s height, reckoned before it mounts" in ../element.browser.spec.ts holds it to
 * the mounted card.
 *
 * the sheets arrive as `?raw` imports, which vitest empties outside a project that sets
 * `css: true`, so a spec that calls this runs in such a project (./reservation.dom.spec.ts).
 */
export function firstStepHeight(
	config: FormConfig,
	choices: PageChoices,
	cardInlineSize: number
): number {
	const sheet = sheetLengths();
	const card = cardShape(sheet, cardInlineSize);
	const trigger = triggerOf(config);
	const rows = [
		sheet.head,
		...(config.frequencies.length > 1
			? [cadenceHeight(sheet, config.frequencies.length, card.content)]
			: []),
		amountHeight(sheet, config, card.content),
		...contributionRows(sheet, config, choices, card),
		...(asksFee(restingMethod(config)) ? [sheet.check] : []),
		...(choosesProgram(config, choices) ? [sheet.program] : []),
		sheet.check,
		sheet.check + (choices.openTribute ? tributeBodyHeight(sheet, card.box) : 0),
		sheet.action +
			(trigger === null ? 0 : sheet.nextGap + triggerHeight(sheet, trigger, card.content))
	];
	const step =
		rows.reduce((sum, row) => sum + row, 0) +
		(rows.length - 1) * sheet.stepGap +
		// the note and the dedication abut (`.disclosure + .disclosure` in ../styles/layout.css).
		sheet.pairMargin;
	return 2 * sheet.cardBorder + 2 * card.inset + step;
}

/** the root the reckoning is made at, which is what the card's clamp resolves a 16px root to. */
const ROOT = 16;

type Scope = Readonly<Record<string, string>>;
type SheetLengths = ReturnType<typeof readSheets>;

/** read on the first reckoning rather than at import, so importing the reserve reads no sheet. */
let read: SheetLengths | null = null;
function sheetLengths(): SheetLengths {
	read ??= readSheets();
	return read;
}

/** the lengths the first step is drawn at, each off the rule that draws it. */
function readSheets() {
	/**
	 * the card's own custom properties, as its `:host` block declares them, with the card
	 * node's own re-declarations over them: every length reckoned here is drawn inside
	 * `[part~='card']`, where ../styles/tokens.css collapses `--_t-lg` and `--_t-xl` to the
	 * base, so a step read off the shared ladder alone would reckon the head a step taller
	 * than the card draws it.
	 */
	const host = {
		...declarations(tokenSheet, ':host'),
		...declarations(tokenSheet, "[part~='card']")
	};
	/** the card's font size, which is what every `em` on the step resolves against. */
	const cardSize = px('var(--_root-size)', host, { em: ROOT, rem: ROOT });
	const length = (value: string, scope: Scope = host): number =>
		px(firstOf(value), scope, { em: cardSize, rem: ROOT });
	/** a registry sheet's own custom properties layered over the card's (`--ds-rem` is the card's). */
	const registryScope = (sheet: string, ...selectors: string[]): Scope =>
		Object.assign({}, host, ...selectors.map((selector) => declarations(sheet, selector)));

	const labelLine = length('calc(var(--_t-sm) * var(--_lh-body))');
	const trayEdge = length(declared(partSheet, '.tiles:not(.bare)', 'border'));
	const trayPad = length(declared(partSheet, '.tiles:not(.bare)', 'padding'));
	const fieldScope = registryScope(fieldSheet, '.ds-field-input');
	const fieldFloor = length(declared(fieldSheet, '.ds-field-input', 'min-block-size'), fieldScope);
	/** the field's value line and its two edges, which every box on the step draws. */
	const fieldLineAndEdges =
		length(declared(partSheet, '.ds-field-input', 'font-size')) *
			length(declared(fieldSheet, '.ds-field-input', 'line-height'), fieldScope) +
		2 * length(declared(fieldSheet, '.ds-field-input', 'border'), fieldScope);
	const fieldBox = Math.max(
		fieldFloor,
		2 * length(declared(fieldSheet, '.ds-field-input', 'padding'), fieldScope) + fieldLineAndEdges
	);
	/** the program box, its label inside it over the value (`.inset-label` in ../styles/parts.css). */
	const insetScope = { ...host, ...declarations(partSheet, '.inset-label') };
	const insetPadding = declared(partSheet, ".inset-label > [part~='field']", 'padding-block');
	const insetBox = Math.max(
		fieldFloor,
		length(insetPadding, insetScope) + length(lastOf(insetPadding), insetScope) + fieldLineAndEdges
	);
	/** the width of the container condition whose block restates `property` on `selector`. */
	const turnOf = (selector: string, property: string): string => {
		const width = conditionsOf(layoutSheet, '@container donate (min-width: ').find((at) => {
			try {
				declared(layoutSheet, selector, property, `@container donate (min-width: ${at})`);
				return true;
			} catch {
				return false;
			}
		});
		if (width === undefined) throw new Error(`no container condition restates ${selector}`);
		return width;
	};
	// the card's wide breakpoint is the condition whose block widens the interior's inset.
	const wideAt = turnOf('.card-body', 'padding');
	const [contributionDrop] = conditionsOf(partSheet, '@container donate not (min-width: ');
	if (contributionDrop === undefined) throw new Error('no container condition drops the chips');
	const cadenceTrack = declared(layoutSheet, '.segment', 'grid-template-columns');
	const cadenceLeast = /minmax\(([^,]+),/.exec(cadenceTrack)?.[1];
	if (cadenceLeast === undefined) throw new Error(`no track minimum in ${cadenceTrack}`);
	/** a gap its rule states through a custom property it declares itself (`--_column-gap`). */
	const ownGap = (selector: string): number =>
		length(declared(layoutSheet, selector, 'gap'), {
			...host,
			...declarations(layoutSheet, selector)
		});
	/** the card's leading, a bare multiple every line on the step inherits. */
	const leading = px(declared(partSheet, "[part~='card']", 'line-height'), host, { em: 0, rem: 0 });
	/** a tile's own lengths, which resolve against the tile's size rather than the card's. */
	const tile = "[part~='amount-option']";
	const tileSize = length(declared(partSheet, tile, 'font-size'));
	const tileLength = (value: string): number =>
		px(firstOf(value), host, { em: tileSize, rem: ROOT });
	const captionSize = tileLength(declared(partSheet, '.amount-label', 'font-size'));
	/** a weight a caption inherits from its tile, as a table in ./face.ts is taken at. */
	const weightOf = (selector: string): FaceWeight => {
		const weight = px(declared(partSheet, selector, 'font-weight'), host, { em: 0, rem: 0 });
		if (!isFaceWeight(weight)) throw new Error(`no advances at weight ${weight}`);
		return weight;
	};
	/** the trigger's own custom properties and its marks', over the card's. */
	const triggerScope = registryScope(
		avatarTriggerSheet,
		'.ds-text-btn.ds-avatar-trigger',
		'.ds-avatar-trigger .ds-avatar'
	);
	const triggerLength = (value: string): number =>
		px(value, triggerScope, { em: cardSize, rem: ROOT });
	const triggerType = registryScope(textButtonSheet, '.ds-text-btn-sm');
	const triggerSize = px('var(--ds-text-sm)', triggerType, { em: cardSize, rem: ROOT });
	/** the press over the notify pair: its floor, less the slack it pays back over its words. */
	const quiet = "[part~='action-quiet']:where(:not(.ds-btn))";
	const quietLine =
		length(declared(partSheet, ".tribute [part~='action-quiet']", 'font-size')) * leading;
	const notify =
		length(declared(partSheet, quiet, 'min-block-size')) +
		length(
			declared(layoutSheet, ".tribute [part~='action-quiet']", 'margin-block-start').replaceAll(
				'1lh',
				`${quietLine}px`
			)
		);
	return {
		cardBorder: length(declared(partSheet, "[part~='card']", 'border')),
		inset: length(declared(layoutSheet, '.card-body', 'padding')),
		insetWide: length(
			declared(layoutSheet, '.card-body', 'padding', `@container donate (min-width: ${wideAt})`)
		),
		wideFrom: length(wideAt),
		stepGap: ownGap('.step'),
		head: length(declared(layoutSheet, '.step-dots', 'block-size')),
		labelLine,
		groupGap: ownGap('.group'),
		trayChrome: 2 * trayEdge + 2 * trayPad,
		cadence: length(declared(partSheet, "[part~='frequency-option']", 'min-block-size')),
		cadenceLeast: length(cadenceLeast),
		cadenceGap: length(declared(layoutSheet, '.segment', 'gap')),
		pillLine: length(
			declared(layoutSheet, '.amount-head:has(> .unit-pill:not([hidden]))', 'min-block-size')
		),
		tile: length(declared(partSheet, tile, 'min-block-size')),
		tilePad: tileLength(declared(partSheet, tile, 'padding')),
		figureLine: tileSize * leading,
		captionGap: tileLength(declared(partSheet, `${tile}:has(.amount-label)`, 'gap')),
		captionSize,
		captionLine: captionSize * leading,
		tileWeight: weightOf(tile),
		chosenWeight: weightOf(`${tile}[part~='selected']`),
		tileGap: length(declared(layoutSheet, '.tiles', 'gap')),
		tileColumns: repeatCount(declared(layoutSheet, '.tiles', 'grid-template-columns')),
		entry: length(declared(partSheet, "[part~='amount-input']", 'min-block-size')),
		program: insetBox,
		fieldBox,
		// the breakpoint whose block stands the honoree's name beside the kind of dedication.
		dedicationLineFrom: length(turnOf('.dedication > input', 'grid-column')),
		dedicationGap: ownGap('.dedication'),
		tributeGap: length(declared(layoutSheet, '.tribute .disclosure-inner', '--_column-gap')),
		notify,
		contributionEdges:
			2 * length(declared(partSheet, '.row.contribution', 'padding-block')) +
			2 * length(declared(partSheet, '.row.contribution', 'border-block')),
		contributionGap: length(declared(partSheet, '.row.contribution', 'row-gap')),
		contributionLineGap: length(declared(partSheet, '.contribution-line', 'gap')),
		// the breakpoint the chips drop under their label below.
		contributionDrop: length(contributionDrop),
		labelSize: length(declared(partSheet, '.row-label', 'font-size')),
		chip: length(
			declared(partSheet, ".contribution-chips > [part~='amount-option']", 'block-size')
		),
		noteSize: length(declared(partSheet, '.contribution-note', 'font-size')),
		leading,
		check: length(declared(layoutSheet, '.check-row', 'min-block-size')),
		pairMargin: length(declared(layoutSheet, '.disclosure + .disclosure', 'margin-block-start')),
		action: length(
			declared(buttonSheet, '.ds-btn-lg', 'min-block-size'),
			registryScope(buttonSheet, '.ds-btn', '.ds-btn-lg')
		),
		nextGap: length(declared(layoutSheet, '.next', 'gap')),
		// the trigger's floor is the seam's, which lets the box take its content's height over the
		// registry's 44px (../styles/seams.css), so the drawn height below is what holds it.
		trigger: triggerLength(declared(seamSheet, '.ds-text-btn.ds-avatar-trigger', 'min-block-size')),
		triggerSize,
		triggerLine:
			triggerSize *
			px(declared(textButtonSheet, '.ds-text-btn-sm', 'line-height'), triggerType, {
				em: 0,
				rem: 0
			}),
		marksGap: triggerLength(
			declared(layoutSheet, '.next > .ds-avatar-trigger > .ds-avatar-group', 'margin-inline-start')
		),
		mark: triggerLength('var(--ds-avatar)'),
		markOverlap: triggerLength(
			declared(
				seamSheet,
				'.ds-avatar-trigger .ds-avatar-group > .ds-avatar:not(:first-child)',
				'margin-inline-start'
			)
		)
	};
}

/** `count` from a `repeat(count, …)` track list. */
function repeatCount(tracks: string): number {
	const count = /^repeat\((\d+),/.exec(tracks)?.[1];
	if (count === undefined) throw new Error(`no column count in ${tracks}`);
	return Number(count);
}

/** the card's inset at `width`, and the width its content has inside the inset and the hairlines. */
function cardShape(
	sheet: SheetLengths,
	width: number
): { readonly inset: number; readonly box: number; readonly content: number } {
	// the container conditions read the card's content box, which is the card inside its hairlines.
	const box = width - 2 * sheet.cardBorder;
	const inset = box >= sheet.wideFrom ? sheet.insetWide : sheet.inset;
	return { inset, box, content: box - 2 * inset };
}

/** the How often group: its legend's line, then the track, which wraps where the card is too narrow. */
function cadenceHeight(sheet: SheetLengths, cadences: number, content: number): number {
	const inner = content - sheet.trayChrome;
	const across = Math.max(
		1,
		Math.floor((inner + sheet.cadenceGap) / (sheet.cadenceLeast + sheet.cadenceGap))
	);
	const lines = Math.ceil(cadences / Math.min(across, cadences));
	return (
		sheet.labelLine +
		sheet.groupGap +
		sheet.trayChrome +
		lines * sheet.cadence +
		(lines - 1) * sheet.cadenceGap
	);
}

/**
 * the dedication's opened body, under its tick: the kind of dedication and the honoree's name on one
 * line where the card's content box `box` is past the breakpoint that joins them and the name under
 * the kind where it is not, then the press that opens the notify pair. its refusals and the pair
 * itself are hidden on an opened, empty dedication.
 */
function tributeBodyHeight(sheet: SheetLengths, box: number): number {
	const dedication =
		box >= sheet.dedicationLineFrom ? sheet.fieldBox : 2 * sheet.fieldBox + sheet.dedicationGap;
	return dedication + sheet.tributeGap + sheet.notify;
}

/**
 * the How much group: its line — the pill's where the form offers more than one currency, the
 * label's otherwise — then the tray: the presets and other, so many across, or the free entry alone
 * where the form suggests one amount or none (`tiled` in ../views.ts).
 */
function amountHeight(sheet: SheetLengths, config: FormConfig, content: number): number {
	const head = config.currencies.length > 1 ? sheet.pillLine : sheet.labelLine;
	const presets = giftCurrency(config).suggestedAmountsMinor;
	if (presets.length < 2) return head + sheet.groupGap + sheet.entry;
	// the presets in order, then other, which carries no caption. the card opens on the smallest
	// preset (`settledDraft` in ../checkout.machine.ts), and a chosen tile's words are heavier.
	const opening = Math.min(...presets);
	const captions = [
		...presets.map((minor) => ({
			words: config.amountLabels?.[String(minor)],
			weight: minor === opening ? sheet.chosenWeight : sheet.tileWeight
		})),
		{ words: undefined, weight: sheet.tileWeight }
	];
	const cell =
		(content - sheet.trayChrome - (sheet.tileColumns - 1) * sheet.tileGap) / sheet.tileColumns;
	const room = cell - 2 * sheet.tilePad;
	const rows: number[] = [];
	for (let at = 0; at < captions.length; at += sheet.tileColumns) {
		const tiles = captions
			.slice(at, at + sheet.tileColumns)
			.map(({ words, weight }) =>
				words === undefined
					? sheet.tile
					: Math.max(
							sheet.tile,
							2 * sheet.tilePad +
								sheet.figureLine +
								sheet.captionGap +
								wrappedLines([{ words, face: `${FACE_SIZE}/${weight}` }], room, sheet.captionSize) *
									sheet.captionLine
						)
			);
		rows.push(Math.max(...tiles));
	}
	return (
		head +
		sheet.groupGap +
		sheet.trayChrome +
		rows.reduce((sum, row) => sum + row, 0) +
		(rows.length - 1) * sheet.tileGap
	);
}

/**
 * the lines `runs` wrap to end to end in `room` px at `size` px, broken at spaces as the card breaks
 * them; a word wider than the room stands on a line of its own rather than breaking.
 */
function wrappedLines(
	runs: readonly { readonly words: string; readonly face: Face }[],
	room: number,
	size: number
): number {
	let lines = 1;
	let used = 0;
	for (const { words, face } of runs) {
		const scale = size / sizeOf(face);
		const space = textWidth(' ', face) * scale;
		for (const word of words.split(/\s+/).filter((part) => part !== '')) {
			const width = textWidth(word, face) * scale;
			if (used === 0) used = width;
			else if (used + space + width <= room) used += space + width;
			else {
				lines += 1;
				used = width;
			}
		}
	}
	return lines;
}

/**
 * the contribution row where the step opens with it, and nothing where it does not: its hairlines and
 * padding, the ask and the chips on one line where the card is wide enough and on two where it is not,
 * and the platform's line under them. no chip opens picked, so the custom box is never in it.
 */
function contributionRows(
	sheet: SheetLengths,
	config: FormConfig,
	choices: PageChoices,
	card: ReturnType<typeof cardShape>
): readonly number[] {
	const { contribution, sponsor, frequencies } = config;
	if (contribution === undefined || sponsor === undefined) return [];
	const opensRepeating = choices.openMonthly && frequencies.includes('monthly');
	const opening = !opensRepeating && frequencies.includes('one_time') ? 'one_time' : 'monthly';
	if (!takesContribution(opening, restingMethod(config))) return [];
	const line =
		card.box >= sheet.contributionDrop
			? Math.max(sheet.labelLine, sheet.chip)
			: wrappedLines(
					[{ words: CONTRIBUTION_LABEL, face: '14/400' }],
					card.content,
					sheet.labelSize
				) *
					sheet.labelLine +
				sheet.contributionLineGap +
				sheet.chip;
	const note = wrappedLines(
		[
			{ words: contributionSponsor(sponsorShortName(sponsor.legalName)), face: '12/600' },
			{ words: CONTRIBUTION_ASK, face: '12/400' }
		],
		card.content,
		sheet.noteSize
	);
	return [
		sheet.contributionEdges + line + sheet.contributionGap + note * sheet.noteSize * sheet.leading
	];
}

/** whether the form draws the program select: a cause to pick, and a page that holds none. */
function choosesProgram(config: FormConfig, choices: PageChoices): boolean {
	return config.program?.mode === 'choice' && !choices.programOnPage;
}

/** the rail the step rests on as the card opens (`pickedMethod` in ../checkout.machine.ts). */
function restingMethod(config: FormConfig): PaymentMethod | undefined {
	return config.paymentMethods.includes('card')
		? 'card'
		: PAYMENT_METHODS.find((method) => config.paymentMethods.includes(method));
}

/**
 * the trigger to the other ways to pay as the card opens, or `null` where it draws none: the rows
 * the drawer lists, as `drawerRails` in ../connect.ts offers its rails, wallets aside, with the rail
 * the step rests on picked.
 */
function triggerOf(config: FormConfig): MethodTrigger | null {
	const oneTime = config.frequencies.includes('one_time');
	const listed = config.paymentMethods.filter((method: PaymentMethod) => {
		if (method === 'apple_pay' || method === 'google_pay') return false;
		if (method === 'crypto') return oneTime && (config.coins?.length ?? 0) > 0;
		if (ONE_TIME_RAILS.includes(method)) return oneTime;
		return true;
	});
	return methodTrigger(
		methodRows(config, {
			offered: listed,
			picked: restingMethod(config),
			currency: giftCurrency(config).code,
			amountMinor: undefined,
			coversFee: false
		})
	);
}

/**
 * the trigger's box in a card whose content is `content` px across: one run of text, the words and
 * then the marks the gap after the last word (`.next > .ds-text-btn.ds-avatar-trigger` in
 * ../styles/layout.css), on one line where the run fits and wrapped onto a second where it does not,
 * the marks on the last. the box is that run's height, a line or two, since the seam that lifts the
 * registry's 44px floor (../styles/seams.css) leaves `sheet.trigger` at none, so a card too narrow
 * for the run on one line stands a line taller. the run is counted on two lines at most, which holds
 * while `payment method` and the marks fit the card on a line together.
 */
function triggerHeight(sheet: SheetLengths, trigger: MethodTrigger, content: number): number {
	const marks = trigger.marks.length + (trigger.more > 0 ? 1 : 0);
	const stack =
		marks === 0 ? 0 : sheet.marksGap + sheet.mark + (marks - 1) * (sheet.mark + sheet.markOverlap);
	const words = (TRIGGER_LABEL_WIDTH * sheet.triggerSize) / FACE_SIZE;
	const lines = words + stack <= content ? 1 : 2;
	const last = marks === 0 ? sheet.triggerLine : Math.max(sheet.triggerLine, sheet.mark);
	return Math.max(sheet.trigger, (lines - 1) * sheet.triggerLine + last);
}
