// the card's DOM: built once, then patched from each snapshot.
//
// built once and patched, never re-rendered. every option this form offers is a predicate over a
// configuration that cannot change after boot, so the node set is fixed and only its attributes
// move. re-creating the subtree per snapshot would take the caret out of the field a donor is
// typing in and drop focus on every keystroke, which on a payment screen is not a performance
// question.
//
// the types here are the adapter. ./connect.ts builds plain records and hands them to a
// `normalize` a consumer supplies — so a consumer is that function plus these types, and this is
// the DOM's copy of them. what is deliberately absent from `ButtonProps` is `disabled`: a second
// press is dropped by the flow's shape (`quoting` has no `SUBMIT` handler) and ./connect.spec.ts
// asserts no getter emits the prop at all, so nothing here can set the attribute.
//
// no flow logic. which frequencies exist, which amounts are suggested, whether the fee is being
// covered — every one of those is answered by ./connect.ts and read here. a predicate recomputed
// in this file is the same answer derived twice, on a page nobody here can reach.

import {
	sponsorShortName,
	type CheckoutApi,
	type EmployerAsk,
	type PropTypes,
	type State
} from './connect';
import type { ContributionRefusal } from './checkout.machine';
import { type AmountBounds, amountLabelIn, asPriced, openingCurrency } from './currency';
import { isUnitedStates, US_STATES } from './address';
import { createCountryCombobox, type CountryCombobox } from './country-combobox';
import { createSelect } from './select';
import { glyph } from './glyph';
import { goalReading } from './goal';
import { createEmployerAsk, type EmployerAskScreen } from './employer-ask';
import { createDepositBlock, type DepositScreen, type ExpiryUnit } from './deposit';
import { createIraPanel } from './ira-panel';
import { instructionsMailto, pledgeDetails, pledgeSummary } from './pledge';
import {
	BENEFITS,
	createPledgeBlock,
	createPledgeList,
	spokenNotice,
	type PledgeNotice,
	type PledgeScreen
} from './pledge-screen';
import {
	CONTINUE,
	COVER_THE_FEE,
	coinRefusalSentence,
	limitWords,
	REVIEW,
	TOTAL,
	type CoinReview,
	type UnitMark,
	type UnitPill
} from './unit';
import { createMethodDrawer } from './method-drawer';
import { movedWords } from './methods';
import { createUnitPanel, type UnitChoice, type UnitPanelHandlers } from './unit-panel';
import {
	isWalletMethod,
	MAX_TRIBUTE_MESSAGE,
	normalizeLines,
	type AmountDecision,
	type PayerField
} from './value';
import { RECONCILIATION_LABELS } from './fee';
import { coveredFeeLine } from './fee-line';
import {
	codeOf,
	currencySymbol,
	formatBare,
	formatBareOffer,
	formatFigure,
	formatMinor,
	formatOffer,
	parseMinor
} from './money';
import { regroup, type Typed } from './typed';
import { CARD_THEME, part, partWhen, REGISTRY_CLASS } from './parts';
import {
	FREQUENCY_LABELS,
	PAYMENT_METHOD_LABELS,
	type FormConfig,
	type Frequency,
	type PaymentMethod,
	type Pledge
} from './v1';

/** one member of a native radio family, as ./connect.ts states it. */
type Option = {
	readonly value: string | number;
	readonly label?: string;
	readonly checked: boolean;
	/**
	 * a cadence the flow does not take now, drawn `aria-disabled`. its press is still sent and
	 * refused, and the patch that answers it puts the radio back on the cadence the flow holds.
	 */
	readonly unavailable?: boolean;
	readonly onChange: () => void;
};

type GroupProps = {
	readonly name: string;
	readonly options: readonly Option[];
	/**
	 * a figure typed into the group's own entry, where a group has one. `null` is the box emptied
	 * rather than a figure.
	 *
	 * named for the typing rather than for the box, because the box is no longer the alternative to
	 * the options beside it: a press on one of those writes into it too (`build` below), and it does
	 * so without coming through here.
	 */
	readonly onTyped?: (amountMinor: number | null) => void;
};

type FieldProps = {
	readonly name: string;
	readonly type?: string;
	/** the platform's own rule for this field, set as the attribute and read back off `validity`. */
	readonly required?: boolean;
	/** the second half of that rule, where `required` alone would pass on a space. */
	readonly pattern?: string;
	/** the cap the endpoint holds this box to, which the platform enforces as it is typed. */
	readonly maxLength?: number;
	readonly value: string;
	readonly onChange: (value: string) => void;
	/** the box being left, where a field has something to settle then (`contributionField`). */
	readonly onCommit?: () => void;
};

/**
 * one choice from a closed vocabulary, as ./connect.ts states it, drawn by ./select.ts.
 *
 * every option carries its words, unlike `Option` above where a frequency's label is optional and
 * an amount tile draws a formatted figure instead. a select has nothing but its words.
 */
type SelectProps = {
	readonly name: string;
	readonly value: string;
	readonly options: readonly { readonly value: string; readonly label: string }[];
	readonly onChange: (value: string) => void;
};

/** the gift pill's list as ./connect.ts projects it (`giftSelect`): a select, and what the panel reads beside. */
type UnitSelectProps = Omit<SelectProps, 'options' | 'onChange'> &
	Pick<UnitChoice, 'search' | 'stocks' | 'options' | 'onChange'>;

type ButtonProps = {
	readonly 'aria-busy': boolean;
	readonly onClick: () => void;
	readonly totalMinor?: number | null;
	readonly pressed?: boolean;
	readonly label?: string;
	/** whether the flow would take a press on a mark on the step head. */
	readonly available?: boolean;
};

export type DomApi = CheckoutApi<{
	button: ButtonProps;
	group: GroupProps;
	field: FieldProps;
	select: SelectProps;
}>;

/**
 * the DOM's `normalize`, and it renames nothing.
 *
 * the records ./connect.ts builds are already the shape this file reads, so the adapter is the
 * types above rather than a translation. a framework whose props differ is where the function
 * body does work.
 */
export const domPropTypes: PropTypes<{
	button: ButtonProps;
	group: GroupProps;
	field: FieldProps;
	select: SelectProps;
}> = {
	button: (props) => props as unknown as ButtonProps,
	group: (props) => props as unknown as GroupProps,
	field: (props) => props as unknown as FieldProps,
	select: (props) => props as unknown as SelectProps
};

/**
 * the shape the skeleton is drawn at before the org's own is known.
 *
 * the form a deployment starts with rather than an empty box, so the reflow when the configuration
 * lands is a change of content and not a change of height. three cadences is the full set a
 * deployment can offer, and six tiles is what `NEW_FORM`'s five suggestions
 * (packages/app/src/lib/forms/new-form.ts) come out at once the Other tile is counted — two rows at
 * every width, which the real tray's own grid decides from these six as it would from the org's
 * own (`.tiles` in ./styles/layout.css). the box it stands in is `.loading`'s floor, which
 * is that form's whole first step (../embed/reservation.ts).
 *
 * a form suggesting more draws more rows than these and comes out taller, and that is the trade:
 * the shape is the one a deployment starts on rather than the one every card can.
 */
export const DEFAULT_SHAPE = { frequencies: 3, amounts: 6 } as const;

type Attributes = Record<string, string | number | boolean | undefined>;

/**
 * appends children, each through `appendChild`.
 */
export function put(doc: Document, parent: Node, children: readonly (Node | string)[]): void {
	for (const child of children) {
		parent.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
	}
}

function make<K extends keyof HTMLElementTagNameMap>(
	doc: Document,
	tag: K,
	attributes: Attributes = {},
	children: readonly (Node | string)[] = []
): HTMLElementTagNameMap[K] {
	const node = doc.createElement(tag);
	for (const [name, value] of Object.entries(attributes)) {
		if (value === undefined || value === false) continue;
		node.setAttribute(name, value === true ? '' : String(value));
	}
	put(doc, node, children);
	return node;
}

/**
 * the mark a busy control carries, and it never moves the label.
 *
 * out of flow, so appending it costs no width: a control whose words shift under a donor's cursor at
 * the moment of pressing it is a flinch. it is hidden from the accessibility tree because the words
 * for what is happening are on the card's live region.
 */
function spinner(doc: Document): HTMLElement {
	return make(doc, 'span', { class: 'ds-spinner', 'aria-hidden': 'true' });
}

/** sets an attribute or removes it, so an absent state leaves no empty attribute behind. */
function toggleAttribute(node: Element, name: string, value: string | null): void {
	if (value === null) node.removeAttribute(name);
	else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

/** writes a value only when it differs, so the caret does not move under a donor mid-word. */
function setValue(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	if (field.value !== value) field.value = value;
}

function setText(node: Node, text: string): void {
	if (node.textContent !== text) node.textContent = text;
}

function setHidden(node: HTMLElement, hidden: boolean): void {
	if (node.hidden !== hidden) node.hidden = hidden;
}

/** what a refusal of money says: the reason, and the way past it where there is one to name. */
type MoneyWords = { readonly reason: string; readonly remedy: string | null };

/** the two as one run, for the live region. */
function spokenWords({ reason, remedy }: MoneyWords): string {
	return remedy === null ? reason : `${reason}. ${remedy}`;
}

/** the message a refused amount or total is given, one line each for the reason and the way past it. */
function moneyMessage(
	doc: Document,
	id: string
): { readonly node: HTMLElement; set(words: MoneyWords | null): void } {
	const reason = make(doc, 'span', { class: 'message-reason' });
	const remedy = make(doc, 'span', { class: 'message-remedy', hidden: true });
	const node = make(doc, 'p', { class: 'message money', id, hidden: true }, [reason, remedy]);
	return {
		node,
		set(words) {
			setText(reason, words?.reason ?? '');
			setText(remedy, words?.remedy ?? '');
			setHidden(remedy, (words?.remedy ?? null) === null);
			setHidden(node, words === null);
		}
	};
}

/**
 * groups the digits of a money box as they are typed (./typed.ts), then says the box was typed in.
 * it listens to `beforeinput` too, the last moment the text an edit is made to can be read.
 */
function groupAsTyped(
	input: HTMLInputElement,
	regrouped: (before: string, next: Typed) => Typed,
	onTyped: () => void
): void {
	let before = '';
	let forward = false;
	const group = () => {
		const next = regrouped(before, {
			text: input.value,
			caret: input.selectionStart ?? input.value.length
		});
		// Delete pressed before a separator, which grouping puts straight back: the caret steps over it,
		// or every further press would do the same.
		const caret = next.caret + (forward && next.text === before ? 1 : 0);
		before = '';
		forward = false;
		if (next.text === input.value) return;
		input.value = next.text;
		input.setSelectionRange(caret, caret);
	};
	// a keyboard still composing owns the text it is writing: it is grouped, and read, once that is
	// done, against the text it began from.
	input.addEventListener('compositionstart', () => {
		before = input.value;
	});
	input.addEventListener('beforeinput', (event) => {
		if (event.isComposing) return;
		before = input.value;
		forward = event.inputType === 'deleteContentForward';
	});
	const settled = () => {
		group();
		onTyped();
	};
	input.addEventListener('input', (event) => {
		if (!(event as Partial<InputEvent>).isComposing) settled();
	});
	input.addEventListener('compositionend', settled);
}

/** what sets the width of a line of text, as a box's computed style holds it. */
const LINE_FACE = [
	'font-family',
	'font-size',
	'font-weight',
	'font-style',
	'font-stretch',
	'font-variant-numeric',
	'font-feature-settings',
	'font-kerning',
	'letter-spacing',
	'word-spacing'
] as const;

/**
 * the width of a box's value set on one line as the box draws it, read off `mirror`: an
 * out-of-flow span in the same shadow root (`.adorn-measure` in ./styles/parts.css) that takes the
 * box's computed face for the reading and holds no text after it.
 *
 * the box's `scrollWidth` cannot answer it: a text box laid in a row beside its marks is as wide as
 * the room left to it and scrolls a value too long for that room under the marks, so `scrollWidth`
 * reads the box's own width whether the value fits or not (`placeFigure` below). nor can a canvas:
 * the box draws tabular digits (`[part~='amount-input']` in ./styles/parts.css), a canvas has no
 * setting for a numeric variant, and in most faces a tabular `1` is wider than a proportional one.
 *
 * `null` until every face the document is still fetching has loaded: an unloaded face's string
 * reads as loaded, and a width taken then is the fallback face's, which is a different answer.
 */
function inputTextWidth(box: HTMLInputElement, mirror: HTMLElement): number | null {
	const view = box.ownerDocument.defaultView;
	if (box.value === '' || view === null) return 0;
	if (view.document.fonts?.status === 'loading') return null;
	const face = view.getComputedStyle(box);
	for (const name of LINE_FACE) mirror.style.setProperty(name, face.getPropertyValue(name));
	mirror.textContent = box.value;
	const width = mirror.getBoundingClientRect().width;
	mirror.textContent = '';
	return width;
}

/**
 * the inline room a box gives its value: its laid inline size, less its inline border and padding.
 *
 * the laid inline size is the computed `inline-size`, which for a `border-box` box (the `*` rule in
 * ./styles/layout.css) is its used border-box width. read with the estimate inside, where the box's
 * end padding is `--_sp2` and the marks stand in the row beside it, this is the room the value has
 * beside them. it is not `clientWidth`, which is rounded to a whole pixel.
 */
function contentRoom(box: HTMLElement): number {
	const view = box.ownerDocument.defaultView;
	if (view === null) return box.clientWidth;
	const face = view.getComputedStyle(box);
	return (
		(Number.parseFloat(face.getPropertyValue('inline-size')) || 0) -
		(Number.parseFloat(face.getPropertyValue('border-inline-start-width')) || 0) -
		(Number.parseFloat(face.getPropertyValue('border-inline-end-width')) || 0) -
		(Number.parseFloat(face.getPropertyValue('padding-inline-start')) || 0) -
		(Number.parseFloat(face.getPropertyValue('padding-inline-end')) || 0)
	);
}

/** puts a node in or out of a parent, touching the tree only when that changes. */
function presentIn(
	parent: HTMLElement,
	node: HTMLElement,
	present: boolean,
	where: 'prepend' | 'append'
): void {
	if (present === (node.parentNode === parent)) return;
	if (!present) node.remove();
	else parent[where](node);
}

/**
 * the four screens the card has, in the order a donor meets them.
 *
 * three of them are the numbered steps and the fourth is every full-card screen there is. the
 * order is what the entry motion reads a direction off (./styles/motion.css), so it is a list
 * rather than a set.
 */
const SCREENS = ['amount', 'details', 'give', 'takeover'] as const;
type Screen = (typeof SCREENS)[number];

/**
 * what each numbered step is called, in the order a donor is asked.
 *
 * one list for the three things that have to agree about it: the heading a step draws (a
 * pledge's review step draws its own, `REVIEW_HEADINGS` below), what the count says, and how many
 * marks the head carries and what each of them is named for (`stepHead` below). stated twice, a head
 * added later says "Step 4 of 3" or draws a mark named for a screen that is not the one it moves to,
 * and neither is visible from the other's site.
 *
 * the order is the machine's — `NUMBERED_STEPS` in ./checkout.machine.ts — because the marks are
 * drawn from `stepButtons` (./connect.ts) in the order that list is projected in. the two say the
 * same thing about the same three screens, in the words each layer needs: the flow names states,
 * this names what a donor reads.
 */
const STEP_HEADINGS = ['Your gift', 'Your details', REVIEW] as const;

/**
 * how many numbered steps a donor is told there are, which is the length of the list above.
 *
 * named for the count rather than for the steps: `NUMBERED_STEPS` in ./checkout.machine.ts is the
 * three state names themselves, and one directory holding that name for both a list and its length
 * is a citation that resolves to the wrong thing from whichever file the reader is standing in.
 */
const STEP_COUNT = STEP_HEADINGS.length;

/**
 * what the card is showing.
 *
 * `working` stays where it happened. the flow collapses boot, authorizing, resending, retaking,
 * quoting, quoted, confirming and resuming into one thing a donor is told — something is happening — so the projection cannot say
 * which screen asked, and the last one shown is the answer. without that, the press on the review
 * step drops the donor onto a blank frame for the length of a request that spans two beats.
 *
 * the one exception is a `working` that carries no decided gift at all. `boot` is never observed
 * (its `always` fires before the first snapshot), so that is a resume: a donor back from wherever
 * they authorized, on a page that must not show them an empty donation form while it finds out
 * whether they have already paid.
 */
function visibleStep(api: DomApi, last: Screen): Screen {
	const { state } = api;
	if (state.step === 'amount') return 'amount';
	if (state.step === 'details') return 'details';
	if (state.step === 'give') return 'give';
	if (state.step === 'working') return state.fv === undefined ? 'takeover' : last;
	return 'takeover';
}

/**
 * whether the caret is inside `node`, read off `node`'s own root.
 *
 * the root is the one place the caret is visible from wherever the element is mounted: a host page
 * may hold it inside a closed shadow root of its own, and nothing above that root sees in.
 */
function holdsCaret(node: Element): boolean {
	return node.contains((node.getRootNode() as Document | ShadowRoot).activeElement);
}

/**
 * every shadow root a card has been painted in, which is how one card tells another holding the
 * caret.
 *
 * module-wide, so it spans every tag this module defined. a card from another copy of this module
 * — a page loading two deployments' embed.js — is not in it, and a caret there reads as the host
 * page's.
 */
const cardRoots = new WeakSet<Node>();

/**
 * whether the caret is in a card other than the one painted in `own`, as far as the page lets it
 * be followed.
 *
 * the search starts in the scope `own`'s host stands in, which this card can always read, and
 * climbs a scope at a time until one holds the caret. from there it follows open shadow roots down
 * — every card's is open — and walks back up past hosts, so a caret in another card's payment
 * fields, which are that host's own light dom, counts as in that card. a card inside a closed root
 * this one does not also stand in is out of sight, and reads as the host page.
 */
function caretInAnotherCard(own: ShadowRoot): boolean {
	// a host off the document is its own root, and an element has no `activeElement` at all.
	let scope: Node = own.host.getRootNode();
	let caret = (scope as Partial<Document | ShadowRoot>).activeElement ?? null;
	while (caret === null && scope.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in scope) {
		scope = (scope as ShadowRoot).host.getRootNode();
		caret = (scope as Partial<Document | ShadowRoot>).activeElement ?? null;
	}
	while (caret?.shadowRoot?.activeElement) caret = caret.shadowRoot.activeElement;
	for (let node: Node | null = caret; node != null; ) {
		const shadow = (node as Partial<Element>).shadowRoot;
		if (shadow != null && shadow !== own && cardRoots.has(shadow)) return true;
		node = node.parentNode ?? (node as Partial<ShadowRoot>).host ?? null;
	}
	return false;
}

/**
 * whether the caret is on nothing a donor could be using: nowhere on the page, or on a box the card
 * painted in `own` stands in, `<body>` included.
 */
export function caretAroundCard(own: ShadowRoot): boolean {
	let caret = own.ownerDocument.activeElement;
	while (caret?.shadowRoot?.activeElement) caret = caret.shadowRoot.activeElement;
	if (caret === null) return true;
	for (let node: Node | null = own.host; node != null; ) {
		if (node === caret) return true;
		node = node.parentNode ?? (node as Partial<ShadowRoot>).host ?? null;
	}
	return false;
}

/**
 * who a donor on a given rail is waiting on, which is five answers rather than ten.
 *
 * the wallets are a card presented differently and wait on the same issuer; the two hosted-window
 * rails wait on the processor whose window opened, and there the word a donor read on the control
 * is the honest noun, so it is taken from `PAYMENT_METHOD_LABELS` rather than spelled a second time
 * here. a donor-advised fund's gift waits on the donor's own fund, which grants rather than charges
 * and which no label names — the fund is the donor's, not the processor's. `undefined` is a cold return — this page was handed a payment token and nothing else, and a
 * sentence naming a rail it does not have would be naming the wrong one on most of them.
 *
 * total over `PaymentMethod`, so a rail added to the vocabulary is a `pnpm check` failure here
 * rather than a donor reading about a bank they never chose.
 */
type Waiting =
	| { readonly kind: 'bank' }
	| { readonly kind: 'issuer' }
	| { readonly kind: 'window'; readonly name: string }
	| { readonly kind: 'fund' }
	| { readonly kind: 'unknown' };

function waitingOn(method: PaymentMethod | undefined): Waiting {
	if (method === undefined) return { kind: 'unknown' };
	switch (method) {
		case 'ach':
			return { kind: 'bank' };
		case 'card':
		case 'apple_pay':
		case 'google_pay':
			return { kind: 'issuer' };
		case 'paypal':
		case 'venmo':
			return { kind: 'window', name: PAYMENT_METHOD_LABELS[method] };
		case 'daf':
			return { kind: 'fund' };
		// sent from the donor's own wallet, so no window or bank is waited on and none is named.
		case 'crypto':
			return { kind: 'unknown' };
		// sent later by the donor's broker or custodian, and nothing on this page waits on either.
		case 'stock':
		case 'ira_qcd':
			return { kind: 'unknown' };
	}
}

/**
 * the redirect screen.
 *
 * the body is the same promise on every rail — keep this window open — because it is true wherever
 * the donor was sent, and the heading is not: a donor who pressed PayPal is in a window PayPal
 * opened rather than at a bank, and telling them to continue at one names a place they are not.
 */
function redirectingHeading(method: PaymentMethod | undefined): string {
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return 'Continue at your bank';
		case 'issuer':
			return 'Continue with your card issuer';
		case 'window':
			return `Continue in ${waiting.name}`;
		case 'fund':
			return 'Continue in your fund’s window';
		case 'unknown':
			return 'Continue with this payment';
	}
}

function redirectingBody(method: PaymentMethod | undefined): string {
	const keepOpen = 'Keep this window open until you are sent back.';
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return `Your bank is checking this payment. ${keepOpen}`;
		case 'issuer':
			return `Your card issuer is checking this payment. ${keepOpen}`;
		case 'window':
			return `${waiting.name} is checking this payment. ${keepOpen}`;
		case 'fund':
			return `Your fund is checking this gift. ${keepOpen}`;
		case 'unknown':
			return `This payment is being checked. ${keepOpen}`;
	}
}

/**
 * the settling screen.
 *
 * the four-to-five-business-days sentence is the bank rail's alone and may not be said on another:
 * it is true of an ACH debit and of nothing else, and a donor told it about a PayPal gift has been
 * given a date the deployment cannot keep. what every rail's version does say is that the money has
 * not landed yet, which is the whole reason this screen is not the thank-you — and on the two
 * hosted-window rails it is the ordinary ending rather than the rare one, because the browser never
 * captures there and the server does (`outcomeOfTermination` in ./embed/paypal.ts). so the sentence
 * below promises no schedule: it is the last thing most donors on those rails see.
 */
function processingNote(method: PaymentMethod | undefined): string {
	switch (waitingOn(method).kind) {
		case 'bank':
			return 'This transfer has not settled yet.';
		case 'fund':
			return 'Your fund has not paid this grant yet.';
		default:
			return 'This payment has not settled yet.';
	}
}

/** what the settling screen's total is called: a fund grants a gift, and every other rail charges one. */
function processingTotalLabel(method: PaymentMethod | undefined): string {
	return waitingOn(method).kind === 'fund' ? 'Grant requested' : 'To be charged';
}

function processingBody(org: string, method: PaymentMethod | undefined): string {
	const told = `${org} has been told your gift is coming.`;
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return `Bank transfers usually take 4 to 5 business days to settle. ${told}`;
		case 'window':
			return `${waiting.name} has your approval and the payment has not finished clearing. ${told}`;
		case 'fund':
			return `Your fund has your grant request and pays it directly. ${told}`;
		case 'issuer':
		case 'unknown':
			return `This payment has not finished clearing. ${told}`;
	}
}

/**
 * the ending that claims nothing, in the words of whoever is still holding the gift.
 *
 * every rail's version claims as little as the bank's did: nothing here knows the charge landed, so
 * nothing here says a receipt is on its way.
 */
function indeterminateBody(org: string, method: PaymentMethod | undefined): string {
	const rest = `${org} will email you when it goes through. Nothing here will charge you a second time.`;
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return `Your gift has been sent to your bank for confirmation. ${rest}`;
		case 'issuer':
			return `Your gift has been sent to your card issuer for confirmation. ${rest}`;
		case 'window':
			return `Your gift has been sent to ${waiting.name} for confirmation. ${rest}`;
		case 'fund':
			return `Your gift has been sent to your fund for approval. ${rest}`;
		case 'unknown':
			return `Your gift has been sent for confirmation. ${rest}`;
	}
}

/**
 * what a busy flow says out loud, and it is not one sentence.
 *
 * the press on the review step spans a mint and a charge, and the two are different news to a
 * donor who cannot see the spinner: one is a form being submitted and the other is money moving.
 * a resume is neither, and keeps the plainer of the two — the words for what it is doing are the
 * takeover's own.
 */
function workingWords(state: State): string {
	if (state.step !== 'working' || state.phase !== 'confirming') return 'Working on your gift.';
	const waiting = waitingOn(state.method);
	switch (waiting.kind) {
		case 'bank':
			return 'Confirming your gift with your bank.';
		case 'issuer':
			return 'Confirming your gift with your card issuer.';
		case 'window':
			return `Confirming your gift with ${waiting.name}.`;
		case 'fund':
			return 'Confirming your gift with your fund.';
		case 'unknown':
			return 'Confirming your gift.';
	}
}

/**
 * the sentence a repeating gift owes the donor, or nothing at all for a one-off.
 *
 * stated on every screen that states a total, which is what the review step needs it for: a
 * monthly donor who reads a total alone has been told the amount and not the commitment. it takes
 * the figure it is given rather than reading one, so the sentence and the total above it are the
 * same number by construction.
 */
function recurringNote(
	amountMinor: number,
	frequency: keyof typeof FREQUENCY_LABELS,
	money: (minor: number) => string
): string {
	if (frequency === 'one_time') return '';
	return `Then ${money(amountMinor)} ${frequency === 'monthly' ? 'monthly' : 'yearly'} until you cancel.`;
}

/** what the receipt is saying about the money on a given screen, or that it is not shown. */
type Receipt = 'none' | 'charged' | 'pending';

/**
 * one full-card screen, as data.
 *
 * a descriptor rather than a branch per node. every takeover is the same set of elements with
 * different words in them, so what varies is stated once, in one place a reader can compare
 * screens across — and the patch below is then total over this record rather than a chain of
 * conditions that quietly leaves a node from the last screen on the next one.
 */
type Takeover = {
	readonly heading: string;
	/**
	 * whether the step marks stand beside the heading, as on the last step's head. a screen that
	 * draws them has no other way back.
	 */
	readonly marks: boolean;
	readonly body: string;
	readonly receipt: Receipt;
	/** what the receipt's total is called on this screen. */
	readonly totalLabel: string;
	/** the line inside the receipt block, under the total. */
	readonly receiptNote: string;
	/** announced through the live region, for the reader who is not looking at the figure. */
	readonly announce: string;
	/**
	 * announced as the screen arrives and held under its heading until another sentence replaces it,
	 * where `announce` is said by every patch: a sentence that must not come back once it has gone.
	 */
	readonly arrival: string;
	readonly mandate: string;
	readonly deadline: string;
	readonly failure: string;
	readonly primary: { readonly label: string; readonly submit: boolean } | null;
	/** where and how much to send a `crypto` gift, on the one screen that states it. */
	readonly deposit: DepositScreen | null;
	/**
	 * the press that starts a new card, on a screen the gift ended on. `ghost` draws it as the
	 * registry's ghost button rather than as words, which is how a pledge's thank-you draws its own.
	 */
	readonly secondary: { readonly label: string; readonly ghost?: true } | null;
	/** what a saved pledge's screens list (./pledge-screen.ts), on the screens that have one. */
	readonly pledge: PledgeScreen | null;
	/** a pledge's instructions, emailed: a link drawn as the registry's secondary button. */
	readonly secondaryLink: { readonly label: string; readonly href: string } | null;
	/**
	 * the last line of the address screen: its details are in the donor's inbox, so they may close
	 * this page.
	 */
	readonly secondaryNote: string;
	/** the thank-you's employer ask under the receipt (./employer-ask.ts), on the one screen that has it. */
	readonly employer: EmployerAskScreen | null;
	/** the program page's sentence sending the donor to the donate page (`PROGRAM_STOPPED` below). */
	readonly programStopped: boolean;
};

/**
 * what a program page's card says where its program stopped taking gifts, the link's words apart so
 * they can be a link. `/` is the deployment's own Donation page, and `program-id` is set only on a
 * page that deployment serves.
 */
export const PROGRAM_STOPPED = {
	before: 'This program stopped taking gifts. You can still give on the ',
	link: 'donate page',
	href: '/',
	after: '.'
} as const;

const BLANK: Takeover = {
	heading: '',
	marks: false,
	body: '',
	receipt: 'none',
	totalLabel: '',
	receiptNote: '',
	announce: '',
	arrival: '',
	mandate: '',
	deadline: '',
	failure: '',
	primary: null,
	deposit: null,
	secondary: null,
	secondaryNote: '',
	employer: null,
	pledge: null,
	secondaryLink: null,
	programStopped: false
};

/** the failure screen where a program page's program stopped taking gifts: no Try again, a way on. */
const PROGRAM_STOPPED_SCREEN: Takeover = {
	...BLANK,
	heading: 'This gift was not completed',
	announce: `${PROGRAM_STOPPED.before}${PROGRAM_STOPPED.link}${PROGRAM_STOPPED.after}`,
	programStopped: true
};

/**
 * a saved pledge's screen: the instructions while the donor has not said they asked for the
 * transfer, the same with the error notice where the last press was refused, or with the info notice
 * saying what to do with the new reference once the pledge was saved again, and the thank-you once a
 * told press reached the organisation. the thank-you keeps the details and the emailed instructions,
 * since a transfer can need them again after the donor has said it is asked for.
 *
 * the thank-you's notice names the address the receipt goes to, which is the pledge's own
 * (`Pledge.receiptTo` in ./v1.ts): the receipt is sent when staff mark the gift received, whatever
 * the deployment's `receipts` says about a charged gift's. a pledge with a blank address promises
 * no receipt, and the notice is the arrival line alone.
 */
function pledgedScreen(
	state: State & { readonly step: 'pledged' },
	config: FormConfig,
	money: (minor: number) => string
): Takeover {
	const { pledge } = state;
	const stock = pledge.method === 'stock';
	const summary = pledgeSummary(pledge, money);
	const details = pledgeDetails(pledge);
	const secondaryLink = {
		label: 'Email these instructions',
		href: instructionsMailto(pledge, config.orgLegalName, money)
	};
	if (state.phase === 'told') {
		const counts = {
			words: `Your gift counts when ${stock ? 'the shares arrive' : 'it arrives'}.`
		};
		const receiptTo = pledge.receiptTo.trim();
		const told: PledgeNotice = {
			tone: 'info',
			title: 'We’ve told the organization',
			lines:
				receiptTo === ''
					? [counts]
					: [counts, { words: `We’ll email a receipt to ${receiptTo} then.` }]
		};
		return {
			...BLANK,
			heading: 'Thank you',
			arrival: spokenNotice(told),
			pledge: { notice: told, lead: null, summary, details, benefits: null },
			secondaryLink,
			secondary: { label: 'Done', ghost: true }
		};
	}
	const notice = pendingNotice(state);
	return {
		...BLANK,
		heading: stock ? 'Your stock gift is pending' : 'Your IRA (QCD) gift is pending',
		// not while the next press is in flight, so a second refusal arrives into a cleared region.
		announce: notice === null || state.phase === 'telling' ? '' : spokenNotice(notice),
		pledge: {
			notice,
			lead: stock
				? [
						'Ask your broker to transfer these shares using the details below.',
						'Your gift counts when they arrive.'
					]
				: [
						'Ask your custodian to send this gift using the details below.',
						'Your gift counts when it arrives.'
					],
			summary,
			details,
			benefits: BENEFITS[pledge.method]
		},
		primary: {
			label: state.refused ? 'Try again' : toldLabel(pledge),
			submit: false
		},
		secondaryLink
	};
}

/** the press that tells the organisation the donor has asked for the transfer. */
function toldLabel(pledge: Pledge): string {
	return pledge.method === 'stock' ? 'I’ve contacted my broker' : 'I’ve asked my custodian';
}

/**
 * the notice on a pending screen, by how the last told press went. each says only what is true: a
 * pledge the endpoint could not find is not called saved, and one saved again has a line for the
 * donor who has not asked for the transfer yet and one for the donor who has, who must not ask twice.
 */
function pendingNotice(state: State & { readonly step: 'pledged' }): PledgeNotice | null {
	if (state.resave === 'done') {
		const holder = state.pledge.method === 'stock' ? 'broker' : 'custodian';
		return {
			tone: 'info',
			title: 'We saved your gift again',
			lines: [
				{ opening: `Not asked your ${holder} yet?`, words: 'Use the new reference below.' },
				{
					opening: 'Already asked?',
					words: `Don’t ask for a second transfer. Give your ${holder} the new reference, then press “${toldLabel(state.pledge)}”.`
				}
			]
		};
	}
	if (!state.refused) return null;
	return {
		tone: 'destructive',
		title: 'We couldn’t tell the organization',
		lines: [
			{
				words:
					state.resave === 'needed'
						? 'We couldn’t find your gift. Press Try again to save it again under a new reference.'
						: 'Your gift is saved. Check your connection and try again.'
			}
		]
	};
}

/**
 * a timestamp as a date the donor can act on, degrading the way ./money.ts does.
 *
 * absolute, never relative, and server-supplied for the same reason ledger time is. the donor may
 * read this page days after it was painted, by which point "within 10 days" names nothing they
 * can check.
 */
function formatDate(at: number, locale: string): string {
	try {
		return new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(at));
	} catch {
		return new Date(at).toISOString().slice(0, 10);
	}
}

/**
 * a timestamp as the date and the time of day, in the donor's own zone.
 *
 * the address a crypto gift is sent to closes seven days out at a given hour, so the date alone names
 * a day on which a send may already be too late. degrades the way `formatDate` above does.
 */
function formatMoment(at: number, locale: string): string {
	try {
		return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' }).format(
			new Date(at)
		);
	} catch {
		return new Date(at).toISOString().slice(0, 16).replace('T', ' ');
	}
}

/**
 * how long an address has left, in the words the line states it in.
 *
 * a duration rather than the moment it closes at, which is the one thing about this screen a donor
 * cannot be asked to convert: the card is on a page in any zone, and a send is a thing they do now.
 * which figure and which unit is the block's (`expiry` in ./deposit.ts).
 *
 * short units, because the line stands over the code at the card's small step and a spelled-out
 * `minutes` is the longest thing on it. the two abbreviations take no plural, which is what makes
 * them read as units rather than as clipped words; `day` is spelled, so it takes one.
 */
function expiresIn(left: number, unit: ExpiryUnit): string {
	if (unit === 'day') return `Expires in ${left} day${left === 1 ? '' : 's'}`;
	return `Expires in ${left} ${unit === 'hour' ? 'hr' : 'min'}`;
}

/** the address screen's block, in the copy deck's words for the deposit the quote handed over. */
function depositScreen(
	state: State & { readonly step: 'awaitingDeposit' },
	config: FormConfig,
	money: (minor: number) => string
): DepositScreen {
	const { deposit } = state;
	const org = config.orgLegalName;
	const coin = config.coins?.find((offered) => offered.coin === deposit.coin);
	return {
		// the processor's ticker where the served list names the coin, and its own code where it does
		// not: a figure with no unit beside it is not one a donor can type into a wallet.
		ticker: (coin?.ticker ?? deposit.coin).toUpperCase(),
		network: deposit.network,
		// both dangers of a crypto send, behind the one mark: the chain it goes out on, and — on a
		// payment carrying a memo — the string that is the whole of how it is matched to this donor.
		networkWarning:
			`Send on this network only, or your gift may not reach ${org}.` +
			(deposit.memo === null ? '' : ' Include the memo, or it cannot be matched to you.'),
		lines: (deposit.lines ?? []).map(({ label, coinAmount, amountMinor }) => ({
			label,
			figure: coinAmount,
			worth: money(amountMinor)
		})),
		total: { figure: deposit.coinAmount, worth: money(state.totalMinor) },
		instruction: { lead: 'Send ', toAddress: ' to this address ', andMemo: ' and include memo ' },
		address: deposit.address,
		memo: deposit.memo,
		qr: deposit.qr?.rows ?? null,
		expiry: {
			left: state.expiresIn,
			moment: formatMoment(Date.parse(deposit.validUntil), config.locale),
			words: expiresIn
		},
		status: 'Waiting for your gift'
	};
}

/**
 * what the thank-you says over a refused employer ask, by why it stands refused. an unanswered write
 * was called off without knowing whether the deployment saved it, so it is not said to have failed.
 * the blank sentence is the gift page's (`EMPLOYER_BLANK` in packages/app/src/routes/gift.$token.tsx).
 */
const EMPLOYER_REFUSAL: Readonly<Record<NonNullable<EmployerAsk['refusal']>, string>> = {
	refused: 'Your employer was not saved. Try again, or skip this.',
	unconfirmed: 'We couldn’t confirm your employer was saved. Try again, or skip this.',
	blank: 'Enter your employer’s name.'
};

/**
 * the thank-you's employer ask in the words a donor reads, or `null` on a thank-you without one.
 *
 * the sent line names the address the details went to and never the employer: what the donor typed
 * goes to the deployment and is drawn nowhere on a page this card is a guest on.
 */
function employerAskScreen(ask: EmployerAsk | undefined): EmployerAskScreen | null {
	if (ask === undefined) return null;
	const closed =
		ask.phase === 'sent'
			? {
					doneHeading: 'Details sent',
					doneBody: `We’ve emailed what you need to ask your employer to match your gift to ${ask.email}. They are also on your gift page.`
				}
			: ask.phase === 'skipped'
				? {
						doneHeading: 'Employer matching',
						doneBody:
							'If your employer matches gifts, what you need to ask for it is on your gift page. The link is in your receipt.'
					}
				: { doneHeading: '', doneBody: '' };
	return {
		phase: ask.phase,
		heading: 'Does your employer match gifts?',
		hint: 'Many do. Tell us where you work and we’ll email you what their form asks for.',
		label: 'Employer',
		send: 'Send me the details',
		skip: 'Skip',
		refusal: ask.phase === 'asking' && ask.refusal !== null ? EMPLOYER_REFUSAL[ask.refusal] : '',
		boxRefused: ask.phase === 'asking' && ask.refusal === 'blank',
		...closed,
		link: 'Open your gift page',
		giftUrl: ask.giftUrl
	};
}

/**
 * every state that takes the whole card, in the words a donor reads.
 *
 * total over the states that reach it, with no arm that falls through to something plausible.
 * `./connect.ts` is what makes an unprojected machine state a `pnpm check` failure; this is what
 * makes a projected one that nobody wrote a screen for the same thing.
 */
function takeoverFor(state: State, config: FormConfig, money: (minor: number) => string): Takeover {
	const org = config.orgLegalName;
	const recurring = (amountMinor: number, frequency: keyof typeof FREQUENCY_LABELS): string =>
		recurringNote(amountMinor, frequency, money);

	switch (state.step) {
		case 'confirm': {
			const { reconciliation: seen } = state;
			return {
				...BLANK,
				// not "Confirm your gift". the donor pressed to give on the step before this one, on
				// Donate or on a wallet's own button, and believes they have already confirmed once; a
				// heading that asked again would read as the form having lost their press rather than
				// as the figure having moved.
				heading: 'The total changed',
				receipt: 'charged',
				totalLabel: 'Charged today',
				receiptNote: recurring(state.quote.totalMinor, state.fv.frequency),
				// always announced, with both figures, in words the card does not draw. this screen renders
				// only where the figure moved, so its existence is the news and there is no match left for
				// an announcement to teach distrust of.
				announce: `${RECONCILIATION_LABELS.adjusted} It is now ${money(seen.totalMinor)}, not ${money(seen.shownTotalMinor)}.`,
				// a different verb from Donate, the press that reached here, so this press reads as
				// consent to the new figure and not as the first press asked for again. on a wallet
				// rail this button is hidden and the wallet's own button stands in its place
				// (placePayment), because only that button opens the wallet's sheet.
				primary: { label: `Give ${money(state.quote.totalMinor)}`, submit: true },
				marks: true
			};
		}

		case 'mandate':
			return {
				...BLANK,
				heading: 'Authorize this payment',
				receipt: 'charged',
				totalLabel: 'Charged today',
				receiptNote: recurring(state.quote.totalMinor, state.fv.frequency),
				// the provider's own wording, verbatim. it authorizes a debit, which makes it a legal
				// instrument, and paraphrasing one on the org's behalf is not something this project
				// does.
				mandate: state.quote.mandate?.text ?? '',
				primary: { label: `Authorize ${money(state.quote.totalMinor)}`, submit: true },
				marks: true
			};

		case 'redirecting':
			return {
				...BLANK,
				heading: redirectingHeading(state.method),
				body: redirectingBody(state.method)
			};

		case 'processing':
			return {
				...BLANK,
				heading: 'Your gift is on its way',
				receipt: 'pending',
				totalLabel: processingTotalLabel(state.method),
				receiptNote: processingNote(state.method),
				body: processingBody(org, state.method)
			};

		case 'indeterminate':
			// an ending with nothing to press, and the copy claims nothing. the flow is here because
			// a confirmation went unanswered, so the money may already have moved and may not — the
			// webhook settles which (`src/routes/api.stripe.webhook.ts`). nothing here knows the
			// charge landed, so nothing here says a receipt is on its way.
			return {
				...BLANK,
				// and the heading is weaker than `success`'s for the reason the body is. "Thank you"
				// over an outcome nobody read is a completion the donor is entitled to believe, and
				// the only correction they would ever get is an email that may never come.
				heading: 'Still confirming your gift',
				body: indeterminateBody(org, state.method),
				announce: 'Your gift has been sent for confirmation.'
			};

		case 'awaitingVerification':
			return {
				...BLANK,
				heading: 'Check your bank account',
				receipt: 'pending',
				totalLabel: 'To be charged',
				receiptNote: 'Nothing has been charged yet.',
				body: `Two small deposits are on their way to your account. They usually arrive in 1 to 2 business days. Enter the amounts using the link in the email from ${org} to finish your gift.`,
				// stated as a date, never as a window, and the date is the server's. a donor may
				// read this page days after it was painted, and "within 10 days" names nothing they
				// can check by then. a deadline the flow does not have is a block that does not
				// render, because a manufactured one is worse than none.
				deadline:
					state.deadline === null
						? ''
						: `Verify by ${formatDate(state.deadline, config.locale)}. After that this gift is cancelled and you would need to start over.`
			};

		case 'awaitingDeposit':
			// past the send-by on this device the address is withdrawn, and so is every way to copy it,
			// so nobody sends to an address no longer watched. the reading goes on behind both.
			if (state.closed) {
				const closedAt = formatMoment(Date.parse(state.deposit.validUntil), config.locale);
				return {
					...BLANK,
					heading: 'Checking for your gift',
					body: `The address for this gift closed on ${closedAt}. If you sent your gift before then, this page changes when it arrives.`
				};
			}
			return {
				...BLANK,
				heading: 'Send your gift',
				deposit: depositScreen(state, config, money),
				marks: true,
				secondaryNote: `Also sent to ${state.email}.`
			};

		case 'pledged':
			return pledgedScreen(state, config, money);

		// no email is sent when an address closes, so this screen is the donor's only notice of it.
		case 'depositExpired':
			return {
				...BLANK,
				heading: 'This gift needs to be started again',
				body: 'The address for this gift closed before anything arrived. Do not send to it now.',
				primary: { label: 'Start again', submit: false }
			};

		case 'verificationExpired':
			return {
				...BLANK,
				heading: 'This gift needs to be started again',
				body: 'The window for verifying your bank account has closed, so your bank needs the payment details again. Nothing was charged.',
				primary: { label: 'Start again', submit: false }
			};

		// a gift sent from the donor's own wallet is valued on arrival, so no figure the card holds is
		// what arrived, and the crypto arm draws no receipt figures.
		case 'success': {
			const employer = employerAskScreen(state.employer);
			// while the ask is open, Skip is the way out of it and the start-over waits until it closes.
			const asking = employer?.phase === 'asking' || employer?.phase === 'sending';
			// with an ask, the thank-you is said once: the ask's refusals are said as they land
			// (`employerAsk` in `createCard` below), and the row the caret lands on as it closes says
			// how it closed.
			const said = (thanks: string) =>
				employer === null ? { announce: thanks } : { announce: '', arrival: thanks };
			if (state.method === 'crypto') {
				return {
					...BLANK,
					employer,
					heading: 'Thank you',
					body:
						config.receipts === true
							? `Your gift arrived. A receipt is on its way to your email. ${org} has your gift.`
							: `Your gift arrived. ${org} has your gift.`,
					...said('Your gift arrived.'),
					secondary: asking ? null : { label: 'Back to start' }
				};
			}
			return {
				...BLANK,
				heading: 'Thank you',
				receipt: 'charged',
				totalLabel: 'Charged today',
				receiptNote: '',
				body:
					config.receipts === true
						? `A receipt is on its way to your email. ${org} has your gift.`
						: `${org} has your gift.`,
				...said('Your gift went through.'),
				// the quiet control rather than the primary the two recovery screens use. this donor
				// is owed no act — a gift was made — and a loud control over a thank-you asks for
				// one. it is the only ending that offers this: every other one either has money in
				// flight, where a start-over invites a second payment, or has a recovery control of
				// its own.
				//
				// the label names its destination rather than saying "go back", because it is drawn
				// directly under a receipt whose total row reads `Charged today`, and a bare "back"
				// beside a figure that has just been charged reads as undoing the charge.
				secondary: asking ? null : { label: 'Back to start' },
				employer
			};
		}

		// `state.fix` is not among what this screen says. it names a publishable key, an env var or a
		// screen in /admin, and it is addressed to whoever administers the deployment rather than to
		// the donor in front of the card — who can act on none of it. it stays on the wire, because
		// `/api/v1` is a permanent contract (CLAUDE.md) and the reader it is written for is as
		// likely to be an agent wiring the embed; `createUnavailable` below is where such a reader
		// is being addressed and is the one surface that renders it.
		case 'failed':
			return {
				...BLANK,
				heading: 'This gift was not completed',
				// the region, and nothing else. this screen is reached from the correction and the
				// mandate as well as from the numbered steps, and on those two `visibleStep` stays on
				// `takeover` — no caret moves, and the heading's words are replaced under a node that
				// already holds focus, which is a decline announced to nobody. so the sentence on the
				// card is visible text carrying no role of its own: two channels is the same refusal
				// read out twice, to the donor least able to skip past it.
				//
				// the same words outlive this screen where the rail is what refused: `carryDecline`
				// below takes those onto the review step a `RETRY` lands on, because the flow's own
				// copy is cleared on the way in. every other way here is not about the donor's card
				// and stops on this screen.
				failure: state.message,
				announce: state.message,
				primary: { label: 'Try again', submit: false }
			};

		// two waits reach a takeover, and `phase` tells them apart: `resuming` is entered from `boot`
		// alone (./checkout.machine.ts), so every other phase follows a press made on this page load.
		//
		// a resume is a donor back from wherever they authorized, and the flow has not yet found out
		// what happened. the other is the wait after the correction screen's Give or the mandate's
		// Authorize, whose donor has just pressed and is about to have the heading read to them —
		// "finishing" and "what happened" would tell them the page lost track of their press. neither
		// pair names a rail, which is what makes the resume's right on a page load that has none.
		case 'working':
			return state.phase === 'resuming'
				? {
						...BLANK,
						heading: 'Finishing your gift',
						body: 'We are checking what happened with your payment. This takes a moment.'
					}
				: {
						...BLANK,
						heading: 'Confirming your gift…',
						body: 'Please do not close this page.'
					};

		// the three the card renders as a numbered step rather than as a takeover.
		case 'amount':
		case 'details':
		case 'give':
			return BLANK;
	}
}

/**
 * the decisions the amount step is still missing, once a press has asked for them.
 *
 * every one of them, not the first. a donor who has decided neither frequency nor amount is
 * missing both, and naming them one press at a time makes the same button look refused twice.
 * the order is `./value.ts`'s, which is the order the controls appear in, so the first entry is
 * also where the refused press puts the caret.
 */
function missingDecisions(api: DomApi): readonly AmountDecision[] {
	return api.state.step === 'amount' ? api.state.missing : [];
}

/**
 * one details-step field, with everything needed to say what is wrong with it.
 *
 * `key` is what the projection names it by, and marking is driven from that rather than from the
 * control: the flow's rule and the platform's are not the same rule, and a field marked by the
 * engine on a press the flow refused for something else takes the caret off whatever actually
 * blocked it. the engine's `validity` decides only which sentence is shown, which is the one
 * question it answers better than the projection does.
 */
type DetailsField = {
	readonly key: PayerField;
	field: HTMLInputElement | HTMLSelectElement;
	readonly message: HTMLElement;
	readonly problemId: string;
	readonly wording: (validity: ValidityState) => string;
};

// a refusal is spoken as the sentence the card shows, with no field name in front. every sentence
// is an imperative that names its own field ("Enter your email address"), so a run of them says
// which box is which without a prefix, and a prefix would say the field twice (WCAG 3.3.1). a
// sentence that did not name its field would need the label said before it.

/**
 * the words on the fee control, which are also its whole accessible name.
 *
 * the box sits inside a `<label>` holding these words, so the name is the label a donor reads
 * rather than a second string kept in step with it — which is what makes WCAG 2.5.3 structural here
 * instead of maintained (https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html). the
 * control carries no `aria-label`: one would replace the name with something a speech-input donor
 * cannot see.
 *
 * it names the decision rather than the row. the row is called `Processing fee` on every screen
 * past the review step, where the decision has been made and the line is an entry in the account.
 */
const FEE_TOGGLE_LABEL = COVER_THE_FEE;

/**
 * the notify press, in the two directions it goes.
 *
 * the same words either way and the plus or minus before them is the whole of the difference,
 * because what the press does is add the pair or take it away and the pair is what the words name.
 */
const NOTIFY = 'Notify recipient';

/** the payment box's name. */
const PAYMENT_NAME = 'Payment details';

/**
 * the review step's offer of a one-time gift, where no processor still up takes the repeating one
 * the donor chose (`oneTimeInstead` in ./connect.ts). nothing was charged and nothing went wrong
 * with anything the donor did, so it is a task rather than a failure, and it names the cadence they
 * chose so the offer reads as the change it is.
 */
function oneTimeOfferWords(frequency: 'monthly' | 'yearly'): string {
	return `This gift cannot be made ${frequency} right now. You can make it a one-time gift instead.`;
}

/**
 * what the region says once the offer is taken. the press moves the caret to the box, to Donate, or
 * to the amount where the first step refuses it.
 */
const MADE_ONE_TIME = 'This is now a one-time gift.';

/** whether the review step is offering a one-time gift in place of the repeating one chosen. */
function oneTimeOffered(state: State): state is State & { readonly step: 'give' } {
	return state.step === 'give' && state.oneTimeInstead;
}

/**
 * the words of a coin gift's review step, present on that step and carried through `working` while
 * the step stays on screen (`coinReview` in ./connect.ts).
 * the step is then the receipt, its fee switch and one press: the coin's rail is already chosen, so
 * no payment method is listed and no provider's fields are asked for.
 */
function coinReviewOf(state: State): CoinReview | undefined {
	return state.step === 'give' || state.step === 'working' ? state.coinReview : undefined;
}

/**
 * the rail the first step picked, on a card whose rail is that pick (`pickedMethod` in
 * ./connect.ts). absent where the payment box is the picker.
 */
function pickedRail(state: State): PaymentMethod | undefined {
	return state.step === 'give' || state.step === 'working' ? state.pickedMethod : undefined;
}

/**
 * the rails whose press is the processor's own control in the payment box, so Donate is not drawn
 * beside it: a wallet's button (./embed/wallet-button.ts) and a fund's (./embed/chariot.ts). on a rail
 * that does not take the gift Donate is drawn, since its press is what says so.
 */
const PRESSED_IN_BOX: readonly PaymentMethod[] = ['apple_pay', 'google_pay', 'daf'];

function pressedInBox(state: State): boolean {
	const rail = pickedRail(state);
	return (
		rail !== undefined &&
		PRESSED_IN_BOX.includes(rail) &&
		(state.step !== 'give' || state.railTakesGift)
	);
}

/**
 * the rails that draw nothing in the payment box: PayPal's and Venmo's, whose window Donate opens
 * (./embed/paypal.ts), and a stock gift's, whose Continue saves its pledge.
 */
const NOTHING_IN_BOX: readonly PaymentMethod[] = ['paypal', 'venmo', 'stock'];

/** the repeating cadence an offer is made over, which is never one-time while one stands. */
function oneTimeFrequency(state: State & { readonly step: 'give' }): 'monthly' | 'yearly' {
	return state.fv.frequency === 'yearly' ? 'yearly' : 'monthly';
}

/**
 * the pledge screens' two quiet controls, which the design draws as the registry's buttons at the
 * action's own size rather than as words: the emailed instructions, and the thank-you's way out, a
 * rank quieter since it takes the details off the screen.
 */
const SECONDARY_BUTTON = 'ds-btn ds-btn-secondary ds-btn-lg';
const GHOST_BUTTON = 'ds-btn ds-btn-ghost ds-btn-lg';

/**
 * what the review step is headed for a gift the donor's broker or custodian sends, so the heading
 * says how they give. every other rail's is `REVIEW`, and the step's mark is named that on every
 * rail.
 */
const REVIEW_HEADINGS: Readonly<Partial<Record<PaymentMethod, string>>> = {
	ira_qcd: 'Review your IRA gift',
	stock: 'Review your stock gift'
};

/**
 * what the custodian box says under itself once a press is refused for it, or the endpoint refuses
 * the custodian a save named. one sentence for both, in the details step's imperative.
 */
const CUSTODIAN_PROBLEM = 'Enter your IRA custodian’s name';

/**
 * a sentence a moment said, rather than one the screen says while it stands.
 *
 * `restating` names what it states that a later patch on the same screen can make false — the total
 * it read out, the fields or the custodian it asked for, or the employer ask's refusal — and it is
 * said no longer than that stands.
 */
type News = {
	readonly words: string;
	readonly restating?: 'total' | 'fields' | 'custodian' | 'ask';
	/** what `restating` names as it was said, where the words carry more than it. */
	readonly restated?: string;
};

/** what the region says before the total when the contribution's pick is taken back. */
const CONTRIBUTION_REMOVED = 'Contribution removed. ';

/**
 * the platform's line under the contribution group, word for word with the sponsor's short name for
 * its own: one before a pick and one after, the pencil's included. the name and "501(c)(3)" are set
 * bold and are words, not a link. before a pick the line says the sponsor charges no platform
 * fees, then asks.
 */
function contributionLine(doc: Document, sponsor: string, picked: boolean): (Node | string)[] {
	const name = make(doc, 'span', { class: 'contribution-sponsor' }, [`${sponsor} 501(c)(3)`]);
	if (picked) {
		return [
			'Your contribution to ',
			name,
			' is separate from payment processing fees and goes directly to keeping this platform free for nonprofits. Thank you.'
		];
	}
	const ask =
		'A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.';
	return [name, ` is a nonprofit and charges no platform fees. ${ask}`];
}

/** the sentence a refused contribution box shows under the row, and the region says. */
function contributionRefusalWords(
	refusal: ContributionRefusal,
	mostMinor: number,
	money: (minor: number) => string
) {
	return refusal === 'missing'
		? `Enter at least ${money(1)}.`
		: `Contributions can be up to ${money(mostMinor)}.`;
}

/** the whole card, and everything that patches it. */
export type CardView = {
	readonly root: HTMLElement;
	/**
	 * the box a payment provider's own fields appear in, handed out rather than looked up.
	 *
	 * by `::part()` name would be the obvious way and is the wrong one: the part vocabulary is a
	 * permanent contract for a host page to style with (./parts.ts), and mounting is not what it
	 * was drawn for. a lookup would also make this file's internals load-bearing from outside it.
	 *
	 * it is not the node the provider mounts into. that node is in the light DOM and is projected
	 * in here through a slot `#openPaymentBox` in ./element.ts puts in this box — a provider's
	 * script cannot complete a mount inside a shadow root at all. this box is left empty by this
	 * file, and it is `#openPaymentBox` that keeps it off the screen until something is painted in
	 * it: the box is opened `hidden` and un-hidden by the first node a provider puts in the mount.
	 * no selector on this box can tell — the slot is a child of it from here on, so the box is
	 * never empty and what arrives arrives a flattening away.
	 */
	readonly payment: HTMLElement;
	/**
	 * the box the anti-abuse challenge draws in, handed out for the reason `payment` above is.
	 *
	 * unlike that one this is the node the widget is rendered into, not a box something else is
	 * projected into: the challenge provider's script completes a mount inside a shadow root and
	 * paints there, so nothing has to leave the encapsulation for it. `#start` in ./element.ts is
	 * where that comparison is written down.
	 */
	readonly challenge: HTMLElement;
	/**
	 * the review step's box for the same widget, beside the press, which the widget is drawn afresh
	 * into only where a press is held on it and it is asking the donor to solve something
	 * (`FormChallenge.redraw` in ./element.ts). empty otherwise, and costing no space for the reason
	 * `challenge` above costs none.
	 */
	readonly heldChallenge: HTMLElement;
	/**
	 * the pledge screen's box for the same widget, beside the press, which the widget is drawn afresh
	 * into only where a lost pledge's save made again waits on it and it is asking the donor to solve
	 * something (`awaitingToken` in ./checkout.machine.ts). empty otherwise, as `heldChallenge` is.
	 */
	readonly toldChallenge: HTMLElement;
	/**
	 * the IRA (QCD) option's box and benefits panel (./ira-panel.ts), handed out for the reason
	 * `payment` above is: the card draws it and keeps it patched, and the option stands it in its row
	 * in the payment box (./embed/pledge.ts) — a light-DOM node like the rows around it.
	 */
	readonly ira: HTMLElement;
	/**
	 * puts the caret on the heading of the screen the card is showing.
	 *
	 * for a card that replaced one a donor pressed a control on: that press took the node holding
	 * focus off the page, and focus falls to the host page's body with nothing announced. the patch
	 * below moves focus on a screen change and never on the first paint, so a card built to replace
	 * one has to be asked — `#start` in ./element.ts is where the asking is decided.
	 */
	focus(): void;
	/**
	 * a press on the review step made outside the card, a wallet's or a fund's own button standing in
	 * for Donate, which the flow refused: answered as Donate's own refusal is, the reason said and the
	 * caret sent to the box it names.
	 */
	pressRefused(): void;
	update(api: DomApi): void;
	/**
	 * everything this card holds outside its own subtree and can let go of, let go of.
	 *
	 * three kinds of thing today, and each is held by the host page's own `window` or `document`
	 * rather than by anything in this tree, so removing the card does not remove any of them. the
	 * `resize` listener the frequency chip is put back on closes over the track, which would keep a
	 * card that has left the page alive and being measured on every rotation; the address screen's
	 * countdown (`stop` in ./deposit.ts) closes over the block it is redrawing; and the two closed
	 * choices' machines (./select.ts) and the unit panel's (./unit-panel.ts) hold the outside-press
	 * and positioning listeners an open list sets on the document; what zag writes to the host's window
	 * and body that no stop reaches is in ./zag.ts's header. `#stop` in ./element.ts is the
	 * seam that calls this, alongside the flow, the payment surface and the challenge widget.
	 *
	 * it is safe in any order and any number of times, like every other stop that seam reaches.
	 */
	stop(): void;
	/**
	 * the card back on a page after a move, which took any open list off the screen without telling
	 * the machine that holds it open (`lostWhileOpen` in ./zag.ts). safe on a card nothing moved.
	 */
	reattached(): void;
};

/** what the page around the card decides about it, asked on every patch (`#start` in ./element.ts). */
export type CardPage = {
	/** whether the page's own chooser holds the gift's program (`program`), so the card draws none. */
	readonly holdsProgram: () => boolean;
	/** whether a program page's quote was refused because its program stopped taking gifts. */
	readonly programStopped: () => boolean;
};

/**
 * the card, and the one thing on it that reaches past the card.
 *
 * `restart` is a fresh boot of the element. a second gift is that rather than a state on the flow,
 * because what the last gift left behind is not the flow's to clear: the payment provider's own
 * fields still hold the card the donor entered and an anti-abuse challenge token is spent once, and
 * `#start` in ./element.ts is the only thing that builds either. so this card asks to be replaced
 * whole, and the one-way flags below are gone with it.
 */
export function createCard(
	doc: Document,
	config: FormConfig,
	restart: () => void,
	/**
	 * where this card says out loud what a reader who is not watching the screen would miss.
	 *
	 * handed in rather than built here, and that is the whole of why it is a parameter: the region
	 * has to be on the page before the words are, and a node this file builds arrives with the card
	 * that carries its first sentence. `createAnnouncer` below is where the node comes from and
	 * `#announce` in ./element.ts is the saying — the wait a first sentence takes and the clear a
	 * repeated one takes both outlive this card, so neither is expressible from here.
	 *
	 * `again` is a sentence that has already been said, said again. it is asked for by the press
	 * that was refused rather than by the words being the same, because most patches write the words
	 * they wrote last and only a press is news.
	 */
	say: (words: string, again?: boolean) => void,
	/** the unit panel's ticker search (`UnitPanelHandlers` in ./unit-panel.ts). */
	searchTickers: UnitPanelHandlers['searchTickers'],
	page: CardPage
): CardView {
	const { locale } = config;
	/** the currency every figure on the card is drawn in (`gift.currency`). */
	let currency = openingCurrency(config);
	const money = (minor: number) => formatMinor(minor, locale, currency);
	/** the same figure for a row of the receipt, whose total names the currency (./money.ts). */
	const row = (minor: number) => formatBare(minor, locale, currency);
	/** the same figure as a sentence offers it rather than as a row states it. */
	const offer = (minor: number) => formatOffer(minor, locale, currency);
	/** and the same again with no currency on it, for the box that draws its own at either end. */
	const figure = (minor: number) => formatFigure(minor, locale, currency);

	/** the current projection, read by every listener below rather than captured by one. */
	let current: DomApi | null = null;
	/**
	 * whether a press has already asked the amount step for a decision it did not have.
	 *
	 * it lasts as long as the donor stays on the step and no longer, which is the rule `attempted`
	 * and `pressed` below keep; `update` is where it is put back.
	 */
	let asked = false;
	/** a press on the amount step is held for the coin's price (`continueHeld` in ./checkout.machine.ts). */
	let heldForPrice = false;
	/**
	 * whether a press has already asked the details step for a field it did not have.
	 *
	 * the step says nothing until a donor presses Continue, and this is what holds that: it gates
	 * the sentences, the part tokens and the aria state below, so an untouched card marks nothing.
	 * blur alone is not the moment — a donor tabbing past an empty field on the way to the next one
	 * is not a donor who has finished with it. a box the donor typed into and then left is the one
	 * exception, `left` below. it lasts as long as the donor stays on the step and no longer;
	 * `updateDetails` is where it is put back.
	 */
	let attempted = false;
	/**
	 * the details boxes a donor typed into, and of those the ones the caret has since left.
	 *
	 * a box typed into and left is one the donor has finished with, so it says what is wrong with it
	 * as the caret leaves rather than waiting for the press — the one box, and never the boxes beside
	 * it nobody has reached. both are put back with `attempted`.
	 */
	const typedInto = new Set<PayerField>();
	const left = new Set<PayerField>();
	/**
	 * the same, for the one thing the review step can refuse a press for.
	 *
	 * separate from the flag above because the two steps are refused on different presses: a donor
	 * who was marked on the details step and walked forward must not find the payment box marked
	 * before they have pressed anything on the step it is on.
	 */
	let pressed = false;
	/**
	 * whether the sentence this patch writes is one a press has just asked for again.
	 *
	 * a refusal said again on a second press is why: the words do not change, so nothing about them
	 * says a donor pressed again. set by the Continue and Donate handlers below and spent by the
	 * patch they asked for — see `say` above.
	 */
	let repeated = false;
	/**
	 * whether the refusal of the details step, or of the custodian box, has to be said on the region.
	 *
	 * it does only where the refused press moved no caret. the fields carry their own sentences and
	 * a field announces itself on arrival, so a press that moves the caret has said the refusal
	 * already and the region saying it in the same breath is one refusal read out twice. set by the
	 * press that found the caret already where it was sending it, spent by the patch it asked for —
	 * see the details Continue and `answerPress` below, and `updateDetails`.
	 */
	let unmoved = false;
	/**
	 * whether the refusal the thank-you's employer ask draws is news on this patch: a write's refusal
	 * as it lands, or a blank press that moved no caret — the `unmoved` rule above, for the one box
	 * on that screen. set by `employerAsk` below and spent by the patch it asks for.
	 */
	let askSays = false;
	/**
	 * the reason the rail gave for the gift that was already tried, in words the donor was shown.
	 *
	 * empty is a card carrying no refused attempt. `carryDecline` below is what fills it, what
	 * drops it, and the whole of why it is here.
	 */
	let declined = '';
	/**
	 * the rail reading the sentence above was carried in on, so a change to it can be seen.
	 *
	 * `null` until the review step is patched once, because the reading is only knowable from the
	 * step the retry lands on and the failure is carried from the screen before it.
	 */
	let declinedOn: boolean | null = null;
	/**
	 * the rail that gave `declined`, absent where the page came back from a redirect with no rail
	 * committed.
	 */
	let declinedBy: PaymentMethod | undefined;
	/**
	 * the rail the review step last stood on since the donor left the steps that pick one, which is what
	 * tells a gift moved off a rail the processor ruled out (`RULE_OUT` in ./checkout.machine.ts).
	 */
	let stoodOn: PaymentMethod | undefined;
	/**
	 * whether the donor has just changed the fee decision, and it moved the total.
	 *
	 * what the live region says on that press, and it is the total rather than the decision: the box
	 * reports its own new setting, and the figure that moved under it is the half nobody is told. it
	 * is never set where the figure did not move, so the words it asks for are always new and it
	 * needs no `repeated` beside it. spent by the patch the press asks for.
	 */
	let flipped = false;
	/**
	 * whether the donor has just taken the offer of a one-time gift. set by that press and spent by
	 * the patch it asks for, which says so on the region — see `oneTimeButton` below.
	 */
	let madeOneTime = false;
	/**
	 * what the region says before the total once the contribution row moved it: a rate picked, a pick
	 * taken back, a box left holding a new amount (nothing before the total), or refused. `null` where
	 * it did not move. set by the row's tiles and box and by a refused Donate, spent by the patch they
	 * ask for.
	 */
	let contributionSays: string | null = null;
	/** whether the contribution box was typed in since it was last left. */
	let contributionTyped = false;
	/**
	 * the sentence the region is holding for the heading it was said under, or nothing.
	 *
	 * the sentences a moment says are kept this way — the retitled heading, a Copy's outcome, and on
	 * the numbered steps each `News` in `update` below: each stays until the heading it was said
	 * under changes, another sentence replaces it, what it `restating` names moves or a press asks
	 * for a repeat (`repeated`), and a new snapshot alone never clears it. a sentence the card says
	 * while something stands — a refusal still unanswered, the wait — is said again by every patch
	 * and needs no keeping. the address screen's reading loop is a new snapshot every few seconds
	 * with nothing to say, and the provider's fields and the challenge widget report whenever they
	 * finish; one landing in the same instant would otherwise empty the sentence as it is written.
	 * `say` in `update` below is where it is spent.
	 */
	let held: (News & { on: string }) | null = null;
	/** whether the last patch drew the offer of a one-time gift, which is what tells it arriving. */
	let offerDrawn = false;
	/** the screen on the card, which is what a busy flow stays on and what motion reports against. */
	let shown: Screen = 'amount';
	/** the projected step the last patch drew, which is what tells a refusal landing from a press. */
	let stepBefore: State['step'] | null = null;
	/**
	 * the takeover's heading and primary label as the last patch drew them, which is what tells one
	 * takeover replacing another, and whether it drew a pledge saved again, which is what tells that
	 * news arriving.
	 */
	let drawnHeading = '';
	let drawnPrimary: string | null = null;
	let drawnSavedAgain = false;
	/** whether the flow has changed screen at all, which is what the entry motion waits for. */
	let moved = false;
	/**
	 * whether the card has been patched even once.
	 *
	 * what separates a screen change from the first paint, and the only reason focus is not moved on
	 * that first one: a donor returning from a payment window boots straight onto a takeover, and an
	 * element that took focus as it rendered would move the caret on a page it does not own.
	 */
	let painted = false;
	/**
	 * whether the receipt has ever been given figures.
	 *
	 * a resume reaches success without a decided gift ever having passed through this card, and an
	 * empty ledger block under "Thank you" states nothing. the receipt is shown on those screens
	 * only where there is something in it.
	 */
	let receiptWritten = false;

	const now = (): DomApi => {
		if (current === null) throw new Error('unreachable: the card is patched before it is shown');
		return current;
	};

	// ── the step heads ─────────────────────────────────────────────────────────────────────────
	//
	// one per numbered step, each the step's heading and the three marks beside it. the takeovers'
	// own head is built with them below. the heading is where focus lands when the flow changes
	// screen, which is why it takes `tabindex="-1"`: hiding a step hides the control that held
	// focus, and focus falls to the document body with nothing said. three steps means that would
	// happen twice per gift.
	//
	// the count is described rather than read after: a caret arriving on the heading announces the
	// heading, and a donor arriving there would be told which screen they are on and not how far
	// through. `aria-describedby` is global and needs no role to carry it, and it is the only way
	// the count is reached — the node itself is `hidden`, which is what keeps one head from saying
	// the ordinal twice.
	//
	// the ordinal is said once more, on each of the two marks a donor may press, and that is not a
	// second copy of this one: those are reached by tab from anywhere on the step and have to name
	// where they go. the mark for the step the donor is already on carries no ordinal at all.
	//
	// nothing here carries a `::part()` name. the marks are a donor's only sense of how many screens
	// are left and the only way back through the form, so a host rule that hid them would make the
	// form feel unbounded and leave a donor on the screen that spends the money with no way to
	// change what it spends. there is nothing here a host needs to restyle instead.

	/**
	 * every mark that is a control, kept so the patch can tell it whether the flow would take it.
	 *
	 * across every head rather than per head: `stepButtons` (./connect.ts) is one projection
	 * of one flow, and the head a donor is looking at is the only one whose marks are on screen.
	 */
	const stepMarks: { readonly at: number; readonly node: HTMLElement }[] = [];

	/**
	 * the three marks a head carries: where the donor is, and the way to every other step.
	 *
	 * one head per step rather than one set of marks moved between them: the heads live in different
	 * subtrees and only one is ever on screen, so a shared set would have to be re-parented on every
	 * patch. it is also what lets the current mark be a `<span>` at build time — head `index` is
	 * only ever drawn while the flow is on step `index`, so which of its marks is the current one
	 * never changes, and a tag name is the one thing a patch cannot move. the takeover's screens
	 * share a head of their own, built at the last step's index because that step's press reached
	 * each one that draws it.
	 *
	 * `type="button"` on every one of them, and it is not optional inside a `<form>`: a `<button>`
	 * defaults to submitting, and on the review step the form's default button is Donate. a mark
	 * left at the default would spend the money from Enter or Space.
	 *
	 * the two a donor may press are named for the screen they go to and where that screen falls,
	 * because they are reached by tab from anywhere on the step and a bare number tells a donor
	 * arriving on one out of context nothing. the one they are standing on is named for the screen
	 * and stops there: it is not somewhere to go, `aria-current` already says it is where they are,
	 * and on a numbered step the ordinal is on the head twice over already — as the count, and as
	 * what the count describes the heading with. a takeover's head has no count, because its
	 * heading is not a step's name.
	 *
	 * that one is a `role="img"` rather than a bare `<span>`, so a screen reader walking the card by
	 * control finds three marks on a head that draws three. an `img` takes its name from the author
	 * and makes its children presentational, which is why the name is an attribute here and words
	 * inside it on the other two.
	 *
	 * the drawn shape carries the step's number and no words, and the name of each mark a donor may
	 * press holds that number as a word, so a donor speaking what they see still reaches it
	 * (https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html). the one they stand on is no
	 * control, and on a numbered step its number is the head's count.
	 *
	 * the press is read off the flow at press time rather than bound once: one landing after the flow
	 * has moved on is an event the machine does not handle. a mark drawn unavailable is left able to
	 * send it too — the guard on the transition is what refuses, which is the header's own rule in
	 * ./checkout.machine.ts, and a control that stopped its own press would be a second gate able to
	 * disagree with the first.
	 */
	const stepDots = (index: number): HTMLElement =>
		make(
			doc,
			'div',
			{ class: 'step-dots' },
			STEP_HEADINGS.map((heading, at) => {
				// the number is drawn for the eye. a pressable mark's name says it, and on a numbered
				// step the head's count says the current one's.
				const mark = make(doc, 'span', { class: 'step-mark', 'aria-hidden': 'true' }, [
					String(at + 1)
				]);
				if (at + 1 === index) {
					return make(
						doc,
						'span',
						{
							class: 'step-dot current',
							role: 'img',
							'aria-current': 'step',
							'aria-label': heading
						},
						[mark]
					);
				}
				const label = make(doc, 'span', { class: 'vh' }, [
					`${heading}, step ${at + 1} of ${STEP_COUNT}`
				]);
				const node = make(doc, 'button', { class: 'step-dot', type: 'button' }, [mark, label]);
				node.addEventListener('click', () => now().stepButtons[at]?.onClick());
				stepMarks.push({ at, node });
				return node;
			})
		);

	let steps = 0;
	const stepHead = (): { readonly head: HTMLElement; readonly heading: HTMLElement } => {
		const index = (steps += 1);
		const countId = `step-${index}-count`;
		// `hidden` rather than visually hidden, and it is what keeps the ordinal from being said
		// twice on one head: left in reading order it is loose text a browse-mode caret reads, and
		// it is also what the heading beside it is described by. hidden, only the description
		// resolves it — a reference includes a hidden node, which is the whole reason this works
		// (https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-describedby).
		//
		// `step-count` is the name ./element.dom.spec.ts collects the three of them by, and no
		// stylesheet selects it.
		const count = make(doc, 'span', { class: 'step-count', id: countId, hidden: true }, [
			`Step ${index} of ${STEP_COUNT}`
		]);
		const node = make(
			doc,
			'h2',
			{ part: part('heading'), tabindex: -1, 'aria-describedby': countId },
			[STEP_HEADINGS[index - 1] ?? '']
		);
		// the heading at the start of the head's one line and the marks at its end. the count rides
		// it ahead of both, out of flow and taking no width, so it is read where it always was and
		// changes nothing about where the two drawn things stand.
		return {
			head: make(doc, 'header', { class: 'step-head' }, [count, node, stepDots(index)]),
			heading: node
		};
	};

	// ── frequency ──────────────────────────────────────────────────────────────────────────────
	//
	// a form offering one cadence draws no control here, and the whole group is left out of
	// the step rather than rendered with a single option in it: one option is not a choice, and a
	// track holding it asks a donor to decide something already decided. what a control would have
	// sent is seeded on the draft instead (`settledDraft` in ./checkout.machine.ts), so the gift
	// still carries a cadence and nothing downstream can tell one was never drawn.
	//
	// the nodes below are still built. they are unreferenced on such a form and the patch
	// walks an empty option list, which costs a few detached nodes and keeps the shape of this file
	// one shape rather than two — `chooses` is read at the two places it changes an outcome: what
	// the step is built from, and where a refused press puts the caret.

	/** whether this form leaves the cadence to the donor at all. */
	const chooses = config.frequencies.length > 1;

	const frequencyOptions: { label: HTMLElement; input: HTMLInputElement }[] = [];
	const frequencyTrack = make(doc, 'div', { class: 'segment' });
	// a native `<fieldset>` of radios and no refusal under it. the cadence opens already chosen
	// (`settledDraft` in ./checkout.machine.ts) and no control here can un-choose it, so there is no
	// press this group can be refused for and nothing for a message to say.
	const frequencyGroup = make(doc, 'fieldset', { class: 'group' }, [
		make(doc, 'legend', { part: part('label') }, ['How often']),
		frequencyTrack
	]);

	// ── amounts ────────────────────────────────────────────────────────────────────────────────

	const amountOptions: { label: HTMLElement; input: HTMLInputElement }[] = [];
	const amountTiles = make(doc, 'div', { class: 'tiles' });

	// the way past the presets, drawn as one of them: a radio in the presets' own group, so the
	// arrow keys reach it, carrying no figure. what it chooses is the entry under it, which is shown
	// only while it is chosen and takes the caret on a pointer press (`reachedByPointer` below).
	// built only where there are presets to be other than (`build` below) — on a form suggesting
	// one amount or none, the entry is the whole amount block and stands alone.
	//
	// chosen is the view's to say and not the flow's. the flow carries one `amountMinor` and marks
	// the preset that equals it, and a donor typing 25 into the entry would otherwise see the $25
	// tile light and the box they are typing in close under them. so this holds from the press or
	// the typing until a preset is pressed, and while it holds no preset reads as chosen whatever
	// the figure — the amount is still the flow's one number either way.
	let otherChosen = false;
	let otherTile: { label: HTMLElement; input: HTMLInputElement } | null = null;

	// whether the next choosing of the other tile is a pointer press on it, which is the one way of
	// choosing it that takes the caret into the entry. arrow keys check a radio as they move, so a
	// keyboard donor passing through the group chooses the tile without reaching for the box, and a
	// caret pulled out of the group there is a change of context on input (WCAG 3.2.2). set by a
	// `pointerdown` on the tile and spent by its `change`; any key on the tray takes it back, so a
	// press that chose nothing (the tile already chosen, a drag off it) cannot carry over onto a
	// later arrow. a keyboard donor reaches the entry with Tab, the next stop after the group. not
	// the click's `detail`: it is 0 for a keyboard's click and for some assistive technology's alike.
	let reachedByPointer = false;
	amountTiles.addEventListener('keydown', () => {
		reachedByPointer = false;
	});

	// whether the donor has asked to tell someone about the gift, which is the view's and not the
	// flow's: the tick and the note both go to the flow because each changes what the flow requires,
	// and this press changes nothing it checks — two blank notify boxes are a gift nobody is told
	// about whether the boxes are on screen or not (`settle` in ./value.ts).
	//
	// it is derived rather than only held: the row is open when this is set or when either notify
	// field arrives from the projection holding something, which is what a resumed gift with a
	// recipient on it needs. the press is the way in and the way back out: pressed while the row is
	// open it unsets this and blanks both boxes, which is what tells nobody (`shutNotify` below).
	// untaking the dedication does that same shutting, because nothing inside a block a donor took
	// back is still asked for.
	let notifyAsked = false;
	const NEAR_TRIBUTE_MESSAGE = Math.ceil(MAX_TRIBUTE_MESSAGE * 0.9);
	type MessageBand = 'ok' | 'near' | 'over';
	const messageBandOf = (used: number): MessageBand =>
		used > MAX_TRIBUTE_MESSAGE ? 'over' : used >= NEAR_TRIBUTE_MESSAGE ? 'near' : 'ok';
	let notifyMessageBand: MessageBand = 'ok';
	let notifyMessageLength = 0;
	let notifyMessageTimer: number | undefined;
	const clearNotifyMessageTimer = (): void => {
		if (notifyMessageTimer === undefined) return;
		doc.defaultView?.clearTimeout(notifyMessageTimer);
		notifyMessageTimer = undefined;
	};

	const entryInput = make(doc, 'input', {
		id: 'amount-entry',
		type: 'text',
		// a numeric keypad with a decimal separator on it, rather than `type="number"`, whose
		// spinner and scroll-wheel stepping both change a gift by accident.
		inputmode: 'decimal',
		autocomplete: 'off',
		// what the box is for, on the box itself. the label below is the accessible name and stays
		// visually hidden, so this is the whole of what a donor reads before they type into it.
		//
		// `Amount`, because that is what it holds. a press on a preset writes that preset's figure
		// here (`build` below), so the box is not an alternative to the tiles above it — it is the
		// amount, and they are shortcuts into it.
		//
		// it is described by nothing at build. the sentence is pointed at only while there is a
		// refusal to state (`update` below) — a description written here would be read off
		// `#amount-problem` whether that node is `hidden` or not, so a box wired to it at build time
		// tells every donor their amount is wrong before they have typed one.
		placeholder: 'Amount'
	});
	const entryLabel = make(doc, 'label', { part: part('label'), class: 'vh', for: 'amount-entry' }, [
		'Amount'
	]);
	// two marks, one at each end of the box: the symbol in front of the figure and the code behind
	// it. neither is in the flow and neither takes the pointer (./styles/parts.css), so the whole
	// tile belongs to the input between them.
	//
	// both rather than one, because each says something the other cannot. the symbol is what a donor
	// reads a figure with and it names several currencies at once; the code names exactly one and is
	// not what anybody types money in front of. the split is also what empties the start of the box
	// of everything but a mark — a word there and the placeholder were two labels competing for one
	// corner.
	//
	// the leading one is conditional and the trailing one is not: `en-US` writes `CHF` as `CHF`, and
	// a card drawing that at both ends states the currency twice (`currencySymbol` in ./money.ts).
	const entryLead = make(doc, 'span', { class: 'adorn-lead', 'aria-hidden': 'true' });
	const entryTrail = make(doc, 'span', { class: 'adorn-trail', 'aria-hidden': 'true' });
	const entryTile = make(doc, 'div', { part: part('amount-input'), class: 'tile entry' }, [
		entryInput,
		entryTrail
	]);
	/** the two marks written for the currency picked, the lead taken out where it is the code. */
	function markEntry(): void {
		const symbol = currencySymbol(locale, currency);
		const code = codeOf(currency).toUpperCase();
		setText(entryLead, symbol);
		setText(entryTrail, code);
		presentIn(entryTile, entryLead, symbol !== code, 'prepend');
	}
	markEntry();

	// the entry for a gift in kind (`giftEntry` in ./unit.ts): one box for a coin amount or a share
	// count, the tiles off the step while it stands, drawn as the free entry on a bare tray is. its
	// trailing slot holds the gift's estimate and no unit, the unit being the pill's; the slot is
	// hidden as the currency's code is, so the box's name (`GiftEntry.name`) says what it counts and
	// `#quantity-estimate` says the estimate in words.
	const quantityInput = make(doc, 'input', {
		id: 'quantity-entry',
		type: 'text',
		inputmode: 'decimal',
		autocomplete: 'off'
	});
	// the slot is the registry field's suffix (./registry/styles/field-css.usage.md → A prefix or a
	// suffix), and a press on it puts the caret in the box, as that note asks.
	const quantityFigure = make(doc, 'span', {
		class: 'ds-field-affix ds-field-suffix',
		'aria-hidden': 'true',
		hidden: true
	});
	quantityFigure.addEventListener('mousedown', (event) => {
		event.preventDefault();
		quantityInput.focus();
	});
	const quantityMeasure = make(doc, 'span', { class: 'adorn-measure', 'aria-hidden': 'true' });
	const quantityTile = make(doc, 'div', { part: part('amount-input'), class: 'tile entry' }, [
		quantityInput,
		quantityFigure,
		quantityMeasure
	]);
	// the estimate again, under the box, for where the typed amount and the estimate cannot share
	// it; the tray's `data-figure` says which of the two is drawn (`placeFigure` below).
	const figureBelow = make(doc, 'p', { class: 'unit-figure', 'aria-hidden': 'true', hidden: true });
	const quantityTray = make(doc, 'div', { class: 'tiles bare', hidden: true }, [
		quantityTile,
		figureBelow
	]);
	// the box's description while the estimate is drawn: the visible marks are hidden from a
	// screen reader, so this is how it hears the estimate.
	const quantityEstimate = make(doc, 'span', { class: 'ds-sr-only', id: 'quantity-estimate' });
	const quantityLabel = make(
		doc,
		'label',
		{ part: part('label'), class: 'vh', for: 'quantity-entry' },
		['Amount']
	);
	quantityInput.addEventListener('input', () => {
		// before the change is sent: a retyped amount ends the hold, and where it is one already priced,
		// `update` would read that price as the held press's answer.
		heldForPrice = false;
		now().quantityField.onChange(quantityInput.value);
	});
	// the marks at the end take no pointer, and with the estimate drawn they stand beside the input
	// rather than over it, so a press on them is passed on to the box.
	quantityTile.addEventListener('click', (event) => {
		if (event.target !== quantityInput) quantityInput.focus();
	});

	/**
	 * the estimate inside the box at its end, or under the box where the typed amount would not
	 * fit beside it, so the amount a donor typed is not cut short or covered.
	 *
	 * placed on every patch, on the window changing size and once the document's faces have loaded,
	 * and not by a `ResizeObserver`, for the reason the cadence chip is not (`placeThumb` below). a
	 * card the host page resizes without resizing the window can clip the typed amount until the
	 * next patch.
	 *
	 * measured rather than declared: no CSS selector reads the width of a value in a box. the box's
	 * own `scrollWidth` answers nothing here — a text box laid in a row beside its marks reports its
	 * own width in both states, and scrolls the value that does not fit under the marks rather than
	 * past them. with the estimate inside, the box is the flex item beside the marks, so the room
	 * left to the value is the box's laid inline size less its border and padding (`contentRoom`
	 * above), and the value's width on one line as the box draws it (`inputTextWidth` above) is what
	 * is laid against it.
	 */
	function placeFigure(): void {
		if (quantityFigure.hidden) {
			toggleAttribute(quantityTray, 'data-figure', null);
			return;
		}
		quantityTray.setAttribute('data-figure', 'inside');
		const amount = inputTextWidth(quantityInput, quantityMeasure);
		// a width is not known yet: a pass places nothing and the face's arrival places it.
		if (amount === null) {
			doc.fonts?.ready.then(() => placeFigure());
			return;
		}
		if (amount > contentRoom(quantityInput)) quantityTray.setAttribute('data-figure', 'below');
	}

	/**
	 * the box for a gift in kind: its estimate in the trailing slot, the unit being the pill's alone,
	 * and where the line's words name the box itself (`How many shares`) the box is labelled by them.
	 */
	function updateUnitEntry(api: DomApi): void {
		const { entry } = api.gift;
		setHidden(amountTiles, entry !== null);
		setHidden(quantityTray, entry === null);
		setText(quantityLabel, entry?.name ?? 'Amount');
		toggleAttribute(quantityInput, 'aria-labelledby', entry?.label ? 'amount-label' : null);
		setValue(quantityInput, api.quantityField.value);
		const estimate = entry?.figure ?? null;
		for (const figure of [quantityFigure, figureBelow]) {
			setText(figure, estimate ?? '');
			setHidden(figure, estimate === null);
		}
		setText(quantityEstimate, entry?.description ?? '');
		placeFigure();
	}

	// built once here rather than written twice: `update` reads this same string onto the live region,
	// under the entry's label. the bounds are offered the way a tile is, not stated the way a row is
	// (./money.ts): `$5.00` here claims a precision nobody set.
	const amountProblem = ({ minAmountMinor, maxAmountMinor }: AmountBounds) =>
		`Enter an amount between ${offer(minAmountMinor)} and ${offer(maxAmountMinor)}`;
	const CENTS_PROBLEM = 'Enter whole dollars for a donor-advised fund';
	const amountMessage = moneyMessage(doc, 'amount-problem');
	// the How much line: the words at its start and, where the donor has something to pick, the unit
	// pill at its end (`build` below). where the form offers its one currency and nothing in kind there
	// is nothing to pick, so nothing is drawn after the words. a line of its own rather than the
	// fieldset's legend, which would take the pill's words into the group's name.
	const amountLabel = make(doc, 'span', { part: part('label'), id: 'amount-label' }, ['How much']);
	const howMuchLine = make(doc, 'div', { class: 'amount-head' }, [amountLabel]);
	/**
	 * the currency's code in the group's name where no pill is drawn, and never on screen: a tile is
	 * named by its symbol alone (`$25`), which names several currencies, and the pill's own name says
	 * the code wherever the pill stands, so this is empty there.
	 */
	const unitName = make(doc, 'span', { class: 'vh', id: 'amount-unit' });
	// the unit pill: the code, the marks of a coin or a stock in the registry's 14px avatar stack
	// (avatar-css.usage.md, `ds-avatar-xs` in a `ds-avatar-group`), and a chevron. all but the code is
	// decorative inside a control named by its own `aria-label` (`giftPill` in ./unit.ts). its panel is
	// ./unit-panel.ts's, mounted beside it.
	const unitCode = make(doc, 'span', { class: 'unit-code' });
	const unitMarks = make(doc, 'span', { class: 'ds-avatar-group', 'aria-hidden': 'true' });
	const unitPillButton = make(
		doc,
		'button',
		{
			type: 'button',
			class: 'unit-pill',
			'aria-haspopup': 'dialog',
			'aria-expanded': 'false'
		},
		[unitCode, unitMarks, glyph(doc, 'chevron', 'unit-chevron')]
	);
	/** the marks the pill last drew, by image, so a patch that changes none rebuilds none. */
	let drawnMarks = '';

	/**
	 * a 14px disc holding one mark. a coin's logo is the processor's, fetched into a page this project
	 * does not own, so it is drawn as the panel draws it (`markNode` in ./unit-panel.ts): lazy and with
	 * no referrer. xs draws no letter (avatar-css.usage.md), so an image that fails takes its disc
	 * with it.
	 */
	function unitDisc(mark: UnitMark): HTMLElement {
		const image = make(doc, 'img', { class: 'ds-avatar-img', alt: '', decoding: 'async' });
		if (mark.mark === 'logo') {
			image.loading = 'lazy';
			image.referrerPolicy = 'no-referrer';
		}
		image.src = mark.src;
		const disc = make(doc, 'span', { class: 'ds-avatar ds-avatar-xs' }, [image]);
		image.addEventListener('error', () => disc.remove());
		return disc;
	}

	const unitPanel = createUnitPanel(doc, {
		searchTickers,
		onClose: ({ restoreFocus }) => {
			unitPillButton.setAttribute('aria-expanded', 'false');
			if (restoreFocus) unitPillButton.focus();
		}
	});
	/** the panel taken down by the card itself, which `onClose` above is not told of. */
	function shutUnitPanel(): void {
		if (unitPillButton.getAttribute('aria-expanded') !== 'true') return;
		unitPanel.close();
		unitPillButton.setAttribute('aria-expanded', 'false');
	}
	unitPillButton.addEventListener('click', () => {
		if (unitPillButton.getAttribute('aria-expanded') === 'true') {
			shutUnitPanel();
			return;
		}
		unitPillButton.setAttribute('aria-expanded', 'true');
		unitPanel.open({ pill: unitPillButton, field: amountGroup });
	});

	/** the list the panel last drew, so a patch that changes none of it repaints nothing there. */
	let drawnChoice = '';

	/**
	 * the panel handed the list as the projection states it. each snapshot projects a new one, and
	 * the panel rebuilds its collection for every new choice it is handed, so it is handed one only
	 * where something it draws has moved.
	 */
	function updateUnitPanel(select: UnitSelectProps): void {
		const drawn = [
			select.value,
			select.search,
			select.stocks,
			...select.options.map((option) => `${option.value}${option.refused === true ? '!' : ''}`)
		].join('\n');
		if (drawn === drawnChoice) return;
		drawnChoice = drawn;
		unitPanel.update({
			value: select.value,
			search: select.search,
			options: select.options,
			stocks: select.stocks,
			onChange: (value, stock) => (now().giftSelect as UnitSelectProps).onChange(value, stock)
		});
	}

	function updateUnitPill(pill: UnitPill): void {
		setText(unitName, pill.state === 'none' ? pill.code : '');
		setHidden(unitPillButton, pill.state === 'none');
		if (pill.state === 'none') shutUnitPanel();
		setText(unitCode, pill.code);
		toggleAttribute(unitPillButton, 'aria-label', pill.name);
		const marks = pill.marks.map((mark) => mark.src).join('\n');
		if (marks !== drawnMarks) {
			unitMarks.replaceChildren(...pill.marks.map(unitDisc));
			drawnMarks = marks;
		}
		setHidden(unitMarks, pill.marks.length === 0);
	}

	// no `radiogroup` on this one, and the difference is the free entry: this group holds a text
	// box beside its radios, which is not what that role describes. the invalid state is carried by
	// the box itself, where the role does support it, and the sentence reaches the group through
	// `aria-describedby` — which is global and works on the role a fieldset already has.
	const amountGroup = make(
		doc,
		'fieldset',
		{ class: 'group', 'aria-labelledby': 'amount-label amount-unit' },
		[
			howMuchLine,
			amountTiles,
			entryLabel,
			quantityTray,
			quantityLabel,
			quantityEstimate,
			amountMessage.node
		]
	);

	const typedIn = (before: string, next: Typed) => regroup(before, next, locale, currency);
	// an emptied box and a box holding what nothing can read are two different events, and the two
	// nulls below are why they are told apart here rather than by whoever reads them.
	groupAsTyped(entryInput, typedIn, () => {
		// typing is choosing the other way, wherever the caret came from — on the step the box is
		// on. an event reaching it from behind that step is one the flow drops (`AmountDecision` in
		// ./value.ts), and a choice recorded off it would show as a box opened on a step nobody is
		// standing on.
		if (shown === 'amount') otherChosen = true;
		// the donor taking their amount back. leaving the last figure live behind it is an empty box
		// over a gift the next press would charge, so the withdrawal goes to the flow as one.
		if (entryInput.value.trim() === '') {
			now().amountGroup.onTyped?.(null);
			return;
		}
		// and this null is the other thing: a value with no figure in it, which every figure a donor
		// types passes through on its way in. the amount they last gave stands until they give
		// another.
		const amountMinor = parseMinor(entryInput.value, locale, currency);
		if (amountMinor === null) return;
		now().amountGroup.onTyped?.(amountMinor);
	});

	// ── the note ───────────────────────────────────────────────────────────────────────────────

	const noteToggle = make(doc, 'input', {
		part: part('checkbox'),
		class: REGISTRY_CLASS.checkbox,
		type: 'checkbox'
	});
	const noteField = make(doc, 'textarea', {
		part: part('field'),
		class: REGISTRY_CLASS.field,
		id: 'note',
		rows: 3
	});
	// inside the disclosure, under the field it is about, so it is revealed and hidden with the note
	// itself: a sentence about a note nobody has opened is a sentence about nothing. it carries no
	// `::part()` name, for the reason ./parts.ts gives about every error surface.
	//
	// it says what to do and never how to back out: the donor who ticked by accident finds the box
	// without being told where it is.
	const noteMessage = make(doc, 'p', { class: 'message', id: 'note-problem', hidden: true }, [
		'Enter a note'
	]);
	// the consent to show the note on the organisation's page, and to sign it "Anonymous". each row
	// is in the DOM only while the flow says it applies (`update` below): the first while the note
	// is open, the second while the first is ticked. the name is `orgLegalName`, the one name the
	// config carries and the one every other sentence on the card names the organisation by.
	//
	// the hint sits inside the `<label>` so that pressing it ticks the box, and a wrapping label
	// names its control by its whole subtree (HTML-AAM, https://w3c.github.io/html-aam/#other-form-elements-accessible-name-computation),
	// so `aria-labelledby` names the box by its words alone and the hint is read once, as its
	// description. the hint and that description stay while Anonymous is ticked, as they do unticked;
	// only its words change, to the name the note will be signed with (`update` below).
	const notePublicHintNamed = 'It shows with your first name and last initial, like “Maya R.”';
	const notePublicHintAnonymous = `Your note shows on ${config.orgLegalName}’s page as Anonymous.`;
	const notePublicHint = make(doc, 'small', { class: 'hint', id: 'note-public-hint' }, [
		notePublicHintNamed
	]);
	const notePublicToggle = make(doc, 'input', {
		part: part('checkbox'),
		class: REGISTRY_CLASS.checkbox,
		type: 'checkbox',
		id: 'note-public',
		'aria-labelledby': 'note-public-words',
		'aria-describedby': 'note-public-hint'
	});
	const notePublicRow = make(doc, 'label', { class: 'check-row' }, [
		notePublicToggle,
		make(doc, 'span', {}, [
			make(doc, 'span', { id: 'note-public-words' }, [
				`Show my note on ${config.orgLegalName}’s page`
			]),
			notePublicHint
		])
	]);
	const noteAnonymousToggle = make(doc, 'input', {
		part: part('checkbox'),
		class: REGISTRY_CLASS.checkbox,
		type: 'checkbox',
		id: 'note-anonymous'
	});
	const noteAnonymousRow = make(doc, 'label', { class: 'check-row sub' }, [
		noteAnonymousToggle,
		make(doc, 'span', {}, ['Show it as Anonymous'])
	]);
	// a group named by the first box's words, so "Show it as Anonymous" is announced as qualifying
	// that box. a `role` on the div rather than a `<fieldset>`, whose own border, padding and
	// `min-inline-size` ./styles/layout.css's `.consent` would have to undo.
	const noteConsent = make(doc, 'div', {
		class: 'consent',
		role: 'group',
		'aria-labelledby': 'note-public-words'
	});
	notePublicToggle.addEventListener('change', () => now().notePublicToggle.onClick());
	noteAnonymousToggle.addEventListener('change', () => now().noteAnonymousToggle.onClick());

	// the inner wrapper is what the disclosure's `0fr` row collapses over. it has no job of its own
	// and no part name; ./styles/motion.css is where it earns its place.
	const noteBody = make(doc, 'div', { class: 'disclosure-body', hidden: true }, [
		make(doc, 'div', { class: 'disclosure-inner' }, [
			make(doc, 'label', { part: part('label'), class: 'vh', for: 'note' }, ['Your note']),
			noteField,
			noteMessage,
			noteConsent
		])
	]);
	// the tick is the ask, and an ask a donor leaves empty unless they want it says it is optional
	// without a mark beside it. ticking is the donor asking to write one, and from there the note is
	// a decision like any other on this step (`AmountDraft` in ./value.ts).
	const noteRow = make(doc, 'label', { class: 'check-row' }, [
		noteToggle,
		make(doc, 'span', {}, ['Add a note'])
	]);
	// the two as one thing on the step, which is what puts the step's own rhythm above the pair
	// rather than between them: a field revealed a full step below the tick that revealed it reads
	// as something else that appeared, not as the disclosure opening. ./styles/layout.css is where
	// the gap it does keep is set.
	//
	// `.disclosure` is the construction and `.note` names which one this is. the tribute below is
	// the second on this step and carries the same pair of classes, which is what makes "both
	// disclosures sit the same" a fact about one rule rather than two rules that agree today.
	const note = make(doc, 'div', { class: 'disclosure note' }, [noteRow, noteBody]);

	// the ask goes to the flow and comes back through the patch, rather than being kept here: the
	// disclosure is opened off `noteToggle.pressed` below, so what the donor asked for survives a
	// trip to the later steps and back, and a refused press has something to name. focus follows the
	// flow's answer rather than the box's own `checked` for the same reason.
	noteToggle.addEventListener('change', () => {
		now().noteToggle.onClick();
		if (now().noteToggle.pressed === true) noteField.focus();
	});
	noteField.addEventListener('input', () => now().noteField.onChange(noteField.value));

	// ── the program ────────────────────────────────────────────────────────────────────────────
	//
	// where the gift goes, drawn only where the org left that to the donor: a form pinned to one
	// cause has nothing to ask, and one carrying no program at all has nothing to say. which of the
	// three this is, is `config.program` (./v1.ts) and is read here once, exactly as `chooses` above
	// reads the cadences — the projection carries the options either way (./connect.ts).
	//
	// it sits under the amount and over the two disclosures, which is where it belongs by what it
	// is: a fact about the gift rather than about the donor, and one the card asks for rather than
	// one the donor asks to give.
	//
	// a visible label, unlike the tribute's select below it. that control says `In honor of` on its
	// face and this one rests on `Where it’s needed most`, which says where the gift goes and not
	// what the box is for — so the words are on the card rather than only in the accessible name.
	//
	// the box carries `part('field')` and the keyboard, the list and its dismissal are zag's
	// (./select.ts), the same as the tribute's.

	/** whether the org left the cause to the donor, which is the one shape that draws a control. */
	const choosesProgram = config.program?.mode === 'choice';

	const programSelect = createSelect(doc, 'program', 'Program');
	const programField = make(doc, 'div', { class: 'field-row program' }, [
		programSelect.label,
		programSelect.trigger,
		programSelect.list
	]);

	// ── the tribute ────────────────────────────────────────────────────────────────────────────
	//
	// a gift given for somebody else, and the second disclosure on this step. it is here rather
	// than on the details step because a tribute is a fact about the gift and not about the payer,
	// and the note is its established neighbour — the same kind of thing, something the donor says
	// about what they are giving.
	//
	// the construction is the note's exactly, down to the class names, and the whole of what is
	// different is what is inside the body: five boxes rather than one, with pairings between
	// them that `missingAmountDecisions` (./value.ts) holds and this file only reports.

	const tributeToggle = make(doc, 'input', {
		part: part('checkbox'),
		class: REGISTRY_CLASS.checkbox,
		type: 'checkbox'
	});

	/** one tribute box, with the sentence that says what is wrong with it directly under it. */
	type TributeBox = {
		readonly key: AmountDecision;
		readonly field: HTMLInputElement;
		readonly message: HTMLElement;
		readonly problemId: string;
		/** the sentence for a box that holds something wrong, where the empty box has its own. */
		readonly malformed?: string | undefined;
		readonly sentence: string;
	};
	const tributeBoxes: TributeBox[] = [];

	/**
	 * one tribute box, wired and registered, handed back as its three nodes rather than as a row.
	 *
	 * the pieces rather than a wrapper, because the two places they are laid out want different
	 * shapes: the honoree shares a line with the select and its sentence has to span both columns,
	 * where a wrapper would trap it in the narrow one and stack it six lines deep at 375px. the
	 * notify pair takes the ordinary row.
	 *
	 * the label is hidden the way the amount entry's own is and for its reason: what the box is for
	 * is written on the box, and a visible label over each of these turns a four-control block into
	 * eight rows. so the words here are the whole of what a screen reader is given, and each names
	 * its own person rather than saying "their name" twice about two different people.
	 */
	const tributeBox = (
		key: AmountDecision,
		field: HTMLInputElement,
		labelText: string,
		placeholder: string,
		sentence: string,
		read: (api: DomApi) => FieldProps,
		malformed?: string
	): readonly HTMLElement[] => {
		field.setAttribute('placeholder', placeholder);
		// off, on all three. these are somebody else's name and somebody else's address, so a
		// browser offering the donor their own saved details would be offering the wrong person.
		field.setAttribute('autocomplete', 'off');
		field.addEventListener('input', () => read(now()).onChange(field.value));
		const problemId = `${field.id}-problem`;
		const message = make(doc, 'p', { class: 'message', id: problemId, hidden: true }, [sentence]);
		tributeBoxes.push({ key, field, message, problemId, sentence, malformed });
		return [
			make(doc, 'label', { part: part('label'), class: 'vh', for: field.id }, [labelText]),
			field,
			message
		];
	};

	/** the three nodes as the ordinary labelled row, which is what the notify pair takes. */
	const tributeRowOf = (nodes: readonly HTMLElement[]): HTMLElement =>
		make(doc, 'div', { class: 'field-row' }, nodes);

	// the kind, a closed choice of two members and no unset reading — the flow is seeded with what
	// this control shows (`OPENED_TRIBUTE` in ./value.ts) — so it is a control whose resting state is
	// an answer rather than a blank.
	//
	// it carries `part('field')`: it is a box a donor operates and a host styling their fields has
	// no reason to be told this one is a select. the keyboard, the list and its dismissal are zag's
	// (./select.ts).
	//
	// the label is hidden: the box says `In honor of` on its face, so the accessible name says what
	// the control is rather than repeating the option a donor is already read.
	const tributeKindSelect = createSelect(doc, 'tribute-kind', 'How this gift is dedicated', true);

	// the kind and the name on one line, which is what makes them read as the sentence they are:
	// `In honor of` starts it and the name finishes it.
	//
	// flat rather than two wrapped rows, so the honoree's sentence is a grid item of its own and can
	// span the pair (./styles/layout.css). the hidden labels are out of flow and take no cell.
	const tributeDedication = make(doc, 'div', { class: 'dedication' }, [
		tributeKindSelect.label,
		tributeKindSelect.trigger,
		tributeKindSelect.list,
		...tributeBox(
			'tribute-honoree',
			make(doc, 'input', {
				part: part('field'),
				class: REGISTRY_CLASS.field,
				id: 'tribute-honoree'
			}),
			'Who this gift is for',
			'Their name',
			'Enter their name',
			(api) => api.tributeHonoreeField
		)
	]);

	// no `maxlength`: a paste past `MAX_TRIBUTE_MESSAGE` stays intact so the live counter and
	// error report the overage instead of truncating silently.
	const tributeNotifyMessageField = make(doc, 'textarea', {
		part: part('field'),
		class: REGISTRY_CLASS.field,
		id: 'tribute-notify-message',
		rows: 3,
		placeholder: 'Personal message (optional)',
		autocomplete: 'off'
	});
	const tributeNotifyMessageProblem = make(doc, 'p', {
		class: 'ds-field-err message',
		id: 'tribute-notify-message-problem'
	});
	const tributeNotifyMessageCount = make(
		doc,
		'span',
		{
			class: 'ds-field-counter',
			id: 'tribute-notify-message-count',
			'aria-hidden': 'true'
		},
		[`0 of ${MAX_TRIBUTE_MESSAGE}`]
	);
	const tributeNotifyMessageStatus = make(doc, 'p', {
		class: 'ds-sr-only',
		role: 'status',
		'aria-live': 'polite',
		'aria-atomic': 'true'
	});
	tributeNotifyMessageField.addEventListener('input', () =>
		now().tributeNotifyMessageField.onChange(tributeNotifyMessageField.value)
	);
	const tributeNotifyMessageRow = make(doc, 'div', { class: 'field-row notify-message' }, [
		make(doc, 'label', { part: part('label'), class: 'vh', for: 'tribute-notify-message' }, [
			'Personal message for the person to tell'
		]),
		tributeNotifyMessageField,
		make(doc, 'div', { class: 'ds-field-meta' }, [
			tributeNotifyMessageProblem,
			tributeNotifyMessageCount
		]),
		tributeNotifyMessageStatus
	]);

	const tributeNotifyRow = make(
		doc,
		'div',
		{ class: 'names', id: 'tribute-notify', hidden: true },
		[
			tributeRowOf(
				tributeBox(
					'tribute-notify-name',
					make(doc, 'input', {
						part: part('field'),
						class: REGISTRY_CLASS.field,
						id: 'tribute-notify-name'
					}),
					'Name of the person to tell',
					'Name',
					// short, because these two sit in half a card each once there is room for two columns.
					// it says what to do and never how to back out. "a name", not the honoree's "their
					// name": both can show at once, and "their" would mean two people.
					'Enter a name',
					(api) => api.tributeNotifyNameField
				)
			),
			tributeRowOf(
				tributeBox(
					'tribute-notify-email',
					// `type="email"` for the keyboard it opens and the shape the engine checks; never
					// `required`, because the pair is optional and a donor who asked for nobody to be told
					// is the case the pairing rule exists for. ./connect.ts declares the same and says why.
					make(doc, 'input', {
						part: part('field'),
						class: REGISTRY_CLASS.field,
						id: 'tribute-notify-email',
						type: 'email'
					}),
					'Email address of the person to tell',
					'Email',
					// two rules, two sentences: an empty box is asked for an address, and one holding
					// something that is not an address is shown the shape of one.
					'Enter their email address',
					(api) => api.tributeNotifyEmailField,
					'Enter an email address like name@example.org'
				)
			),
			tributeNotifyMessageRow
		]
	);

	// the way in, the way back out, and the words over the pair while it is open — one control in
	// all three, so what a donor pressed is what they are then looking at and taking it back is
	// where they left it. the plus or minus before the words is drawn at their own size
	// (`.notify-glyph` in ./styles/parts.css).
	//
	// leaving both boxes empty is what tells nobody — which is what the second press writes,
	// so the flow holds blank for both and reads as a gift nobody is told about (`settle` in
	// ./value.ts) rather than as a pair the donor abandoned half-filled.
	//
	// it is not a label for the boxes under it: each of those carries a hidden label naming its own
	// person, and this names the pair. so what a screen reader is given is the press it is, with
	// `aria-expanded` for which way it is set.
	const tributeNotifyOpen = make(
		doc,
		'button',
		{
			part: part('action-quiet'),
			type: 'button',
			'aria-expanded': 'false',
			'aria-controls': 'tribute-notify'
		},
		[glyph(doc, 'plus', 'notify-glyph'), NOTIFY]
	);
	/**
	 * the notify fields taken away and the gift emptied of a recipient, which is the whole of what
	 * shutting them is.
	 *
	 * all three boxes emptied through the flow rather than here: blank on all three is what says
	 * nobody is told, and a value left in the draft behind a hidden box is a recipient or message
	 * the endpoint would still be handed. the marks on the fields go with the values on the patch.
	 *
	 * two controls shut this and they have to shut it identically — the press below, and the tick
	 * that takes the block they stand inside away.
	 *
	 * the three `onChange`s are the press's own clearing. where the tick is what shut it, the
	 * toggle's click has already run by the time this is reached and `SET_TRIBUTE` is ignored once
	 * the tribute is off the draft (./checkout.machine.ts) — the draft is already empty there,
	 * emptied by `TOGGLE_TRIBUTE` taking the whole block off it.
	 */
	const shutNotify = (): void => {
		notifyAsked = false;
		clearNotifyMessageTimer();
		notifyMessageBand = 'ok';
		notifyMessageLength = 0;
		setText(tributeNotifyMessageStatus, '');
		now().tributeNotifyNameField.onChange('');
		now().tributeNotifyEmailField.onChange('');
		now().tributeNotifyMessageField.onChange('');
		update(now());
	};

	tributeNotifyOpen.addEventListener('click', () => {
		// the drawn state rather than the flag, because a gift that arrived naming someone opens the
		// row with the flag unset (`updateTribute` below) and this press is the one that shuts it.
		if (!tributeNotifyRow.hidden) {
			shutNotify();
			return;
		}
		notifyAsked = true;
		// repainted here rather than left to the flow, for the reason the other tile's press is: the
		// press sends the flow nothing, and the row has to be on screen before the caret can land in
		// it.
		update(now());
		tributeBoxes.find((entry) => entry.key === 'tribute-notify-name')?.field.focus();
	});

	const tributeNotify = make(doc, 'div', { class: 'field-row' }, [
		tributeNotifyOpen,
		tributeNotifyRow
	]);

	const tributeBody = make(doc, 'div', { class: 'disclosure-body', hidden: true }, [
		make(doc, 'div', { class: 'disclosure-inner' }, [tributeDedication, tributeNotify])
	]);

	// `Dedicate this gift`, which is the fundraiser's own word for this and is what the tick asks
	// for rather than what it produces — the two kinds are inside, on the control that carries them.
	// unmarked for the note's reason: the tick is the ask.
	const tributeRow = make(doc, 'label', { class: 'check-row' }, [
		tributeToggle,
		make(doc, 'span', {}, ['Dedicate this gift'])
	]);
	const tribute = make(doc, 'div', { class: 'disclosure tribute' }, [tributeRow, tributeBody]);

	// the ask goes to the flow and comes back through the patch, exactly as the note's does, so
	// what the donor opened survives a trip to the later steps and back. the caret lands on the
	// name rather than on the select: the select already holds an answer, and the name is the box
	// the block is refused for.
	tributeToggle.addEventListener('change', () => {
		now().tributeToggle.onClick();
		if (now().tributeToggle.pressed === true) {
			tributeBoxes[0]?.field.focus();
			return;
		}
		// the ticking path returned above, so this is the untick.
		shutNotify();
	});

	// ── the amount step ────────────────────────────────────────────────────────────────────────

	// the step's button names the rail it continues with, and the drawer of other rails opens from the
	// trigger under it (./method-drawer.ts). the sheet stands on the card itself and makes the steps
	// behind it inert while it is open.
	const continueLabelNode = make(doc, 'span', { class: 'action-label' }, [CONTINUE]);
	const continueButton = make(
		doc,
		'button',
		{ part: part('action'), class: REGISTRY_CLASS.action, type: 'button' },
		[continueLabelNode, spinner(doc)]
	);
	const drawer = createMethodDrawer(doc, {
		host: () => root,
		onPick: (method) => now().pickMethod(method),
		sheetId: 'method-sheet',
		titleId: 'method-sheet-title'
	});
	const nextAction = make(doc, 'div', { class: 'next' }, [continueButton, drawer.trigger]);

	function updateContinue(api: DomApi): void {
		setText(continueLabelNode, api.gift.action);
		drawer.update({ rows: api.gift.rows, trigger: api.gift.trigger });
	}
	continueButton.addEventListener('click', () => {
		const pressedOn = now().state.step;
		now().continueButton.onClick();
		// the flow refuses a press it has no decision for, and refusing silently is a button that
		// does nothing. what is missing is named here rather than guessed at by the donor.
		//
		// a refusal is a press that started on this step and left the flow on it, which is the same
		// test the Donate button below makes for the same reason.
		if (pressedOn !== 'amount' || now().state.step !== 'amount') return;
		// a press held for the coin's price stays on this step busy, and is no refusal yet: `update`
		// below sets `asked` where the price has answered and the flow is still on this step.
		if (now().continueButton['aria-busy']) {
			heldForPrice = true;
			return;
		}
		asked = true;
		// said on every press rather than on a press that changed the words, for the reason the
		// Donate handler below gives: the sentences do not move between two presses refused for the
		// same decisions, so nothing about them says a donor pressed again — and the caret does not
		// move either, because it is already on the control the first refusal sent it to.
		repeated = true;
		update(now());
		firstAmountProblem(missingDecisions(now())).focus();
	});

	/**
	 * where a refused press puts the caret on this step.
	 *
	 * the first entry of the set, which `./value.ts` orders as the controls are laid out, so the
	 * caret only ever moves forward. the same shape `firstGiveProblem` has, and for the same reason.
	 *
	 * a missing amount is always the entry and never a tile. on a tray with tiles the amount can
	 * only go missing through the other tile, which opens the box in the tiles' place
	 * (`setHidden(entryTile, …)` in `update` below), and on a bare tray the box is the whole amount
	 * block. an amount refused for its cents can be a tile's own, so that one goes to whichever control
	 * holds the figure.
	 *
	 * the cadences are not among the destinations. the track opens with one chosen and offers no way
	 * back to none, so no press is ever refused for it (`AmountDecision` in ./value.ts).
	 */
	function firstAmountProblem(missing: readonly AmountDecision[]): HTMLElement {
		const first = missing[0];
		if (first === 'note') return noteField;
		if (first === 'tribute-notify-message') return tributeNotifyMessageField;
		const box = tributeBoxes.find((entry) => entry.key === first);
		if (box !== undefined) return box.field;
		if (first === 'unit') return unitPillButton;
		return figureControl();
	}

	/** a coin gift's refusal, as the predicate under `How much` (./unit.ts). */
	function coinRefusalWords(
		refusal: NonNullable<(State & { step: 'amount' })['coinRefusal']>
	): string {
		return coinRefusalSentence(refusal, asPriced(config));
	}

	/**
	 * the control holding the figure a refusal of the amount is about: the free entry where it holds
	 * the amount, and otherwise the tile that does.
	 */
	function figureControl(): HTMLElement {
		if (now().gift.entry !== null) return quantityInput;
		if (otherTile === null || otherChosen) return entryInput;
		return amountOptions.find((option) => option.input.checked)?.input ?? entryInput;
	}

	const amountHead = stepHead();
	const amountStep = make(doc, 'section', { class: 'step' }, [
		amountHead.head,
		...goalBlock(doc, config),
		...(chooses ? [frequencyGroup] : []),
		amountGroup,
		...(choosesProgram ? [programField] : []),
		note,
		tribute,
		nextAction
	]);

	// ── the receipt ────────────────────────────────────────────────────────────────────────────

	const giftLabel = make(doc, 'span', { class: 'row-label' });
	const giftFigure = make(doc, 'span', { class: 'figure' });

	const feeFigure = make(doc, 'span', { class: 'figure' });
	// the figure's own name, for the reading order alone. while the row is a decision the label
	// beside it says `Cover the processing fee`, which names the control rather than the money, and
	// the figure would otherwise be a bare number in a list of named ones. it is taken off again on
	// the screens where the visible label is back — see `updateSummary` below.
	const feeFigureName = make(doc, 'span', { class: 'vh' }, ['Processing fee']);
	// the box is inside the label rather than pointed at by one, the way the check rows on the
	// details step are: the whole line is then the target, which is what gets a control this small to
	// the floor every other one on the card is laid against. it stays a checkbox and the drawing over
	// it is `.fee-decision [part~='checkbox']` in ./styles/parts.css — the state, the keyboard and the
	// name are the platform's, and only the paint is ours.
	const feeBox = make(doc, 'input', { part: part('checkbox'), type: 'checkbox' });
	// Enter here submits the form the box sits in, and on this step the form's default button is
	// Donate, where it is drawn: a donor reaching for the fee decision with the keyboard would spend
	// the money instead. a checkbox is operated with Space, so the keystroke has nothing to do on this
	// control and everything to do on the one it would otherwise reach.
	feeBox.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') event.preventDefault();
	});
	// the thumb, drawn as a sibling rather than as a pseudo-element on the box: firefox generates
	// neither `::before` nor `::after` on an `<input>`, and the browser pool here is chromium only —
	// so a pseudo-element thumb is a switch with nothing on it for a whole engine, and nothing in
	// this repository can see it.
	const feeSwitch = make(doc, 'span', { class: 'switch' }, [
		feeBox,
		make(doc, 'span', { class: 'switch-thumb' })
	]);
	// the label's last word and the switch, held in one run that never breaks (`.fee-tail` in
	// ./styles/parts.css). chromium breaks before an atomic inline that does not fit whatever the text
	// before it or an ancestor's `white-space` says, so a switch set after the words alone lands on a
	// line of its own once they wrap — only an element holding both keeps the two together.
	const feeTailAt = FEE_TOGGLE_LABEL.lastIndexOf(' ') + 1;
	const feeTail = make(doc, 'span', { class: 'fee-tail' }, [
		FEE_TOGGLE_LABEL.slice(feeTailAt),
		feeSwitch
	]);
	const feeDecision = make(doc, 'label', { class: 'fee-decision', hidden: true }, [
		make(doc, 'span', { class: 'row-label' }, [FEE_TOGGLE_LABEL.slice(0, feeTailAt), feeTail])
	]);
	// why a donor covers the fee, which the figure beside the switch doesn't say.
	const feeNote = make(doc, 'p', { class: 'fee-note', id: 'fee-note', hidden: true });
	// the same row read as an account rather than operated as a decision, which is every screen past
	// the review step. two nodes rather than one relabelled: only one of them is ever on screen, and
	// the ledger reading is a label beside a figure where the other is a label and a switch — one
	// node moved between those two shapes is a patch rebuilding its own subtree, and a relabelled
	// control is one a screen reader hears change identity under it.
	const feeName = make(doc, 'span', { class: 'row-label' }, ['Processing fee']);
	const feeRow = make(doc, 'div', { class: 'row fee', hidden: true }, [
		feeName,
		feeDecision,
		feeFigureName,
		feeFigure,
		feeNote
	]);
	feeBox.addEventListener('change', () => {
		const pressedOn = now().state.step;
		const before = now().submitButton.totalMinor;
		now().feeToggle.onClick();
		// the flow answers this event on the review step alone (./checkout.machine.ts), so a change
		// that began anywhere else moved no money and has nothing to say.
		if (pressedOn !== 'give' || now().state.step !== 'give') return;
		// and what is said is the figure that moved, so a decision that moved none is not news. the row
		// prices the rail the donor is on, and the one the step rests on before they have chosen one
		// (`pickedMethod` in ./checkout.machine.ts), so the two readings total the same only where the
		// config publishes no rule to price either by, or where a rail's step rounds both to the same
		// total. the box reports its own new setting either way, which is the half a donor is owed here —
		// the total is the half nothing else would tell them.
		if (now().submitButton.totalMinor === before) return;
		flipped = true;
		update(now());
	});

	// the contribution to the sponsor, where the card asks one: on the review step a group with a
	// step of its own over and under it, one line with the ask at its start and the chips at its end,
	// the custom box under it while the pencil chip is picked, then the refusal and the platform's
	// line. what a pick comes to is the summary's sponsor row (`sponsorRow` below), on every screen
	// that charges one.
	// whether the group stands at all is `contribution` on the projection (./connect.ts).
	const platformName = sponsorShortName(config.sponsor?.legalName ?? '');
	const contributionName = make(doc, 'span', { class: 'row-label', id: 'contribution-label' }, [
		'Support free fundraising tools'
	]);
	// a radio family named by the line's label, so the arrow keys move and pick within it and Tab
	// passes it as one stop, and the platform lands that stop on the first chip while none is picked.
	const contributionChips = make(doc, 'div', {
		class: 'contribution-chips',
		role: 'radiogroup',
		'aria-labelledby': 'contribution-label',
		'aria-describedby': 'contribution-note'
	});
	let contributionOptions: { label: HTMLElement; input: HTMLInputElement }[] = [];
	/** the rates the chips were built for, so a gift that changes them rebuilds the chips. */
	let contributionRatesDrawn = '';
	const contributionInput = make(doc, 'input', {
		id: 'contribution-entry',
		type: 'text',
		inputmode: 'decimal',
		autocomplete: 'off',
		placeholder: 'Enter contribution amount',
		'aria-describedby': 'contribution-note'
	});
	const contributionBox = make(doc, 'div', { part: part('amount-input') });
	/**
	 * the free entry's marks (`entryTile` above) for the currency the card is drawn in, which a pick on
	 * the pill moves: the symbol in front where the locale writes one, and the code behind where it
	 * writes none, so the currency is stated once either way.
	 */
	function markContribution(): void {
		const symbol = currencySymbol(locale, currency);
		const code = codeOf(currency).toUpperCase();
		contributionBox.replaceChildren(
			...(symbol === code
				? [
						contributionInput,
						make(doc, 'span', { class: 'adorn-trail', 'aria-hidden': 'true' }, [code])
					]
				: [
						make(doc, 'span', { class: 'adorn-lead', 'aria-hidden': 'true' }, [symbol]),
						contributionInput
					])
		);
	}
	markContribution();
	// a bare tray around the box, so it takes the free entry's own edge, refusal and ring standing
	// alone (./styles/parts.css), under the line at the group's full width.
	const contributionEntry = make(doc, 'div', { class: 'bare contribution-entry', hidden: true }, [
		contributionBox,
		make(doc, 'label', { part: part('label'), class: 'vh', for: 'contribution-entry' }, [
			'Contribution amount'
		])
	]);
	const contributionMessage = make(doc, 'p', {
		class: 'message',
		id: 'contribution-problem',
		hidden: true
	});
	const contributionNote = make(doc, 'p', { class: 'contribution-note', id: 'contribution-note' });
	/** which of `contributionLine`'s readings the note holds, so a patch that keeps it writes nothing. */
	let contributionNoteDrawn = '';
	const contributionRow = make(doc, 'div', { class: 'row contribution', hidden: true }, [
		make(doc, 'div', { class: 'contribution-line' }, [contributionName, contributionChips]),
		contributionEntry,
		make(doc, 'div', { class: 'contribution-notes' }, [contributionMessage, contributionNote])
	]);
	// what the contribution comes to, under the gift and named like it, while one counts.
	const sponsorFigure = make(doc, 'span', { class: 'figure' });
	const sponsorRow = make(doc, 'div', { class: 'row sponsor', hidden: true }, [
		make(doc, 'span', { class: 'row-label' }, [`Donation for ${platformName}`]),
		sponsorFigure
	]);

	/** whether the next pick of the pencil chip is a press on it, which takes the caret into the box. */
	let customPressed = false;
	/**
	 * whether a pointer went down on a chip or on Donate, in a press not cancelled, since the caret
	 * last entered the box. a browser takes the caret off the box on that press, before its click:
	 * the box's `blur` leaves the box to the press, which says what it did. a pointer flag and not
	 * the newly focused element, since Safari on macOS focuses no radio and no button on a click.
	 */
	let pressLeavingBox = false;

	/**
	 * a press the flow did not take — a held press waiting on the challenge, where the row is inert
	 * and an engine may still deliver one — moved nothing: the chips go back to the flow's pick.
	 */
	function contributionPressTaken(pressedOn: string): boolean {
		const after = now();
		if (pressedOn === 'give' && after.state.step === 'give' && !after.state.held) return true;
		update(after);
		return false;
	}

	/**
	 * the chips, one per rate the projection offers showing its percent, and the pencil last, named
	 * by its radio. built again only where the rates offered change, which is a gift changed on an
	 * earlier step, never a press on this one.
	 */
	function buildContributionChips(api: DomApi): void {
		const group = api.contributionGroup;
		const drawn = group.options.map((option) => String(option.value)).join(' ');
		if (drawn === contributionRatesDrawn) return;
		contributionRatesDrawn = drawn;
		contributionOptions = group.options.map((option, index) => {
			const custom = option.value === 'custom';
			const input = make(doc, 'input', {
				type: 'radio',
				name: group.name,
				value: String(option.value),
				'aria-label': custom ? option.label : undefined
			});
			const label = make(doc, 'label', { part: part('amount-option') }, [
				input,
				custom
					? glyph(doc, 'pencil', 'contribution-glyph')
					: make(doc, 'span', {}, [option.label ?? ''])
			]);
			// the picked chip pressed again is the pick taken back, which no `change` reports: the
			// click lands on a radio already checked. the flow's pick, read before the press is
			// answered, is what says it was the picked one.
			input.addEventListener('click', () => {
				const pressedOn = now().state.step;
				if (now().contributionGroup.options[index]?.checked !== true) return;
				now().contributionClear.onClick();
				if (!contributionPressTaken(pressedOn)) return;
				contributionSays = CONTRIBUTION_REMOVED;
				update(now());
			});
			input.addEventListener('change', () => {
				if (!input.checked) return;
				const pressedOn = now().state.step;
				now().contributionGroup.options[index]?.onChange();
				if (!contributionPressTaken(pressedOn)) return;
				const after = now().contribution;
				if (!custom && after !== null && after.minor > 0) {
					contributionSays = `Contribution of ${money(after.minor)} added. `;
				}
				update(now());
				if (custom && customPressed) contributionInput.focus();
				customPressed = false;
			});
			// Enter presses a chip as Space does, rather than reaching the button that spends the money.
			let spaceOnPicked = false;
			input.addEventListener('keydown', (event) => {
				customPressed = custom && (event.key === ' ' || event.key === 'Enter');
				spaceOnPicked = event.key === ' ' && input.checked;
				if (event.key !== 'Enter') return;
				event.preventDefault();
				// a held Enter is one press, not one per key repeat that picks and takes back in turn.
				if (event.repeat) return;
				input.click();
			});
			// Space on the picked chip is pressed here on keyup, as a pointer press on it is. the keyup is
			// cancelled: the press unchecks the radio, and firefox's own Space click, which runs after
			// this listener, would pick it again.
			input.addEventListener('keyup', (event) => {
				if (event.key !== ' ' || !spaceOnPicked) return;
				spaceOnPicked = false;
				event.preventDefault();
				input.click();
			});
			if (custom) {
				label.addEventListener('pointerdown', () => {
					customPressed = true;
				});
			}
			return { label, input };
		});
		contributionChips.replaceChildren(...contributionOptions.map((option) => option.label));
	}

	contributionChips.addEventListener('pointerdown', () => {
		pressLeavingBox = true;
	});
	// a touch scroll that starts on a chip or on Donate cancels the press: no click lands and the
	// box keeps the caret, so its next blur is a real exit and settles it.
	contributionChips.addEventListener('pointercancel', () => {
		pressLeavingBox = false;
	});
	contributionInput.addEventListener('focus', () => {
		pressLeavingBox = false;
	});
	// keystrokes are counted in the total as they land and said by nothing; leaving the box settles it.
	groupAsTyped(contributionInput, typedIn, () => {
		contributionTyped = true;
		now().contributionField.onChange(contributionInput.value);
	});
	contributionInput.addEventListener('blur', () => {
		// left uncommitted, so nothing turns red under a press that replaces the pick or refuses it
		// itself (Donate's click below). a press dragged off answers nothing; the box is settled the
		// next time it is left, as the caret has to come back into it first.
		if (pressLeavingBox) return;
		const typed = contributionTyped;
		contributionTyped = false;
		if (now().state.step !== 'give') return;
		const refusedBefore = now().contribution?.refusal ?? null;
		now().contributionField.onCommit?.();
		const after = now().contribution;
		// the amount as the row states it, `10` read back as `10.00`.
		contributionInput.value = now().contributionField.value;
		if (after === null) return;
		// a refusal is said where it is new or the donor typed since it was last said; an amount
		// taken is said as the total it comes to, and only where something was typed.
		if (after.refusal !== null && (typed || refusedBefore === null)) {
			contributionSays = `${contributionRefusalWords(after.refusal, after.mostMinor, money)} `;
		} else contributionSays = typed && after.refusal === null ? '' : null;
		update(now());
	});

	// an `<output>`, and the only element on the card that is one. it carries `role="status"`
	// implicitly, which is the whole reason: the fee decision rewrites this figure without changing
	// the screen and without moving the caret, and the patch that rewrites it says nothing — the box
	// reports its own new setting and the total beside it is the half nobody is told. the role comes
	// with the tag rather than from an `aria-live` and an id, so there is nothing here to keep
	// pointing at the node.
	//
	// the total alone. the gift and the fee above it are `<span>`, because a region per row is a
	// donor hearing three numbers on a press that moved one.
	//
	// one screen turns it off, and it is the correction screen: the announcer states both figures
	// there, so the region would say the new total a second time. `update` below is where that is
	// written.
	//
	// nothing about the drawing follows the tag: `.figure` carries no `::part()` name, the `summary`
	// part is on the block below, and ./styles/parts.css and ./styles/motion.css both select this by
	// class. it sits inside `body`, which is a `<form>`, on every screen — the receipt is moved
	// between `giveStep` and `receiptSlot` and both are in it — and an `<output>` submits nothing, so
	// the form is unchanged by it.
	//
	// the two ids describe Donate by the total (`updateSummary` below).
	const totalFigure = make(doc, 'output', { class: 'figure', id: 'receipt-total' });
	const totalLabel = make(doc, 'span', { class: 'row-label', id: 'receipt-total-label' }, [TOTAL]);
	// inside the total's own row: the ongoing obligation, and "nothing has been charged yet", are
	// statements about the total, so a donor reading the figure reads them with it.
	const receiptNote = make(doc, 'p', { class: 'receipt-note', hidden: true });
	// where the gift goes, restated on the screen the donor authorizes it from — a pin they were
	// never asked about, or the choice they made two steps ago and are being asked to confirm.
	//
	// it is in the receipt wherever the gift has a cause, chosen or pinned, because the question the
	// block answers is what this gift is: the cause is as much a part of that as the cadence on the
	// line above it. a donor who chose none gave to no program, and the line is hidden.
	//
	// the name rather than the id, and it is the only line here holding words. the pinned name is
	// written once at build — nothing in the flow can move it — and the chosen one is patched
	// (`updateSummary` below), which is the same division `giftLabel` is under.
	const programName = make(doc, 'span', { class: 'program-name' }, [
		config.program?.mode === 'pinned' ? config.program.name : ''
	]);
	const programLine = make(doc, 'div', { class: 'row program' }, [
		make(doc, 'span', { class: 'row-label' }, ['Program']),
		programName
	]);

	const totalRow = make(doc, 'div', { class: 'row total' }, [totalLabel, totalFigure, receiptNote]);
	/** a total past the most its rail takes, said under it in place of the box and Donate. */
	const totalMessage = moneyMessage(doc, 'total-problem');
	/** whether the last patch drew it, so its arrival is said once. */
	let limitDrawn = false;
	/** writes the total, a code in it set as an amount's box sets one. */
	function writeTotal(words: string): void {
		if (totalFigure.textContent === words) return;
		const code = codeOf(currency).toUpperCase();
		const at = words.indexOf(code);
		totalFigure.replaceChildren(
			...(at === -1
				? [words]
				: [
						words.slice(0, at),
						make(doc, 'span', { class: 'total-code' }, [code]),
						words.slice(at + code.length)
					])
		);
	}
	const summary = make(doc, 'div', { part: part('summary') }, [
		make(doc, 'div', { class: 'row' }, [giftLabel, giftFigure]),
		// on the card only where the config asks a contribution, which is beside a sponsor alone.
		...(config.sponsor === undefined || config.contribution === undefined ? [] : [sponsorRow]),
		...(config.program === undefined ? [] : [programLine]),
		...(config.sponsor === undefined || config.contribution === undefined ? [] : [contributionRow]),
		feeRow,
		totalRow,
		totalMessage.node
	]);

	// ── the details step ───────────────────────────────────────────────────────────────────────

	const emailField = make(doc, 'input', { part: part('field'), id: 'email', type: 'email' });
	const firstNameField = make(doc, 'input', { part: part('field'), id: 'first-name' });
	const lastNameField = make(doc, 'input', { part: part('field'), id: 'last-name' });

	/** every typed details-step field, in the order a refused press walks them. */
	const detailsFields: DetailsField[] = [];

	const textField = (
		key: PayerField,
		field: HTMLInputElement,
		labelText: string,
		autocomplete: string,
		read: (api: DomApi) => FieldProps,
		wording: (validity: ValidityState) => string,
		// whether the label stands inside the box rather than over it, which is a question about
		// where the box stands: a box inside a named group of boxes takes the registry's
		// `input-group-css` inset floating label, and a box standing on its own keeps a label over it.
		// every call site answers it because neither answer is the one to fall into.
		{ floating }: { readonly floating: boolean }
	) => {
		field.setAttribute('autocomplete', autocomplete);
		// a grouped box is the registry's `.ds-float-input` inside `.ds-float-box`: blank placeholder
		// so `:placeholder-shown` tells empty from filled, and `data-manual-invalid` so `:user-invalid`
		// never paints red ahead of `updateDetails`. a box labelled over the top is `.ds-field-input`.
		if (floating) {
			field.classList.add('ds-float-input');
			field.setAttribute('placeholder', ' ');
			field.setAttribute('data-manual-invalid', '');
		} else {
			field.classList.add(REGISTRY_CLASS.field);
		}
		field.addEventListener('input', () => {
			typedInto.add(key);
			read(now()).onChange(field.value);
		});
		field.addEventListener('blur', () => {
			if (!typedInto.has(key)) return;
			left.add(key);
			updateDetails(now());
		});
		// the sentence, drawn under the box on every row the card has, tied to it by `aria-describedby`
		// and `aria-errormessage` while shown so that it is read out with the field rather than found
		// by looking for it. under a grouped box it carries `.ds-field-err` beside `.message`, the
		// registry's own markup for the row, whose 4px gap is `.ds-group-item`'s. it carries no
		// `::part()` name for the reason ./parts.ts gives for every error surface: a host who could
		// restyle it could restyle it into nothing.
		const problemId = `${field.id}-problem`;
		const message = make(doc, 'p', {
			class: floating ? 'ds-field-err message' : 'message',
			id: problemId,
			hidden: true
		});
		const label = make(
			doc,
			'label',
			floating
				? { part: part('label'), for: field.id, class: 'ds-float-label' }
				: { part: part('label'), for: field.id },
			[labelText]
		);
		detailsFields.push({ key, field, message, problemId, wording });
		if (floating) {
			const box = make(doc, 'div', { class: 'ds-float-box' }, [field, label]);
			return make(doc, 'div', { class: 'ds-group-item' }, [box, message]);
		}
		return make(doc, 'div', { class: 'field-row' }, [label, field, message]);
	};

	// the one box on this step standing on its own, so its label stands over it like every other
	// single box on the card.
	const emailRow = textField(
		'email',
		emailField,
		'Email',
		'email',
		(api) => api.emailField,
		(validity) =>
			validity.valueMissing
				? 'Enter your email address'
				: 'Enter an email address like name@example.org',
		{ floating: false }
	);
	// the pair is one ask, drawn with the registry's `input-group-css` 2-column pair grid
	// (./registry/styles/input-group-css.usage.md) and keyed to the card's clamped 20em breakpoint
	// in ./styles/layout.css so it stays side by side at 375px inside `.card-body` and stacks only
	// below 20em.
	//
	// one sentence for both rules a name can break. an empty field and a field holding a space are
	// the same thing to the donor looking at it, and `patternMismatch` is what the second arrives
	// as — see `NAME_PATTERN` in ./value.ts.
	const namesGroup = make(doc, 'fieldset', { class: 'ds-input-group-fieldset' }, [
		make(doc, 'legend', { part: part('label'), class: 'ds-input-group-legend' }, ['Your name']),
		make(doc, 'div', { class: 'ds-input-group ds-input-group-pair' }, [
			textField(
				'firstName',
				firstNameField,
				'First name',
				'given-name',
				(api) => api.firstNameField,
				() => 'Enter your first name',
				{ floating: true }
			),
			textField(
				'lastName',
				lastNameField,
				'Last name',
				'family-name',
				(api) => api.lastNameField,
				() => 'Enter your last name',
				{ floating: true }
			)
		])
	]);

	const askAddress = config.askDonorAddress === true;
	let countryCombobox: CountryCombobox | null = null;
	let addressGroup: HTMLElement | null = null;
	let streetField: HTMLInputElement | null = null;
	let cityField: HTMLInputElement | null = null;
	let stateSelect: HTMLSelectElement | null = null;
	let stateChevron: SVGElement | null = null;
	let stateInput: HTMLInputElement | null = null;
	let stateLabel: HTMLLabelElement | null = null;
	let stateBox: HTMLElement | null = null;
	let stateEntry: DetailsField | null = null;
	let stateIsUs: boolean | null = null;
	let postalField: HTMLInputElement | null = null;
	let postalLabel: HTMLLabelElement | null = null;

	if (askAddress) {
		countryCombobox = createCountryCombobox(doc, 'country', 'Country', {
			onTyped: () => {
				typedInto.add('country');
			},
			onBlur: () => {
				if (!typedInto.has('country')) return;
				left.add('country');
				updateDetails(now());
			}
		});
		const countryProblem = make(doc, 'p', {
			class: 'ds-field-err message',
			id: 'country-problem',
			hidden: true
		});
		detailsFields.push({
			key: 'country',
			field: countryCombobox.input,
			message: countryProblem,
			problemId: 'country-problem',
			wording: () => 'Choose a country from the list'
		});
		const countryItem = make(doc, 'div', { class: 'ds-group-item' }, [
			countryCombobox.box,
			countryCombobox.list,
			countryCombobox.status,
			countryProblem
		]);

		streetField = make(doc, 'input', { part: part('field'), id: 'street' });
		const streetItem = textField(
			'street',
			streetField,
			'Street',
			'street-address',
			(api) => api.streetField,
			() => 'Enter your street address',
			{ floating: true }
		);

		cityField = make(doc, 'input', { part: part('field'), id: 'city' });
		const cityItem = textField(
			'city',
			cityField,
			'City',
			'address-level2',
			(api) => api.cityField,
			() => 'Enter your city',
			{ floating: true }
		);

		stateSelect = make(
			doc,
			'select',
			{
				part: part('field'),
				id: 'state',
				class: 'ds-float-select',
				autocomplete: 'address-level1',
				'data-manual-invalid': ''
			},
			[
				make(doc, 'option', { value: '' }),
				...US_STATES.map((entry) => make(doc, 'option', { value: entry.code }, [entry.name]))
			]
		);
		stateChevron = glyph(doc, 'chevron', 'ds-float-chevron');
		stateInput = make(doc, 'input', {
			part: part('field'),
			id: 'state',
			class: 'ds-float-input',
			placeholder: ' ',
			autocomplete: 'address-level1',
			'data-manual-invalid': ''
		});
		const stateSelectEl = stateSelect;
		const stateInputEl = stateInput;
		stateSelectEl.addEventListener('change', () => {
			typedInto.add('state');
			now().stateField.onChange(stateSelectEl.value);
		});
		stateSelectEl.addEventListener('blur', () => {
			if (!typedInto.has('state')) return;
			left.add('state');
			updateDetails(now());
		});
		stateInputEl.addEventListener('input', () => {
			typedInto.add('state');
			now().stateField.onChange(stateInputEl.value);
		});
		stateInputEl.addEventListener('blur', () => {
			if (!typedInto.has('state')) return;
			left.add('state');
			updateDetails(now());
		});
		stateLabel = make(
			doc,
			'label',
			{ part: part('label'), for: 'state', class: 'ds-float-label' },
			['State']
		);
		const stateProblem = make(doc, 'p', {
			class: 'ds-field-err message',
			id: 'state-problem',
			hidden: true
		});
		stateEntry = {
			key: 'state',
			field: stateInput,
			message: stateProblem,
			problemId: 'state-problem',
			wording: () =>
				stateIsUs === true ? 'Select a state' : 'Use at most 100 characters for your state'
		};
		detailsFields.push(stateEntry);
		stateBox = make(doc, 'div', { class: 'ds-float-box' }, [stateInput, stateLabel]);
		const stateItem = make(doc, 'div', { class: 'ds-group-item' }, [stateBox, stateProblem]);

		postalField = make(doc, 'input', { part: part('field'), id: 'postal-code' });
		const postalItem = textField(
			'postalCode',
			postalField,
			'Postal code',
			'postal-code',
			(api) => api.postalCodeField,
			() => (stateIsUs === true ? 'Enter your ZIP code' : 'Enter your postal code'),
			{ floating: true }
		);
		postalLabel = postalItem.querySelector('label');

		addressGroup = make(
			doc,
			'fieldset',
			{ class: 'ds-input-group-fieldset', 'aria-describedby': 'address-hint' },
			[
				make(doc, 'legend', { part: part('label'), class: 'ds-input-group-legend' }, [
					'Your address'
				]),
				make(doc, 'p', { class: 'ds-field-hint address-hint', id: 'address-hint' }, [
					`So ${config.orgLegalName} can write to you.`
				]),
				make(doc, 'div', { class: 'ds-input-group' }, [
					countryItem,
					streetItem,
					cityItem,
					stateItem,
					postalItem
				])
			]
		);
	}

	function updateAddressFields(api: DomApi): void {
		if (
			countryCombobox === null ||
			streetField === null ||
			cityField === null ||
			stateSelect === null ||
			stateChevron === null ||
			stateInput === null ||
			stateLabel === null ||
			stateBox === null ||
			stateEntry === null ||
			postalField === null
		) {
			return;
		}
		countryCombobox.update(api.countryField);
		setValue(streetField, api.streetField.value);
		toggleAttribute(
			streetField,
			'maxlength',
			api.streetField.maxLength === undefined ? null : String(api.streetField.maxLength)
		);
		setValue(cityField, api.cityField.value);
		toggleAttribute(
			cityField,
			'maxlength',
			api.cityField.maxLength === undefined ? null : String(api.cityField.maxLength)
		);
		setValue(postalField, api.postalCodeField.value);
		toggleAttribute(
			postalField,
			'maxlength',
			api.postalCodeField.maxLength === undefined ? null : String(api.postalCodeField.maxLength)
		);

		const us = isUnitedStates(api.countryField.value);
		if (stateIsUs !== us) {
			stateIsUs = us;
			typedInto.delete('state');
			left.delete('state');
			if (us) {
				stateBox.replaceChildren(stateSelect, stateLabel, stateChevron);
				stateLabel.removeAttribute('data-required');
				stateEntry.field = stateSelect;
			} else {
				stateBox.replaceChildren(stateInput, stateLabel);
				stateLabel.setAttribute('data-required', 'false');
				stateEntry.field = stateInput;
			}
			if (postalLabel !== null) setText(postalLabel, us ? 'ZIP code' : 'Postal code');
		}
		if (us) {
			if (stateSelect.value !== api.stateField.value) stateSelect.value = api.stateField.value;
			toggleAttribute(stateSelect, 'required', api.stateField.required === true ? '' : null);
		} else {
			setValue(stateInput, api.stateField.value);
			toggleAttribute(stateInput, 'required', null);
			toggleAttribute(
				stateInput,
				'maxlength',
				api.stateField.maxLength === undefined ? null : String(api.stateField.maxLength)
			);
		}
		toggleAttribute(streetField, 'required', api.streetField.required === true ? '' : null);
		toggleAttribute(cityField, 'required', api.cityField.required === true ? '' : null);
		toggleAttribute(postalField, 'required', api.postalCodeField.required === true ? '' : null);
	}

	const consentToggle = make(doc, 'input', {
		part: part('checkbox'),
		class: REGISTRY_CLASS.checkbox,
		type: 'checkbox'
	});
	const consentRow = make(doc, 'label', { class: 'check-row' }, [
		consentToggle,
		make(doc, 'span', {}, [`Allow ${config.orgLegalName} to contact me`])
	]);
	consentToggle.addEventListener('change', () => now().consentToggle.onClick());

	const detailsContinue = make(
		doc,
		'button',
		{ part: part('action'), class: REGISTRY_CLASS.action, type: 'button' },
		[make(doc, 'span', { class: 'action-label' }, ['Continue']), spinner(doc)]
	);
	detailsContinue.addEventListener('click', () => {
		const pressedOn = now().state.step;
		now().continueButton.onClick();
		const after = now().state;
		// the same rule the amount step's own Continue keeps: the flow refuses a press it has no
		// field for, and refusing silently is a button that does nothing. a stock gift's press held
		// for its token stays on this step busy, and is no refusal.
		if (pressedOn !== 'details' || after.step !== 'details') return;
		if (now().continueButton['aria-busy']) return;
		attempted = true;
		const target = firstDetailsProblem(after.missing);
		// which channel this refusal has, asked before the caret is moved rather than after. where
		// the caret is already on the field the press would send it to, `focus()` announces nothing
		// and the region is all that is left; where it moves, the field it lands on carries the
		// sentence and the region saying it too is the same refusal twice.
		//
		// it is a real question rather than a guess at one, because the answer is different for two
		// donors on the same press: a keyboard donor's caret is on the button they pressed, and in
		// Safari on macOS a click focuses no button at all — so a mouse donor's second press finds
		// the caret still on the field the first one left it on.
		if ((target.getRootNode() as Document | ShadowRoot).activeElement === target) {
			unmoved = true;
			// and it is said again rather than written, because the words do not move between two
			// presses refused for the same fields — the reason the Donate handler below gives.
			repeated = true;
		}
		update(now());
		target.focus();
	});

	/**
	 * where a refused press puts the caret on this step.
	 *
	 * the first entry of the set, which ./value.ts orders as the controls are laid out, so the caret
	 * only ever moves forward. the email box is the fallback and is never reached: the guard this
	 * press is refused by is exactly "the set is empty" (`payerFieldsAreGiven` in
	 * ./checkout.machine.ts), so a refusal always names at least one field.
	 */
	function firstDetailsProblem(missing: readonly PayerField[]): HTMLElement {
		return detailsFields.find((entry) => missing.includes(entry.key))?.field ?? emailField;
	}

	// where the anti-abuse challenge draws, and it is last on purpose. the challenge is what stands
	// behind the press rather than a field on the way to it, and most donors never see it — the
	// widget is rendered in the mode that draws nothing at all unless a visitor is actually asked to
	// interact, so a box anywhere else in this column would hold a gap open for something usually
	// absent. `.challenge` in ./styles/layout.css cancels the step's gap for the same reason, which
	// is what makes the empty case cost no space at all.
	//
	// it is on this step rather than on the one whose press spends its token, and the two screens
	// between the two are the reason: a challenge is drawn at the last moment it can be drawn
	// without the donor waiting on it, and from here it has the whole of this step's typing and the
	// review step to finish in. ./element.ts is where the arrival is watched for.
	//
	// it carries no `::part()` name. a host has nothing to style here: what appears inside is drawn
	// by the challenge provider inside its own frame, and ./parts.ts is explicit that a name absent
	// from that vocabulary is a decision rather than an oversight.
	const challenge = make(doc, 'div', { class: 'challenge' });

	const detailsHead = stepHead();
	const detailsStep = make(doc, 'section', { class: 'step step-details', hidden: true }, [
		detailsHead.head,
		emailRow,
		namesGroup,
		...(addressGroup === null ? [] : [addressGroup]),
		consentRow,
		detailsContinue,
		challenge
	]);

	// ── the review step ────────────────────────────────────────────────────────────────────────

	// the provider paints its fields inside its own frame on its own origin. this is the box that
	// frame appears in, and it is empty until ./element.ts opens it — the node the frame is actually
	// mounted into is a light-DOM child of the host, projected in here through a slot, because a
	// provider's script cannot complete a mount inside a shadow root. the rail is the first step's
	// pick, and the box holds that rail's fields or button alone (`FormCheckout.show` in
	// ./element.ts). `tabindex="-1"` so the press that takes the one-time offer can put the caret
	// here: the fields inside are the provider's, in a frame on its own origin, and nothing here can
	// reach one to focus it.
	//
	// a role and a name, because the caret landing on a bare `<div>` announces nothing at all — a
	// generic with no name is where a description goes unread. `group` rather than `region`: a
	// region is a landmark, and this card is inside a page it does not own. `aria-invalid` is
	// deliberately not written here: it is not a global attribute and `group` does not support it,
	// so it would be an attribute that reads as coverage and states nothing. a decline carried back
	// to the box reaches it through `aria-describedby`, which is global (`updatePayment` below).
	//
	// drawn `hidden`, which is the state of a box no provider is being prepared for: two empty rows
	// above the button that spends the money read as a form still loading something. `#openPaymentBox`
	// in ./element.ts un-hides it before it hands a provider the node to paint into, and from then on
	// the box stays in the layout — a provider mounting into a subtree with no box may never draw at
	// all, and `payment.focus()` below is a no-op on a box with no box.
	const payment = make(doc, 'div', {
		part: part('payment'),
		role: 'group',
		'aria-label': PAYMENT_NAME,
		tabindex: -1,
		hidden: true
	});
	const paymentGroup = make(doc, 'div', { class: 'group' }, [payment]);

	// a stock gift, and its program where it has one, listed the way the pledge screens list what was
	// pledged (`stockSummary` in ./connect.ts), in place of the receipt.
	const stockSummary = createPledgeList(doc, 'pledge-summary', 'review-summary');
	stockSummary.set(null);
	// built empty, because the sentence it carries is the rail's own decline, which `updatePayment`
	// below writes.
	const paymentMessage = make(doc, 'p', {
		class: 'message unboxed',
		id: 'payment-problem',
		hidden: true
	});

	// the offer of a one-time gift, standing in place of the payment box and the Donate button while
	// no processor still up takes the repeating gift chosen: the box would be empty and the button
	// refused, and this press is the one thing on the step that moves the gift on. `attention`
	// rather than `message`, for the reason ./styles/parts.css gives at `.attention`.
	const oneTimeOffer = make(doc, 'p', { class: 'attention' });
	const oneTimeButton = make(
		doc,
		'button',
		{ part: part('action'), class: REGISTRY_CLASS.action, type: 'button' },
		['Make it one-time']
	);
	oneTimeButton.addEventListener('click', () => {
		madeOneTime = true;
		now().oneTimeButton.onClick();
		// the first step refuses the amount on the rail the gift moved to, and took the caret (`update`).
		if (now().state.step === 'amount') return;
		// this button is hidden by the press, so the caret goes to the box, or to Donate where the rail
		// draws nothing in the box.
		(paymentGroup.hidden ? submitButton : payment).focus();
	});
	const oneTimeGroup = make(doc, 'div', { class: 'group', hidden: true }, [
		oneTimeOffer,
		oneTimeButton
	]);
	const iraPanel = createIraPanel(doc, () => submitButton.click());

	const submitLabel = make(doc, 'span', { class: 'action-label' });
	const submitButton = make(
		doc,
		'button',
		{ part: part('action', 'submit'), class: REGISTRY_CLASS.action, type: 'button' },
		[submitLabel, spinner(doc)]
	);
	submitButton.addEventListener('pointerdown', () => {
		pressLeavingBox = true;
	});
	submitButton.addEventListener('pointercancel', () => {
		pressLeavingBox = false;
	});
	submitButton.addEventListener('click', () => {
		const pressedOn = now().state.step;
		now().submitButton.onClick();
		answerPress(pressedOn);
	});

	/**
	 * the review step's answer to a press the flow may have refused: Donate's own, or a wallet's or a
	 * fund's button standing in for it (`pressRefused` on the card).
	 */
	function answerPress(pressedOn: State['step']): void {
		const after = now().state;
		// the same rule the Continue button above keeps, on the button that spends the money: the
		// flow refuses a press whose payer it cannot complete, and refusing silently is a button
		// that does nothing. what is missing is named here rather than guessed at by the donor.
		//
		// a refusal is a press that started on this step and left the flow on it. "the step did
		// not change" is not the same test: a second press while the charge is in flight projects
		// as `working` on both sides, and reading that as a refusal marks a card mid-transaction
		// and takes the caret off whatever the donor was looking at. that press is dropped by the
		// flow's shape (`quoting` has no `SUBMIT` handler, ./checkout.machine.ts) and needs no
		// message, because the donor has already been told something is happening. so is a press
		// the flow took and holds on this step for the challenge token (`holding` in
		// ./checkout.machine.ts), which reports itself busy on this control.
		if (pressedOn !== 'give' || after.step !== 'give' || now().submitButton['aria-busy']) return;
		pressed = true;
		// a refused contribution, no amount or one past the cap, is the first thing the press was
		// refused for, so the caret goes to its box, and the region says the refusal and the total
		// without it.
		const refusal = now().contribution?.refusal ?? null;
		if (refusal !== null) {
			contributionSays = `${contributionRefusalWords(refusal, now().contribution?.mostMinor ?? 0, money)} `;
			// said here, so leaving the box with nothing typed since is no news (the box's `blur`).
			contributionTyped = false;
			repeated = true;
			update(now());
			contributionInput.focus();
			return;
		}
		// said on every press rather than on a press that moved the caret: Safari on macOS focuses no
		// button on a click, so a mouse donor's second press finds the caret where the first left it.
		repeated = true;
		// the typed fields were settled on the step before this one and the rail is the first step's
		// pick, so what else a press here is refused for is IRA (QCD)'s custodian, whose box is ours.
		// Enter in that box leaves the caret where it was, so the region says the refusal, on the
		// details Continue's terms above.
		const onCustodian = after.method === 'ira_qcd';
		unmoved = onCustodian && iraPanel.focused();
		update(now());
		if (onCustodian) iraPanel.focus();
	}

	// after the press rather than before it, for the reason `challenge` is last on its own step,
	// and because what it holds is the thing that press is waiting on.
	const heldChallenge = make(doc, 'div', { class: 'challenge' });

	const giveHead = stepHead();
	const giveStep = make(doc, 'section', { class: 'step step-give', hidden: true }, [
		giveHead.head,
		stockSummary.node,
		summary,
		paymentGroup,
		// next to its group, which is as far as the rule that seats it there reaches.
		paymentMessage,
		oneTimeGroup,
		submitButton,
		heldChallenge
	]);

	// ── the takeover screens ───────────────────────────────────────────────────────────────────
	//
	// one section for all of them, patched from the descriptor above. the confirm, the mandate,
	// the verification screens, the resume, success and failure are the same column of elements
	// with different words in them, and building each as its own subtree is how a node from the
	// last screen ends up on the next one.

	// `tabindex="-1"` for the reason the numbered steps' headings carry it: arriving here hides the
	// step that held focus, and a takeover the donor is never taken to is one a screen reader is
	// never told about.
	const takeoverHeading = make(doc, 'h2', { part: part('heading'), tabindex: -1 });
	const takeoverMarks = stepDots(STEP_COUNT);
	const takeoverHead = make(doc, 'header', { class: 'step-head' }, [
		takeoverHeading,
		takeoverMarks
	]);
	const takeoverBody = make(doc, 'p', { class: 'prose', hidden: true });
	const takeoverStopped = make(doc, 'p', { class: 'prose stopped', hidden: true }, [
		PROGRAM_STOPPED.before,
		make(doc, 'a', { href: PROGRAM_STOPPED.href }, [PROGRAM_STOPPED.link]),
		PROGRAM_STOPPED.after
	]);
	// where the receipt block is moved to, so there is one of it rather than a copy per screen.
	// the same node across the two-phase confirm is what makes the receipt the donor authorizes
	// recognisably the one they were shown, with a new total in it where the total changed.
	const receiptSlot = make(doc, 'div', { class: 'receipt-slot', hidden: true });
	const mandateText = make(doc, 'p', { class: 'mandate-text' });
	// scrollable and never a gate on the button. requiring a scroll to the bottom before the
	// control works is a keyboard trap, and what the provider requires is that the wording is
	// displayed beside an affirmative act, which pressing the button is.
	//
	// the tab stop is what a keyboard donor scrolls it with, and a focusable `<div>` is a generic
	// with no name: without the role and the label they land in the block they are being asked to
	// agree to and hear nothing. `group` rather than `region`: a region is a landmark, and this card
	// is inside a page it does not own.
	const mandateWell = make(
		doc,
		'div',
		{
			class: 'mandate',
			role: 'group',
			'aria-label': 'Payment authorization',
			tabindex: 0,
			hidden: true
		},
		[mandateText]
	);
	const deadlineBlock = make(doc, 'p', { class: 'attention', hidden: true });
	// visible text and no live region of its own: the refusal it carries is announced through the
	// card's one region (`announce` on the `failed` screen above), and a sentence that speaks from
	// here as well is the same decline read out twice.
	const failureMessage = make(doc, 'p', { class: 'message unboxed', hidden: true });
	// a Copy's outcome is said on the card's region, again on every press: the words do not change.
	// it is `held` under the heading it was pressed under, because the reading loop patches the
	// card every few seconds.
	const depositBlock = createDepositBlock(doc, (words) => {
		held = { words, on: drawnHeading };
		say(words, true);
	});
	// the pledge's Copy controls say their outcome the way the address block's do, held for the same
	// reason.
	const pledgeBlock = createPledgeBlock(doc, (words) => {
		held = { words, on: drawnHeading };
		say(words, true);
	});
	// directly after the press, for the reason `heldChallenge` is on the review step.
	const toldChallenge = make(doc, 'div', { class: 'challenge' });

	const primaryLabel = make(doc, 'span', { class: 'action-label' });
	const primaryButton = make(
		doc,
		'button',
		{ part: part('action'), class: REGISTRY_CLASS.action, type: 'button', hidden: true },
		[primaryLabel, spinner(doc)]
	);
	const secondaryButton = make(doc, 'button', {
		part: part('action-quiet'),
		type: 'button',
		hidden: true
	});

	/** what the primary takeover control does, which is a different thing on every screen. */
	let onPrimary: (() => void) | null = null;
	primaryButton.addEventListener('click', () => onPrimary?.());
	// `success` is terminal and is given no way out (./checkout.machine.ts), so the second gift is a
	// new card rather than an event. it starts empty: this form is embedded on pages nobody here can
	// see, including shared ones, and a name and email carried onto the next donor's screen is the
	// last donor's. a told pledge's Done is the same door.
	secondaryButton.addEventListener('click', () => restart());

	// the screen's end: a pledge's emailed instructions, the control that starts a new card, or the
	// address screen's line saying where its details were sent. a pledge's thank-you draws the first
	// two, the way out last.
	const secondaryNote = make(doc, 'p', { class: 'aside', hidden: true });
	// a link rather than a press: what it opens is the donor's own mail client, addressed to nobody
	// (`instructionsMailto` in ./pledge.ts). the registry's secondary button, which takes an `<a>`.
	const secondaryLink = make(doc, 'a', {
		part: part('action-quiet'),
		class: SECONDARY_BUTTON,
		hidden: true
	});
	const foot = make(doc, 'div', { class: 'foot', hidden: true }, [
		secondaryLink,
		secondaryButton,
		secondaryNote
	]);

	// the presses read the flow at press time, as the takeover's primary above does.
	const employerAsk = createEmployerAsk(doc, {
		input: (typed) => now().employerField.onChange(typed),
		// the patch the press asks for has been drawn by the time `onClick` returns, so the flags are
		// set after it and spent by a patch of their own, as the details Continue's `unmoved` is.
		send: (unmoved) => {
			now().sendEmployerButton.onClick();
			if (!unmoved) return;
			askSays = true;
			repeated = true;
			update(now());
		},
		skip: () => now().skipEmployerButton.onClick(),
		refused: () => {
			askSays = true;
			repeated = true;
		}
	});

	const takeover = make(doc, 'section', { class: 'step takeover', hidden: true }, [
		takeoverHead,
		takeoverBody,
		takeoverStopped,
		receiptSlot,
		mandateWell,
		deadlineBlock,
		failureMessage,
		depositBlock.root,
		pledgeBlock.root,
		primaryButton,
		toldChallenge,
		employerAsk.root,
		foot
	]);

	// ── the card ───────────────────────────────────────────────────────────────────────────────

	// the padded interior, and the card's only child.
	//
	// a `<form>`, so Enter finishes a text field here the way it does in every other form a donor
	// has ever filled in: the platform's own implicit submission presses the form's default button,
	// which is the first submit button in it in tree order
	// (https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission).
	// `update` below is what keeps exactly one of those on the card at a time, and it is the primary
	// of the screen being shown — every other control this card draws states `type="button"` where
	// it is built, because a `<button>` inside a form with no type stated is a submit button and
	// would take the keystroke instead.
	//
	// it is given no accessible name, which is what keeps it off the accessibility tree as a `form`
	// landmark. this card is dropped into pages with forms of their own, and a second one announced
	// there is a landmark a reader has to step past.
	//
	// `novalidate`, so no field of ours is ever answered by the engine's own bubble — drawn in the
	// browser's language, over a card that says what is wrong in the org's. `required` and `pattern`
	// are still written onto the fields (`updateDetails`), because the sentence a field shows is
	// chosen off the `validity` they produce.
	const body = make(doc, 'form', { class: 'card-body', part: part('body'), novalidate: true }, [
		amountStep,
		detailsStep,
		giveStep,
		takeover
	]);
	// nothing is ever posted from here — the flow is what takes the gift — so the submission is
	// cancelled on every screen, including the ones with no primary to route it to. the event is not
	// composed and stops at the shadow root besides, so a host page's own form is neither told about
	// this one nor submitted by it.
	body.addEventListener('submit', (event) => event.preventDefault());
	// the region the announcements go to is not inside it. it belongs to the element and outlives
	// this card (`createAnnouncer` below), which also keeps it outside whatever carries `aria-busy`
	// while the flow works — a live region under a busy ancestor is one assistive technology is told
	// to hold, and holding it silences exactly the wait it exists to narrate.

	/**
	 * where focus goes when the card changes screen, one per screen.
	 *
	 * keyed by `Screen` rather than by state, so a fifth screen is a type error here rather than a
	 * transition that silently drops focus onto the document body.
	 */
	const headings: Record<Screen, HTMLElement> = {
		amount: amountHead.heading,
		details: detailsHead.heading,
		give: giveHead.heading,
		takeover: takeoverHeading
	};

	// every word on this card is English and `config.locale` never changes one — it reaches `Intl`
	// for the digits and the dates (`formatDate` above, ./money.ts) and no sentence. so the tree
	// declares the language its own strings are written in rather than the host's: dropped into an
	// `<html lang="es">` page, an undeclared shadow tree is a card spoken with Spanish phonetics.
	// never on the host element, whose attributes belong to whoever pasted the snippet.
	// the card is the drawer's bottom-sheet host, which takes exactly two children: the body holding
	// every step, and the sheet's layer (./registry/styles/bottom-sheet-css.usage.md).
	const root = make(
		doc,
		'div',
		{ part: part('card'), class: 'ds-bottom-sheet-host', lang: 'en', 'data-theme': CARD_THEME },
		[body, drawer.sheet]
	);

	// ── the options, built from the first projection ────────────────────────────────────────────

	function buildOptions(
		track: HTMLElement,
		into: { label: HTMLElement; input: HTMLInputElement }[],
		props: GroupProps,
		render: (option: Option, input: HTMLInputElement) => HTMLElement,
		read: (api: DomApi) => GroupProps,
		/**
		 * what pressing an option means beyond the decision it sends, where a group has one.
		 *
		 * a press and not a repaint: `updateOptions` below lights an option by assigning `checked`,
		 * which fires no `change` at all, so nothing here runs on an option the projection chose.
		 */
		onPress?: (option: Option) => void
	): void {
		props.options.forEach((option, index) => {
			const input = make(doc, 'input', {
				type: 'radio',
				name: props.name,
				value: String(option.value)
			});
			input.addEventListener('change', () => {
				if (!input.checked) return;
				onPress?.(option);
				read(now()).options[index]?.onChange();
			});
			const label = render(option, input);
			into.push({ label, input });
			put(doc, track, [label]);
		});
	}

	/**
	 * the tray for the currency the projection names, built again whenever the pill picks another:
	 * each currency suggests its own figures.
	 */
	function buildTiles(api: DomApi): void {
		amountOptions.length = 0;
		otherTile = null;
		amountTiles.replaceChildren();
		// one suggestion is no choice: a tray with one tile and an other tile beside it offers a
		// press that changes nothing, so a form suggesting one amount draws the box alone with that
		// figure (or `open-amount`) already in it, and a form suggesting none draws the box alone and
		// empty unless `open-amount` seeded it. either way the tray is bare — the box stands on the
		// card as every other field does (`.bare` in ./styles/parts.css) — and the box is written
		// from the flow's opening figure (`openingDraft` in ./checkout.machine.ts), falling back to
		// the sole suggestion.
		const tiled = api.amountGroup.options.length > 1;
		amountTiles.classList.toggle('bare', !tiled);
		const sole = api.amountGroup.options[0];
		// written once, into an empty box: `update` below writes it when another currency is picked.
		const initial = api.gift.amountMinor ?? (sole !== undefined ? Number(sole.value) : null);
		if (!tiled && initial !== null && entryInput.value === '') {
			setValue(entryInput, figure(initial));
		}
		if (tiled)
			buildOptions(
				amountTiles,
				amountOptions,
				api.amountGroup,
				(option, input) => {
					const caption = amountLabelIn(config, currency, Number(option.value));
					return make(doc, 'label', { part: part('amount-option') }, [
						input,
						// the offer's own formatting, which is the one figure on this card that drops a zero
						// fraction: `$25` is what the org is suggesting and `$25.00` is what a row states.
						// a currency with no sign is the number alone where the pill over the tray names it.
						make(doc, 'span', {}, [
							(config.currencies.length > 1 ? formatBareOffer : formatOffer)(
								Number(option.value),
								locale,
								currency
							)
						]),
						...(caption === undefined
							? []
							: [make(doc, 'span', { class: 'amount-label' }, [caption])])
					]);
				},
				(next) => next.amountGroup,
				// the amount is one decision, so the press writes its own figure into the box below. the
				// tiles and the box are two views of one number — `AmountDraft` (./value.ts) carries one
				// `amountMinor` and no record of which control set it — and this is the second of them
				// catching up with the first, in the formatting a donor typing that amount would have
				// produced (`formatFigure` in ./money.ts).
				//
				// on the press rather than on the patch, and that is the whole of why it is here: a
				// donor typing a figure a preset already offers lights that preset, which is
				// programmatic and fires no `change` — a box written wherever a preset reads as checked
				// would reformat under them mid-word.
				(option) => {
					otherChosen = false;
					setValue(entryInput, figure(Number(option.value)));
				}
			);
		if (tiled) {
			const input = make(doc, 'input', { type: 'radio', name: api.amountGroup.name, value: '' });
			input.addEventListener('change', () => {
				if (!input.checked) return;
				otherChosen = true;
				// whatever a preset wrote into the box is not what the donor is about to type, and a
				// figure left standing there is a gift the next press would charge.
				setValue(entryInput, '');
				now().amountGroup.onTyped?.(null);
				// repainted here rather than left to the flow: a box already empty sends the flow
				// nothing new, and the entry has to be shown before the caret can land in it.
				update(now());
				if (reachedByPointer) entryInput.focus();
				reachedByPointer = false;
			});
			const label = make(doc, 'label', { part: part('amount-option'), class: 'other' }, [
				input,
				make(doc, 'span', {}, ['Other'])
			]);
			label.addEventListener('pointerdown', () => {
				reachedByPointer = true;
			});
			otherTile = { label, input };
			put(doc, amountTiles, [label]);
		}
		if (
			tiled &&
			otherTile !== null &&
			entryInput.value === '' &&
			api.gift.amountMinor !== null &&
			!api.amountGroup.options.some((option) => option.checked)
		) {
			setValue(entryInput, figure(api.gift.amountMinor));
			otherChosen = true;
		}
		// the entry is the last box on the tray, opened under the other tile (`update` below), so
		// the amount is one decision in one place rather than a row of shortcuts with an escape
		// hatch under it.
		put(doc, amountTiles, [entryTile]);
	}

	/**
	 * the tray's figures a step smaller where the longest would stand within 4px of its tile's edge.
	 *
	 * measured with every figure at the tile's own size and a weight over a chosen one's
	 * (`data-fit='measuring'` in ./styles/parts.css), so the step does not turn on which tile is
	 * chosen. on every patch, on the window changing size and once the document's faces have loaded,
	 * for the reason `placeFigure` above gives.
	 */
	function fitTiles(): void {
		if (amountOptions.length === 0 || amountTiles.offsetParent === null) return;
		if (doc.fonts?.status === 'loading') doc.fonts.ready.then(() => fitTiles());
		amountTiles.setAttribute('data-fit', 'measuring');
		const tight = amountOptions.some(({ label, input }) => {
			const words = input.nextElementSibling;
			return words instanceof HTMLElement && words.offsetWidth > label.clientWidth - 8;
		});
		toggleAttribute(amountTiles, 'data-fit', tight ? 'tight' : null);
	}

	function build(api: DomApi): void {
		// nothing where the cadence is settled: the group is not in the step, so options built into
		// it would be radios in a detached track and `firstAmountProblem` would send a refused press
		// at one.
		if (chooses) {
			buildOptions(
				frequencyTrack,
				frequencyOptions,
				api.frequencyGroup,
				(option, input) =>
					make(doc, 'label', { part: part('frequency-option') }, [
						input,
						make(doc, 'span', {}, [option.label ?? String(option.value)])
					]),
				(next) => next.frequencyGroup
			);
		}

		buildTiles(api);

		// the line holds the pill, which the patch hides where there is nothing to pick: a crypto or
		// stock pick on a form of one currency is what brings it back. the panel's host is inside the
		// card, which its tokens reach it from (./unit-panel.ts).
		put(doc, howMuchLine, [unitName, unitPillButton, unitPanel.host]);
	}

	// ── the patch ──────────────────────────────────────────────────────────────────────────────

	/**
	 * where the chip stood after the last patch, or `null` while nothing has been chosen.
	 *
	 * kept so the next patch can tell a move along a row from a move across a wrap, which is the one
	 * thing the chip may not travel over (`.segment[data-sliding]::before` in ./styles/motion.css).
	 */
	let chipAt: { readonly x: number; readonly y: number } | null = null;

	/**
	 * the chip put where the chosen cadence stands, and told whether it travelled there.
	 *
	 * the geometry is read off the option's own used box rather than computed from a count: the
	 * track flex-wraps, how many cadences it holds is the config's, and how much width it was
	 * given is the host page's. `offsetLeft` and `offsetTop` are measured from the track's padding
	 * edge, which is the same edge the chip is anchored to, so no border width enters the
	 * arithmetic.
	 *
	 * the wrap is read the same way, off `offsetTop` rather than off the cadence count: a chip
	 * crossing rows would travel diagonally over two other options on its way, so that move is
	 * written with the transition off and the chip is simply somewhere else on the next frame.
	 * setting the attribute and the position in one task is what makes that a jump — style is
	 * recomputed once, after both, and the transition is not in force when the value changes.
	 *
	 * the chip is placed on every patch, and on the window changing size — a phone turning, a browser
	 * window dragged — which is the one rewrap this card can hear and the overwhelming majority of
	 * what rewraps a card in the wild. `jump` is what that caller passes: the options moved rather
	 * than the choice, and a chip that travelled to catch up would be reporting a decision the donor
	 * did not make.
	 *
	 * what is left uncovered is a host resizing the card while the window holds still — a sidebar
	 * collapsing, an accordion opening around the embed — where the chip stays as the old layout left
	 * it until the donor's next keystroke patches the card. that hole is measured and accepted rather
	 * than missed. a `ResizeObserver` on the track closes it and may not be used: the track is inside
	 * this card's own container-query container, and observing anything in one makes chromium give up
	 * on settling the frame and report "ResizeObserver loop completed with undelivered notifications"
	 * on the host page's `window.onerror` — with the callback empty and deferred to the next frame
	 * alike, which is measured rather than assumed. this component is a guest in a document it does
	 * not own and does not get to put errors in somebody else's reporting, so a chip briefly out of
	 * place on one class of resize is the cheaper of the two.
	 */
	function placeThumb(jump = false): void {
		const chosen = frequencyOptions.find((option) => option.input.checked)?.label;
		if (chosen === undefined) {
			toggleAttribute(frequencyTrack, 'data-thumb', null);
			toggleAttribute(frequencyTrack, 'data-sliding', null);
			chipAt = null;
			return;
		}
		const x = chosen.offsetLeft;
		const y = chosen.offsetTop;
		// a travel is a move that stays on the row it started on. the first chip of all is not a
		// travel either — there is nowhere it came from — so `chipAt` being null is a jump.
		const travels = !jump && chipAt?.y === y && chipAt.x !== x;
		toggleAttribute(frequencyTrack, 'data-sliding', travels ? '' : null);
		frequencyTrack.style.setProperty('--_thumb-x', `${x}px`);
		frequencyTrack.style.setProperty('--_thumb-y', `${y}px`);
		frequencyTrack.style.setProperty('--_thumb-w', `${chosen.offsetWidth}px`);
		frequencyTrack.style.setProperty('--_thumb-h', `${chosen.offsetHeight}px`);
		toggleAttribute(frequencyTrack, 'data-thumb', '');
		chipAt = { x, y };
	}

	/**
	 * the window changing size, answered on the next paint rather than in the handler: the chip is
	 * placed again, so is a coin amount's estimate (`placeFigure` above), and the tiles are fitted
	 * (`fitTiles` above).
	 *
	 * a `resize` fires at the frame rate of a drag, and the work here reads layout and writes back
	 * into it — done inline that is a forced reflow per event on a page this element does not own.
	 * coalescing to one frame is what keeps a drag to one reflow each, and it is safe in the way a
	 * `ResizeObserver` was not: nothing this writes can resize the window, so there is no loop to
	 * report.
	 *
	 * a track with no layout box is skipped rather than measured. every step but the one on screen is
	 * `display: none`, so a resize while the donor is on a later step would otherwise write zeroes
	 * into the chip's position and hold them until they came back.
	 */
	let repositioning = 0;
	const view = doc.defaultView;
	const rewrapped = (): void => {
		if (view === null || repositioning !== 0 || amountStep.offsetParent === null) return;
		repositioning = view.requestAnimationFrame(() => {
			repositioning = 0;
			if (chooses) placeThumb(true);
			placeFigure();
			fitTiles();
		});
	};
	view?.addEventListener('resize', rewrapped);

	function updateOptions(
		nodes: readonly { label: HTMLElement; input: HTMLInputElement }[],
		props: GroupProps,
		name: 'frequency-option' | 'amount-option',
		invalid: boolean,
		/** whether an option the projection marks is drawn as chosen; the amount group says no while the other tile holds. */
		chosen: (option: Option) => boolean = (option) => option.checked
	): void {
		nodes.forEach((node, index) => {
			const option = props.options[index];
			if (option === undefined) return;
			const checked = chosen(option);
			if (node.input.checked !== checked) node.input.checked = checked;
			toggleAttribute(node.label, 'part', partWhen(name, { selected: checked, invalid }));
		});
	}

	function update(api: DomApi): void {
		current = api;
		if (!painted) cardRoots.add(root.getRootNode());
		const step = visibleStep(api, shown);
		const busy = api.continueButton['aria-busy'];
		const screen =
			step !== 'takeover'
				? BLANK
				: api.state.step === 'failed' && page.programStopped()
					? PROGRAM_STOPPED_SCREEN
					: takeoverFor(api.state, config, money);

		// which way the flow moved, which is the only thing the entry motion reports. a donor must
		// know Back returned them rather than advanced them, and the screens are ordered, so their
		// order is the answer rather than a second record of where the donor has been.
		toggleAttribute(
			root,
			'data-direction',
			SCREENS.indexOf(step) < SCREENS.indexOf(shown) ? 'back' : null
		);
		// and whether it has moved at all. the first screen a donor sees is not a transition from
		// anything, so ./styles/motion.css gates every entry animation on this rather than letting
		// the card arrive with a flourish inside a page that has already finished laying out.
		// a screen change is also where focus has to be put back. hiding a step hides the control the
		// donor pressed, and focus falls to the document body with nothing announced — over three
		// steps that would happen twice per gift, and again on every takeover. the first paint is not
		// a change: a resume boots straight onto a takeover, and an element that grabbed focus while
		// rendering would move the caret on a page it does not own.
		const advanced = painted && step !== shown;
		const shownBefore = shown;
		// one takeover replacing another is no screen change, and it can take the control holding the
		// caret with it: Give and Authorize go to a wait that paints no primary, and the address
		// block leaves with whatever Copy held it. taken back only from inside the takeover, but for a
		// pledge's screens (`caretIsOurs` below) — a resume boots onto one and is replaced by its
		// outcome with the caret still on the host page. the caret is read before the patch hides
		// anything, because a hidden node gives it up
		// (`takes the caret off a control the moment it is hidden` in ./element.browser.spec.ts).
		const within = step === 'takeover' && shownBefore === 'takeover';
		const caretInTakeover = within && holdsCaret(takeover);
		const newHeading = within && screen.heading !== drawnHeading;
		// a saved pledge's press relabelled to Try again under the same heading is the same control,
		// and its refusal is the region's to say (`pledgedScreen` above), as the failed takeover's is.
		const relabelledInPlace = api.state.step === 'pledged';
		// a pledge saved again is news at the top of the screen, over a card's height from the press
		// on a phone, so the caret goes to the heading there and brings it into view.
		const savedAgain = api.state.step === 'pledged' && api.state.resave === 'done';
		// safari focuses no button that is clicked or tapped: the caret goes to the nearest focusable
		// box around the card, such as a page's `<main tabindex="-1">`, or to nothing. a pledge's screen
		// changes on a press in this card alone, so the caret is this card's to place then too.
		const caretIsOurs =
			caretInTakeover ||
			(within && relabelledInPlace && caretAroundCard(takeover.getRootNode() as ShadowRoot));
		const replaced =
			caretIsOurs &&
			(newHeading ||
				(savedAgain && !drawnSavedAgain) ||
				(!relabelledInPlace && (screen.primary?.label ?? null) !== drawnPrimary));
		// a new heading the caret does not arrive on is read by nobody, so the region says it: the
		// caret already on the heading, where focusing it again says nothing, or not this card's to
		// place, where nothing moves it — unless it is in another card on the page, whose donor is
		// busy with that one.
		const retitled =
			newHeading &&
			(caretIsOurs
				? holdsCaret(takeoverHeading)
				: !caretInAnotherCard(takeover.getRootNode() as ShadowRoot));
		const arrived = screen.arrival !== '' && (shownBefore !== 'takeover' || newHeading);
		drawnHeading = screen.heading;
		drawnPrimary = screen.primary?.label ?? null;
		drawnSavedAgain = savedAgain;
		if (step !== shown) moved = true;
		toggleAttribute(root, 'data-moved', moved ? '' : null);
		shown = step;

		setHidden(amountStep, step !== 'amount');
		setHidden(detailsStep, step !== 'details');
		setHidden(giveStep, step !== 'give');
		setHidden(takeover, step !== 'takeover');
		// the one control Enter reaches, and it is the primary of the screen being shown. the
		// default button is the first submit button in the form in tree order whether its step is
		// `hidden` or not, so a control left as one behind the screen would take the keystroke a
		// donor pressed in front of it — the amount step's Continue answering a press made in the
		// email field. `paintTakeover` holds the fourth screen to the same rule. Donate is not one
		// where a control in the payment box is pressed instead: Enter would send the gift past it.
		toggleAttribute(continueButton, 'type', step === 'amount' ? 'submit' : 'button');
		toggleAttribute(detailsContinue, 'type', step === 'details' ? 'submit' : 'button');
		toggleAttribute(
			submitButton,
			'type',
			step === 'give' &&
				!oneTimeOffered(api.state) &&
				limitShown(api) === null &&
				!pressedInBox(api.state)
				? 'submit'
				: 'button'
		);
		// what the marks are offering, patched on every snapshot rather than settled at build: what
		// a donor has completed moves as they type, so a step shut on arrival opens under them
		// without the screen changing. the mark for the step a head belongs to is a `<span>` in that
		// head and appears in no other, so nothing here ever reaches one.
		for (const mark of stepMarks) {
			toggleAttribute(
				mark.node,
				'aria-disabled',
				api.stepButtons[mark.at]?.available === true ? null : 'true'
			);
		}
		// on the interior rather than on the card, and the live region is why: `aria-busy` over a
		// region is an instruction to hold its changes back until the flag clears, and the words for
		// the wait are written into that region in this same patch. marked on the card, which is the
		// announcer's ancestor, the one thing a donor who cannot see the spinner has is silenced by
		// the flag meant to tell them. the interior is also what is actually working — the identity
		// block under it never is.
		//
		// except while a held press waits on the donor solving the challenge drawn beside it: that
		// puzzle is in the interior and is what they must act on now, so the flag stays on the press
		// alone, which is what is waiting.
		const solving =
			(api.state.step === 'give' || api.state.step === 'details') && api.state.solving;
		toggleAttribute(body, 'aria-busy', busy && !solving ? 'true' : null);

		// the told press is busy on its own write, which the flow's working states do not cover.
		paintTakeover(screen, busy || api.toldButton['aria-busy']);
		const custodianWords = custodianProblem(api);
		iraPanel.update(api.custodianField, custodianWords);
		// a press in flight keeps the step on screen, so it keeps the heading the step had.
		if (api.state.step === 'give') {
			const { method } = api.state;
			setText(
				giveHead.heading,
				(method === undefined ? undefined : REVIEW_HEADINGS[method]) ?? REVIEW
			);
		}
		employerAsk.update(screen.employer, {
			value: api.employerField.value,
			busy: api.sendEmployerButton['aria-busy']
		});

		// the press is forgotten on the way off the step, the way `updateDetails` and `updatePayment`
		// below forget theirs: asking is a thing a press does, and returning to a step is not a press.
		// without it a donor refused once carries the mark for the life of the card.
		if (api.state.step !== 'amount') asked = false;
		// an arrival is not a press either, except over an amount the rail the gift was moved to does not
		// take: that amount is what the donor was brought back for, and nothing has told them so.
		const broughtBack =
			advanced &&
			step === 'amount' &&
			missingDecisions(api).some((decision) => decision === 'cents' || decision === 'limit');
		if (broughtBack) asked = true;
		// a press held for the coin's price is a refusal once the price has answered and left the flow on
		// this step. a hold the donor ended with another amount or unit asks nothing. the caret stays
		// where it is, since the donor may have moved on to another box while the price loaded.
		if (heldForPrice && !busy) {
			heldForPrice = false;
			const answered = api.gift.entry?.figure ?? api.gift.entry?.unpriced ?? null;
			if (api.state.step === 'amount' && answered !== null) asked = true;
		}
		// before the refusal is worded, which is in the currency given in.
		if (api.gift.currency.code !== currency.code) {
			currency = api.gift.currency;
			markEntry();
			markContribution();
			buildTiles(api);
			// the box is written again as the new currency writes it. an amount no tile of that currency
			// offers is drawn in the box, chosen, so what Continue charges is what the donor sees; one a
			// tile offers is that tile, lit, and the box closes over it.
			const held = api.gift.amountMinor;
			if (held !== null) {
				setValue(entryInput, figure(held));
				otherChosen =
					otherTile !== null && !api.amountGroup.options.some((option) => option.checked);
			}
		}
		// the amount step reports a missing decision only once a press has asked for one, and then
		// reports every one it is missing rather than the first. a press held for the coin's price is not
		// refused yet, so nothing is reported while it waits, whatever an earlier press asked.
		const missing = asked && !busy ? missingDecisions(api) : [];
		const cents = missing.includes('cents');
		const overLimit = missing.includes('limit') ? api.gift.limit : null;
		const missingAmount = cents || overLimit !== null || missing.includes('amount');
		// the note is one of them, and the same rule governs it: the mark appears on the press that
		// was refused for it, clears on the keystroke that satisfies it, and clears again the moment
		// the donor unticks — which is what takes the decision out of `state.missing` altogether.
		const missingNote = missing.includes('note');
		// a coin's refusal of the amount stands in the same place and weight as the bounds, and gives way
		// to them where both stand: the bounds are the form's own and a figure outside them no coin takes.
		// a coin the account no longer takes is said in the same place, and marks no amount.
		const refusal = api.state.step === 'amount' ? api.state.refusal : undefined;
		const coinRefusal = api.state.step === 'amount' ? api.state.coinRefusal : undefined;
		// a coin amount whose price check failed is said in the same place, with no press asking: the
		// bounds are said only of an amount that priced, so the two never stand together.
		const unpriced = api.state.step === 'amount' ? (api.gift.entry?.unpriced ?? null) : null;
		const amountMoney: MoneyWords | null =
			overLimit !== null
				? limitWords(overLimit, { locale, currency })
				: cents
					? { reason: CENTS_PROBLEM, remedy: null }
					: missingAmount
						? { reason: amountProblem(api.gift.bounds), remedy: null }
						: coinRefusal !== undefined
							? { reason: coinRefusalWords(coinRefusal), remedy: null }
							: unpriced !== null
								? { reason: unpriced, remedy: null }
								: null;
		const amountWords = amountMoney === null ? '' : spokenWords(amountMoney);
		// an amount outside the bounds and a coin's refusal of one are each a refused amount, and mark
		// the tray, the tiles and the entry the same way — or, on a gift in kind, the one box its
		// quantity is typed in, which stands in their place. a quantity not yet decided marks that box
		// too, with no sentence of its own: no copy names a missing quantity (`AmountDecision` in
		// ./value.ts); a coin amount whose price check failed carries the sentence above instead.
		const amountRefused = missingAmount || missing.includes('quantity') || refusal !== undefined;
		const inKind = api.gift.entry !== null;
		const tilesRefused = amountRefused && !inKind;
		amountMessage.set(amountMoney);
		// a coin no longer taken and a price check that failed mark no box until Continue is pressed,
		// so until then the words are red.
		amountMessage.node.classList.toggle('unboxed', !amountRefused);
		setHidden(noteMessage, !missingNote);
		toggleAttribute(amountGroup, 'aria-describedby', amountWords === '' ? null : 'amount-problem');
		// and the box holding the figure is described by it too, which is where a refusal sends the caret.
		// the free entry is also described while a missing or out-of-range amount is marked, because
		// it carries `aria-invalid` then, and a state with no description says wrong without saying how.
		for (const control of amountOptions.map((option) => option.input)) {
			toggleAttribute(
				control,
				'aria-describedby',
				(refusal === undefined && !cents && overLimit === null) || inKind ? null : 'amount-problem'
			);
		}
		toggleAttribute(entryInput, 'aria-describedby', tilesRefused ? 'amount-problem' : null);
		// the box is described by its estimate in words while one is drawn, and by the refusal beside
		// it; a bound refuses an amount that priced, so the two can stand together.
		const quantityWords = [
			...((api.gift.entry?.description ?? null) === null ? [] : ['quantity-estimate']),
			...(inKind && amountWords !== '' ? ['amount-problem'] : [])
		].join(' ');
		toggleAttribute(quantityInput, 'aria-describedby', quantityWords === '' ? null : quantityWords);
		toggleAttribute(quantityInput, 'aria-invalid', inKind && amountRefused ? 'true' : null);
		// a coin the account no longer takes is fixed on the pill, where its arrival puts the caret.
		toggleAttribute(
			unitPillButton,
			'aria-describedby',
			coinRefusal?.code === 'coin_not_accepted' && amountWords !== '' ? 'amount-problem' : null
		);
		toggleAttribute(
			quantityTile,
			'part',
			partWhen('amount-input', { invalid: inKind && amountRefused })
		);
		// beside the part token rather than instead of it: the token is what a host's stylesheet
		// paints, and this is what a screen reader is told, so a donor who cannot see the edge is
		// not left with the sentence alone. it is written only where the role supports it — the free
		// entry's text box — because an `aria-invalid` on a role that does not take it is an
		// attribute nobody is read, and the amount group's own role is the one a fieldset already
		// has.
		toggleAttribute(entryInput, 'aria-invalid', tilesRefused ? 'true' : null);
		// the note takes all three, the way a give-step field does: it is a single control with a
		// role that supports the state and a sentence of its own to be described by.
		toggleAttribute(noteField, 'part', partWhen('field', { invalid: missingNote }));
		toggleAttribute(noteField, 'aria-invalid', missingNote ? 'true' : null);
		toggleAttribute(noteField, 'aria-describedby', missingNote ? 'note-problem' : null);

		// never invalid: a cadence is chosen from the first paint and cannot be taken back, so this
		// group has no refused state to draw.
		updateOptions(frequencyOptions, api.frequencyGroup, 'frequency-option', false);
		// a cadence the picked rail is not taken at says why in its own name, with no note under the
		// track.
		frequencyOptions.forEach(({ input }, index) => {
			const option = api.frequencyGroup.options[index];
			const unavailable = option?.unavailable === true;
			const name =
				option === undefined ? null : (api.gift.cadenceNames[option.value as Frequency] ?? null);
			toggleAttribute(input, 'aria-disabled', unavailable ? 'true' : null);
			toggleAttribute(input, 'aria-label', unavailable ? name : null);
		});
		setText(amountLabel, api.gift.label);
		updateUnitPill(api.gift.pill);
		updateUnitPanel(api.giftSelect as UnitSelectProps);
		updateUnitEntry(api);
		updateContinue(api);
		// the unit panel too: a held press leaves the step with no press outside the panel to close it.
		if (step !== 'amount') {
			drawer.close();
			shutUnitPanel();
		}
		if (step !== 'details') countryCombobox?.close();
		// a figure the flow holds that no preset equals is the other way already taken — a resume,
		// or a donor coming back to this step — so the box holding it is not closed over it.
		const typed = parseMinor(entryInput.value, locale, currency) !== null;
		const presetMatch = api.amountGroup.options.some((option) => option.checked);
		if (otherTile !== null && typed && !presetMatch) otherChosen = true;
		const otherHolds = otherTile !== null && otherChosen;
		updateOptions(
			amountOptions,
			api.amountGroup,
			'amount-option',
			tilesRefused,
			(option) => option.checked && !otherHolds
		);
		if (otherTile !== null) {
			if (otherTile.input.checked !== otherHolds) otherTile.input.checked = otherHolds;
			toggleAttribute(
				otherTile.label,
				'part',
				partWhen('amount-option', { selected: otherHolds, invalid: tilesRefused })
			);
		}
		// after the options are marked, because the chip is placed off the box the chosen one was
		// laid out in and the token that says which one it is has just been written.
		if (chooses) placeThumb();
		fitTiles();

		// the free entry is shown while the other tile holds, and always where there is no other
		// tile; it reads as chosen when it holds the amount, which on a tray with tiles is the other
		// tile's say and on a box standing alone is whether a figure is in it.
		setHidden(entryTile, otherTile !== null && !otherChosen);
		toggleAttribute(
			entryTile,
			'part',
			partWhen('amount-input', {
				selected: typed && (otherTile === null || otherHolds),
				invalid: tilesRefused
			})
		);

		// the disclosure is the flow's, so the box and the row it opens are both patched from the
		// projection. a donor who went on to a later step and came back finds the note they asked
		// for still open, holding what they had written.
		const noteAsked = api.noteToggle.pressed === true;
		if (noteToggle.checked !== noteAsked) noteToggle.checked = noteAsked;
		setHidden(noteBody, !noteAsked);
		const noteShown = api.notePublicToggle.pressed === true;
		const noteAnonymous = api.noteAnonymousToggle.pressed === true;
		if (notePublicToggle.checked !== noteShown) notePublicToggle.checked = noteShown;
		if (noteAnonymousToggle.checked !== noteAnonymous) noteAnonymousToggle.checked = noteAnonymous;
		setText(notePublicHint, noteAnonymous ? notePublicHintAnonymous : notePublicHintNamed);
		// each row inserted or removed on its own rather than the pair replaced: a node detached and
		// reattached loses focus, and the box a donor just pressed has it.
		presentIn(noteConsent, notePublicRow, noteAsked, 'prepend');
		presentIn(noteConsent, noteAnonymousRow, noteShown, 'append');

		// the second disclosure on this step, patched from the projection exactly as the first is.
		const tributeAsked = api.tributeToggle.pressed === true;
		if (tributeToggle.checked !== tributeAsked) tributeToggle.checked = tributeAsked;
		setHidden(tributeBody, !tributeAsked);
		updateTribute(api, missing);

		setValue(noteField, api.noteField.value);
		// never invalid, for the tribute select's reason: it rests on an answer and a donor cannot
		// empty it, so there is no state here for a mark to report.
		//
		// the causes come off the projection for the reason the kind's options below do: which causes
		// a form offers is the configuration's answer, and a list read out of `config` here would be
		// that answer derived a second time on a page nobody here can reach.
		if (choosesProgram) {
			programSelect.update(api.programSelect);
			setHidden(programField, page.holdsProgram());
		}
		setValue(emailField, api.emailField.value);
		setValue(firstNameField, api.firstNameField.value);
		setValue(lastNameField, api.lastNameField.value);
		updateAddressFields(api);
		if (consentToggle.checked !== (api.consentToggle.pressed ?? false)) {
			consentToggle.checked = api.consentToggle.pressed ?? false;
		}

		// after the values above, because the sentence a field shows is chosen off the value the
		// control is holding at the time it is read.
		const missingFields = updateDetails(api);
		updatePayment(api);
		const offerArrived = updateOneTimeOffer(api);
		const movedTo = movedRail(api.state);
		updateStockSummary(api.state);
		placePayment(api.state);
		// what a numbered step was refused for, said out loud, and one sentence however many steps
		// there are: the three are mutually exclusive, because a press is refused on the step it was
		// made on. every missing decision at once, for the reason `missingDecisions` above gives
		// about naming them one press at a time.
		//
		// the amount step's two hang off a `<fieldset>` and the refused press puts the caret on a
		// radio inside one — a group's description is not reliably announced from a descendant, so
		// that refusal is on this channel however the press was made. the details step's are on the
		// fields themselves and a field announces itself on arrival, so its sentence is said only
		// for the press that moved no caret and had no other channel — `unmoved`, decided by the
		// press rather than by this patch.
		//
		// the note is not among them: its sentence is on the control itself, and the caret lands
		// there where it is the decision the press was refused for. a copy here would be twice.
		//
		// the details step's is among the `News` below rather than here: the amount step's is said by
		// every patch while a decision is missing, and that one only by the press that moved no caret.
		//
		// a failed price check stands on this channel too, under the box like the bounds, for as long as
		// it is drawn there.
		const askedFor = missingAmount || amountWords === unpriced ? amountWords : '';

		for (const node of [continueButton, detailsContinue]) {
			toggleAttribute(node, 'aria-busy', busy ? 'true' : null);
			toggleAttribute(node, 'part', partWhen('action', { busy }));
		}
		toggleAttribute(submitButton, 'aria-busy', busy ? 'true' : null);
		toggleAttribute(submitButton, 'part', partWhen('action', { submit: true, busy }));

		// `aria-live` overrides what the tag's own `role="status"` sets, so this turns the region off
		// for exactly the correction screen: the announcer states both figures there — "It is now X,
		// not Y" — and a total speaking under that sentence is the new figure read out twice, to the
		// donor who has just been told it moved.
		toggleAttribute(totalFigure, 'aria-live', api.state.step === 'confirm' ? 'off' : null);

		const totalWords = updateSummary(api, screen);
		const limit = limitShown(api);
		const limitArrived = limit !== null && !limitDrawn;
		limitDrawn = limit !== null;

		// after the receipt rather than before it, because one of the sentences below is the receipt's
		// own total and a figure said out loud before it is written is a figure from the patch before.
		//
		// the takeover's own words first: a screen that has taken the whole card is not one a numbered
		// step is still asking anything on. a step's refusal stands ahead of the fee decision because
		// it is a thing the donor has been asked for and has not done: a sentence written over it is
		// the ask disappearing, and the next patch to write it back would announce it again with
		// nobody having pressed anything.
		//
		// then the fee decision, which is the one press on this card that changes the money without
		// moving the caret or the screen — a donor watching the control they just pressed is the donor
		// least likely to see the figure that moved.
		//
		// the retitled heading last: a screen's own sentence and the wait's both say more than its
		// heading does. it, a Copy's outcome and every `News` are `held` past the patch that said them.
		const standing = screen.announce !== '' ? screen.announce : askedFor;
		const askRefusal = screen.employer?.refusal ?? '';
		const news: News | null =
			unmoved && missingFields !== ''
				? { words: missingFields, restating: 'fields' }
				: askSays && askRefusal !== ''
					? { words: askRefusal, restating: 'ask' }
					: arrived
						? { words: screen.arrival }
						: offerArrived !== ''
							? { words: offerArrived }
							: madeOneTime
								? { words: MADE_ONE_TIME }
								: movedTo !== '' && limit === null
									? { words: movedTo }
									: flipped
										? { words: totalWords, restating: 'total' }
										: contributionSays !== null
											? {
													words: `${contributionSays}${totalWords}`,
													restating: 'total',
													restated: totalWords
												}
											: limitArrived
												? { words: spokenWords(limit), restating: 'total', restated: totalWords }
												: unmoved && custodianWords !== ''
													? { words: custodianWords, restating: 'custodian' }
													: null;
		// nothing is worked on while a held press waits on the donor solving the puzzle.
		const spoken =
			standing !== ''
				? standing
				: news !== null
					? news.words
					: busy && !solving
						? workingWords(api.state)
						: '';
		const heading = headings[step].textContent ?? '';
		const restated = {
			total: totalWords,
			fields: missingFields,
			custodian: custodianWords,
			ask: askRefusal
		};
		// a press asking for a repeat re-says only what it chose. a sentence kept from before it is
		// spent here: said again beside the refusal the press put somewhere else — the custodian
		// box's — it is old news read out as the press's answer.
		if (standing === '' && news !== null) held = { ...news, on: heading };
		else if (spoken !== '' || repeated) held = null;
		else if (retitled) held = { words: `${screen.heading}.`, on: heading };
		else if (
			held?.on !== heading ||
			(held.restating !== undefined && restated[held.restating] !== (held.restated ?? held.words))
		) {
			held = null;
		}
		say(spoken !== '' ? spoken : (held?.words ?? ''), repeated);
		repeated = false;
		unmoved = false;
		askSays = false;
		flipped = false;
		madeOneTime = false;
		contributionSays = null;

		// last, and after the step it lands in has been un-hidden: a heading inside a `hidden`
		// subtree is not focusable, and a caret that failed to land is the defect this exists for.
		// three arrivals put the caret somewhere other than the heading, each on the control that fixes
		// what the donor arrived about: a refusal of the amount on the box holding the figure, a coin
		// the account no longer takes on the unit pill, and a refusal of the custodian on the IRA (QCD)
		// panel's box.
		const refusedAmount =
			broughtBack || (api.state.step === 'amount' && api.state.refusal !== undefined);
		const refusedCoin =
			api.state.step === 'amount' && api.state.coinRefusal?.code === 'coin_not_accepted';
		// the custodian a save named, refused by the endpoint: the donor is back on this step from the
		// wait, and the box that fixes it is where the caret goes.
		const backToCustodian =
			api.state.step === 'give' && api.state.custodianRefused && stepBefore === 'working';
		stepBefore = api.state.step;
		if (advanced && refusedCoin) unitPillButton.focus();
		else if (backToCustodian) iraPanel.focus();
		else if (advanced && refusedAmount) figureControl().focus();
		else if (advanced || replaced) headings[step].focus();
		painted = true;
	}

	/**
	 * the details step's fields, and what the flow could not accept about them.
	 *
	 * which field is marked is the flow's answer, off `state.missing`, and never the control's.
	 * the engine is asked one question — `validity`, for which of the rules the value broke — and
	 * that only chooses the words. the rules themselves are set from the projection rather than
	 * typed in above: ./connect.ts is where a field is declared required and what its pattern is,
	 * and this is where that reaches the control. nothing here calls `reportValidity()`, whose
	 * bubble is drawn by the browser in the browser's language and cannot be styled at all.
	 *
	 * silent until a press has asked. the edge and the sentence appear together on the Continue that
	 * was refused, and each clears the moment its own field is fixed. the edge is the `invalid`
	 * part token written below and nothing else selects it: ./styles/parts.css paints from that
	 * token alone, so what is red on the card is what this function called missing.
	 *
	 * one refusal, one channel, and this returns the words for the channel that is not the caret:
	 * every sentence the press was refused for, as the card shows it, joined. each field carries its own by `aria-describedby` and announces it on arrival, so a
	 * press that moves the caret has said the refusal already — and `update` above puts these words
	 * on the region only for a press that moved no caret, which is the press with nothing else to
	 * say them. the Continue handler is
	 * where the two are told apart, because only the press knows where the caret was.
	 *
	 * the amount step's `askedFor` is the same sentence built the same way and is said on every
	 * press, because there the caret lands on a radio inside a `<fieldset>` and a group's
	 * description is not reliably announced from a descendant.
	 */
	/**
	 * the tribute's five boxes: what they hold, the rules they carry, and what the flow could not
	 * accept about them.
	 *
	 * `missing` is the set the step is already reporting rather than a second reading of it, so the
	 * gating this block inherits is the step's own: it is `[]` until a press has asked, which is
	 * what keeps a donor who has just opened the disclosure from being scolded for not having typed
	 * yet. the marks then clear on the keystroke that satisfies them, and clear again the moment the
	 * disclosure is closed — closing takes every one of these decisions out of the set.
	 *
	 * the caps on the name and email boxes are set from the projection rather than typed in here,
	 * the way `updateDetails` below sets `required` and `pattern`: ./connect.ts is where a box's
	 * cap is declared and this is where it reaches the control. they are the endpoint's own numbers
	 * (`MAX_TRIBUTE_NAME`/`MAX_TRIBUTE_EMAIL` in ./value.ts), so a paste is truncated where it
	 * happens instead of refused after the donor has moved on. the fifth box,
	 * `#tribute-notify-message`, omits `maxlength` so a paste past `MAX_TRIBUTE_MESSAGE` stays intact
	 * and is reported by the counter and error instead of truncated silently.
	 *
	 * the sentences are not joined onto the live region, for the reason the note's is not: each is
	 * on the control it is about and the caret lands there where it is what the press was refused
	 * for, so a copy on the region would be the same refusal said twice.
	 */
	function updateTribute(api: DomApi, missing: readonly AmountDecision[]): void {
		const props: readonly FieldProps[] = [
			api.tributeHonoreeField,
			api.tributeNotifyNameField,
			api.tributeNotifyEmailField
		];
		tributeBoxes.forEach((entry, index) => {
			const field = props[index];
			if (field === undefined) return;
			toggleAttribute(
				entry.field,
				'maxlength',
				field.maxLength === undefined ? null : String(field.maxLength)
			);
			setValue(entry.field, field.value);

			const wrong = missing.includes(entry.key);
			if (wrong && entry.malformed !== undefined) {
				setText(entry.message, field.value.trim() === '' ? entry.sentence : entry.malformed);
			}
			setHidden(entry.message, !wrong);
			toggleAttribute(entry.field, 'part', partWhen('field', { invalid: wrong }));
			toggleAttribute(entry.field, 'aria-invalid', wrong ? 'true' : null);
			toggleAttribute(entry.field, 'aria-describedby', wrong ? entry.problemId : null);
			toggleAttribute(entry.field, 'aria-errormessage', wrong ? entry.problemId : null);
		});

		// the select is never invalid: it holds one of two options at rest and a donor cannot empty
		// it, so there is no state for a mark to report.
		//
		// the kind's options, off the projection like every other set of choices on this card. the
		// vocabulary is fixed and this file could have spelled it out, which is exactly what the
		// header refuses: a list typed here is the same answer derived twice, and the second copy is
		// the one on a page nobody here can reach.
		tributeKindSelect.update(api.tributeKindSelect);

		const messageField = api.tributeNotifyMessageField;
		setValue(tributeNotifyMessageField, messageField.value);
		const used = normalizeLines(messageField.value).length;
		const band = messageBandOf(used);
		const over = used - MAX_TRIBUTE_MESSAGE;
		const messageWrong = over > 0;
		setText(
			tributeNotifyMessageCount,
			`${used.toLocaleString('en-US')} of ${MAX_TRIBUTE_MESSAGE.toLocaleString('en-US')}`
		);
		toggleAttribute(tributeNotifyMessageCount, 'data-state', band === 'ok' ? null : band);
		setText(
			tributeNotifyMessageProblem,
			over > 0 ? `${over} ${over === 1 ? 'character' : 'characters'} over the limit` : ''
		);
		toggleAttribute(
			tributeNotifyMessageField,
			'part',
			partWhen('field', { invalid: messageWrong })
		);
		toggleAttribute(tributeNotifyMessageField, 'aria-invalid', messageWrong ? 'true' : null);
		toggleAttribute(
			tributeNotifyMessageField,
			'aria-describedby',
			messageWrong ? 'tribute-notify-message-problem' : null
		);
		toggleAttribute(
			tributeNotifyMessageField,
			'aria-errormessage',
			messageWrong ? 'tribute-notify-message-problem' : null
		);

		// the notify fields, open on the donor's press or on a gift that already carries any notify value.
		const asked =
			notifyAsked ||
			api.tributeNotifyNameField.value.trim() !== '' ||
			api.tributeNotifyEmailField.value.trim() !== '' ||
			messageField.value.trim() !== '' ||
			over > 0;
		if (!asked) {
			clearNotifyMessageTimer();
			notifyMessageBand = 'ok';
			notifyMessageLength = 0;
			setText(tributeNotifyMessageStatus, '');
		} else if (used !== notifyMessageLength) {
			notifyMessageLength = used;
			clearNotifyMessageTimer();
			if (band !== notifyMessageBand) {
				notifyMessageTimer = doc.defaultView?.setTimeout(() => {
					notifyMessageTimer = undefined;
					notifyMessageBand = band;
					const left = MAX_TRIBUTE_MESSAGE - used;
					setText(
						tributeNotifyMessageStatus,
						band === 'over'
							? `${over} ${over === 1 ? 'character' : 'characters'} over the limit`
							: band === 'near'
								? left === 0
									? 'Character limit reached'
									: `${left} ${left === 1 ? 'character' : 'characters'} left`
								: 'Within the limit'
					);
				}, 1000);
			}
		}
		setHidden(tributeNotifyRow, !asked);
		if (tributeNotifyOpen.getAttribute('aria-expanded') !== String(asked)) {
			tributeNotifyOpen.replaceChildren(
				glyph(doc, asked ? 'minus' : 'plus', 'notify-glyph'),
				NOTIFY
			);
			tributeNotifyOpen.setAttribute('aria-expanded', String(asked));
		}
	}

	function updateDetails(api: DomApi): string {
		toggleAttribute(emailField, 'required', api.emailField.required === true ? '' : null);
		toggleAttribute(firstNameField, 'required', api.firstNameField.required === true ? '' : null);
		toggleAttribute(lastNameField, 'required', api.lastNameField.required === true ? '' : null);
		toggleAttribute(firstNameField, 'pattern', api.firstNameField.pattern ?? null);
		toggleAttribute(lastNameField, 'pattern', api.lastNameField.pattern ?? null);

		// the press is forgotten on the way off the step, so a donor who was refused, went Back and
		// came round again meets the card they left rather than the marks from last time. asking is
		// a thing a press does, and returning to a step is not a press.
		if (api.state.step !== 'details') {
			attempted = false;
			typedInto.clear();
			left.clear();
		}
		const asking = api.state.step === 'details' ? api.state : null;

		const said: string[] = [];
		for (const entry of detailsFields) {
			const wrong =
				(attempted || left.has(entry.key)) && (asking?.missing.includes(entry.key) ?? false);
			const words = wrong ? entry.wording(entry.field.validity) : '';
			setText(entry.message, words);
			setHidden(entry.message, !wrong);
			toggleAttribute(entry.field, 'part', partWhen('field', { invalid: wrong }));
			toggleAttribute(entry.field, 'aria-invalid', wrong ? 'true' : null);
			toggleAttribute(entry.field, 'aria-describedby', wrong ? entry.problemId : null);
			toggleAttribute(entry.field, 'aria-errormessage', wrong ? entry.problemId : null);
			if (words !== '') said.push(words);
		}
		// in the order the fields are asked in, which is the order they are laid out in and the order
		// the caret walks them — `detailsFields` is filled as the rows are built. a semicolon between
		// them because each already holds a colon, and a comma would run one field into the next.
		return said.join('; ');
	}

	/**
	 * what the payment box says about itself: the reason a rail gave for the gift that was already
	 * tried, carried back to the step a Try again lands on (`carryDecline` below). nothing on this
	 * step was pressed to earn it, and the press that did is on a screen the donor has already left.
	 *
	 * no press on this step is refused here for the rail: it is the first step's pick, which the form
	 * takes, and a press on one that does not take the gift goes to the failure screen
	 * (`railIsRuledOut` in ./checkout.machine.ts). the fields it was settled with are the step
	 * before's. an IRA (QCD) press refused for its custodian is said under that box instead
	 * (`custodianProblem` below).
	 *
	 * a press is forgotten on the way off the step, which is what `custodianProblem` reads.
	 */
	function updatePayment(api: DomApi): void {
		const { state } = api;
		if (state.step !== 'give') pressed = false;
		// a coin gift's review step draws no box (`coinReviewOf` above), so it has nothing to say here.
		const boxed = state.step === 'give' && state.coinReview === undefined;
		carryDecline(state);
		// written only on the step this box is on. the node is inside the review step and every
		// other screen hides that step, so a sentence written here off it is one kept quiet by the
		// layout rather than by this function — and the next thing to un-hide a step for a reason of
		// its own would put a decline on a screen that has nothing to do with it.
		const words = boxed && limitShown(api) === null ? declined : '';
		setText(paymentMessage, words);
		setHidden(paymentMessage, words === '');
		toggleAttribute(payment, 'aria-describedby', words === '' ? null : 'payment-problem');
	}

	/**
	 * what the custodian box says under itself: nothing until a press on the IRA (QCD) rail was
	 * refused for it, on the terms `updatePayment` above keeps, or until the endpoint refused the
	 * custodian a save named. it clears on the keystroke that names one.
	 */
	function custodianProblem(api: DomApi): string {
		const { state } = api;
		if (state.step !== 'give' || state.method !== 'ira_qcd') return '';
		return (pressed && state.custodianMissing) || state.custodianRefused ? CUSTODIAN_PROBLEM : '';
	}

	/** a stock gift's list on the review step, standing in the receipt's place there and nowhere else. */
	function updateStockSummary(state: State): void {
		const rows = state.step === 'give' || state.step === 'working' ? state.stockSummary : undefined;
		stockSummary.set(rows ?? null);
		setHidden(summary, rows !== undefined);
	}

	/**
	 * the payment box in the review step, or on the correction screen of a wallet's gift in place of
	 * its Give: a wallet's sheet is opened by the processor's own button alone, so that button is
	 * the press that confirms the corrected total (./embed/wallet-button.ts). the box is moved rather
	 * than copied, as the receipt is, and the slot inside it carries the provider's nodes with it.
	 */
	function placePayment(state: State): void {
		const onCorrection = state.step === 'confirm' && isWalletMethod(state.method);
		if (onCorrection) {
			setHidden(primaryButton, true);
			if (payment.parentElement !== takeover) takeover.insertBefore(payment, primaryButton);
		} else if (payment.parentElement !== paymentGroup) paymentGroup.append(payment);
	}

	/**
	 * the offer of a one-time gift, standing in place of the payment box and the Donate button while
	 * the flow makes it (`oneTimeInstead` in ./connect.ts), and its words where it has just appeared.
	 * the box and Donate also stand down for the rails that draw nothing in the box or press there
	 * (`NOTHING_IN_BOX`, `PRESSED_IN_BOX`), and while the total is past what the rail takes
	 * (`limitShown` below), as nothing can be charged at it.
	 *
	 * appearing is said on the region: it arrives whenever the processors fail, which is as likely to
	 * be while the donor is reading the step as on the way into it, and nothing moves the caret to it.
	 *
	 * a caret on Donate goes to the box where the gift moves to a rail pressed there.
	 */
	function updateOneTimeOffer(api: DomApi): string {
		const { state } = api;
		const offered = oneTimeOffered(state);
		const words = offered ? oneTimeOfferWords(oneTimeFrequency(state)) : '';
		setText(oneTimeOffer, words);
		setHidden(oneTimeGroup, !offered);
		const limited = limitShown(api) !== null;
		const rail = pickedRail(state);
		setHidden(
			paymentGroup,
			offered ||
				limited ||
				coinReviewOf(state) !== undefined ||
				(rail !== undefined && NOTHING_IN_BOX.includes(rail))
		);
		const caretToBox = !offered && !limited && pressedInBox(state) && holdsCaret(submitButton);
		setHidden(submitButton, offered || limited || pressedInBox(state));
		if (caretToBox) payment.focus();
		const arrived = offered && !offerDrawn;
		offerDrawn = offered;
		return arrived ? words : '';
	}

	/**
	 * what the review step says where it stands on another rail than it last did, or nothing. a
	 * processor ruling the rail out moves it there, on the step or behind a press made on it. so does a
	 * gift made one-time, whose own words `update` says instead (`MADE_ONE_TIME`). nothing is said of a
	 * rail that does not take the gift either, which is no way to pay it. where the total is past the
	 * rail's limit, `update` says the limit instead (`limitShown` below).
	 */
	function movedRail(state: State): string {
		if (state.step === 'amount' || state.step === 'details') stoodOn = undefined;
		if (state.step !== 'give') return '';
		const before = stoodOn;
		stoodOn = state.pickedMethod;
		if (before === undefined || stoodOn === undefined || before === stoodOn) return '';
		return state.railTakesGift ? movedWords(before, stoodOn) : '';
	}

	/**
	 * the reason a rail refused, taken off the takeover and kept for the step the retry lands on.
	 *
	 * kept here because the flow does not keep it: `RETRY` targets a step and the entry to that step
	 * clears the failure it was retried from (`beginAttempt` in ./checkout.machine.ts), which is the
	 * right thing for a flow about to mint a second intent and the wrong thing for a donor who has
	 * just pressed Try again. without this they land at the payment box with nothing on the card
	 * saying the card was refused, and the press reads as having done nothing.
	 *
	 * only a rail's refusal is taken. every other way into `failed` is a quote that could not be
	 * minted, a payment surface that never drew, a challenge that could not be shown or a
	 * port that did not answer — none of them a statement about the card the donor entered, and all
	 * of them read as one beside the payment fields, over a box retyping cannot fix. `refusedByRail`
	 * (./connect.ts) is what says which, and the words cannot: a rejected quote arrives carrying a
	 * bare sentence and no `fix`, which is the shape a decline arrives in too.
	 *
	 * only the review step shows it. `RETRY` can land on either of the earlier steps as well
	 * (`failed` in ./checkout.machine.ts), and there the decision the donor is being asked for is a
	 * frequency or an email rather than the details a rail turned down.
	 *
	 * it is dropped on the way off the step, which is what keeps it off every screen after: the
	 * takeover is patched from a descriptor with no node conditional on the screen being painted
	 * (`paintTakeover` below) precisely so a failure cannot survive onto the thank-you, and a
	 * sentence held on the review step under it would be the same defect one node along.
	 *
	 * it is dropped too where the step stands on another rail than the one that refused, which is a gift
	 * moved off a rail the processor ruled out: nobody has tried the one it is on now.
	 *
	 * what else can move here is `payable`, whether the provider's own fields can charge as they stand.
	 * that is read from a frame on the provider's own origin, so fields emptied or refilled to a state
	 * that flips it clear the sentence, and a donor whose fields stay chargeable keeps it until they
	 * press.
	 */
	function carryDecline(state: State): void {
		if (state.step === 'failed') {
			declined = state.refusedByRail === true ? state.message : '';
			declinedOn = null;
			declinedBy = state.method;
			return;
		}
		if (state.step !== 'give') {
			declined = '';
			declinedOn = null;
			return;
		}
		if (declinedBy !== undefined && state.method !== declinedBy) declined = '';
		if (declinedOn === null) declinedOn = state.payable;
		else if (state.payable !== declinedOn) declined = '';
	}

	/**
	 * the takeover, patched from its descriptor.
	 *
	 * total over the record rather than over the state, so every node is written on every screen —
	 * the failure message from a declined card cannot survive onto the success screen because
	 * nothing here is conditional on which screen is being painted.
	 */
	function paintTakeover(screen: Takeover, busy: boolean): void {
		setText(takeoverHeading, screen.heading);
		setHidden(takeoverHead, screen.heading === '');
		setHidden(takeoverMarks, !screen.marks);
		setText(takeoverBody, screen.body);
		setHidden(takeoverBody, screen.body === '');
		setHidden(takeoverStopped, !screen.programStopped);
		setText(mandateText, screen.mandate);
		setHidden(mandateWell, screen.mandate === '');
		setText(deadlineBlock, screen.deadline);
		setHidden(deadlineBlock, screen.deadline === '');
		setText(failureMessage, screen.failure);
		setHidden(failureMessage, screen.failure === '');
		depositBlock.update(screen.deposit);

		// the receipt is moved rather than copied. one node from the review step through a correction
		// and on into whatever the donor leaves on is what makes the receipt being authorized
		// recognisably the one just seen — a second block rendered from the same numbers would not be.
		const wanted = screen.receipt !== 'none' && receiptWritten;
		setHidden(receiptSlot, !wanted);
		const home = wanted ? receiptSlot : giveStep;
		if (summary.parentElement !== home) {
			// back where the step first drew it: directly over the payment box.
			if (home === giveStep) giveStep.insertBefore(summary, paymentGroup);
			else put(doc, home, [summary]);
		}

		setText(primaryLabel, screen.primary?.label ?? '');
		setHidden(primaryButton, screen.primary === null);
		// Enter reaches this control only where the screen says the press submits the gift. the two
		// recovery screens' primaries start a gift over rather than send one, and a keystroke that
		// pressed one of those would restart a donor who was reading the refusal.
		toggleAttribute(primaryButton, 'type', screen.primary?.submit === true ? 'submit' : 'button');
		toggleAttribute(primaryButton, 'aria-busy', busy ? 'true' : null);
		toggleAttribute(
			primaryButton,
			'part',
			partWhen('action', { submit: screen.primary?.submit === true, busy })
		);
		setText(secondaryButton, screen.secondary?.label ?? '');
		setHidden(secondaryButton, screen.secondary === null);
		toggleAttribute(
			secondaryButton,
			'class',
			screen.secondary?.ghost === true ? GHOST_BUTTON : null
		);
		setText(secondaryLink, screen.secondaryLink?.label ?? '');
		setHidden(secondaryLink, screen.secondaryLink === null);
		toggleAttribute(secondaryLink, 'href', screen.secondaryLink?.href ?? null);
		setText(secondaryNote, screen.secondaryNote);
		setHidden(secondaryNote, screen.secondaryNote === '');
		setHidden(
			foot,
			screen.secondary === null && screen.secondaryLink === null && screen.secondaryNote === ''
		);
		pledgeBlock.update(screen.pledge);

		// the primary carries a different event on every screen, so what it sends is read off the
		// state at press time rather than bound once per node. a press that lands after the flow has
		// moved on is an event the machine does not handle, which is where it stops.
		onPrimary = () => {
			const step = now().state.step;
			if (step === 'confirm') now().confirmButton.onClick();
			else if (step === 'mandate') now().acceptMandateButton.onClick();
			else if (step === 'pledged') now().toldButton.onClick();
			else now().retryButton.onClick();
		};
	}

	/**
	 * which reading of the fee row is on screen, and the state the box is holding either way.
	 *
	 * a function because both paths through `updateSummary` below take it, including the one reached
	 * with no gift value at all: a control left un-hidden there, or holding a decision the flow does
	 * not, is a defect that renders perfectly.
	 *
	 * `note` is the line under the switch, empty where there is none. it comes off the card and off
	 * the box's description together, so nothing is described by a sentence that is not on screen.
	 */
	function updateFeeDecision(api: DomApi, changeable: boolean, note: string): void {
		setHidden(feeDecision, !changeable);
		setHidden(feeName, changeable);
		// the figure's name follows the visible label it stands in for, so the row is named once
		// however it is being read — and comes off with the figure itself, because the name is only
		// ever there to say what the number beside it is and this row has readings with no number
		// (`updateSummary` below). read off the column rather than passed in, so the name cannot
		// announce a figure the column does not hold.
		setHidden(feeFigureName, !changeable || feeFigure.textContent === '');
		setText(feeNote, note);
		setHidden(feeNote, note === '');
		toggleAttribute(feeBox, 'aria-describedby', note === '' ? null : 'fee-note');
		// the box is set from the flow's answer rather than left holding its own, which is the rule
		// the note disclosure keeps: a donor who walked forward and came back finds the switch reading
		// the decision the total beside it was computed from.
		const covering = api.feeToggle.pressed === true;
		if (feeBox.checked !== covering) feeBox.checked = covering;
	}

	/**
	 * the contribution group while `deciding`, the sponsor row while a contribution counts, and what
	 * it adds to the charge: 0 where the projection draws no contribution.
	 *
	 * deciding, the line with the pick tinted, and the box while the pencil chip is picked; past the
	 * review step, the sponsor row alone. the box is described by the platform's line under it, and
	 * by the refusal first while one stands, so nothing is described by a sentence that is not on
	 * screen. the box's text is written only where it reads as a different amount from the flow's, so
	 * a figure mid-typing keeps its caret.
	 *
	 * inert for as long as a press is held for the challenge token, a puzzle showing or not: the flow
	 * takes no contribution event in `holding` (./checkout.machine.ts), so the pick stands as it was
	 * made until the hold ends.
	 */
	function updateContribution(api: DomApi, deciding: boolean): number {
		const view = api.contribution;
		setHidden(contributionRow, view === null || !deciding);
		setHidden(sponsorRow, view === null || view.minor === 0);
		if (view === null) return 0;
		setText(sponsorFigure, row(view.minor));
		const pressHeld = api.state.step === 'give' && api.state.held;
		toggleAttribute(contributionRow, 'inert', pressHeld ? '' : null);
		buildContributionChips(api);
		const group = api.contributionGroup;
		contributionOptions.forEach((node, index) => {
			const option = group.options[index];
			if (option === undefined) return;
			if (node.input.checked !== option.checked) node.input.checked = option.checked;
			toggleAttribute(node.label, 'part', partWhen('amount-option', { selected: option.checked }));
		});
		const open = deciding && group.options.some((o) => o.value === 'custom' && o.checked);
		const picked = group.options.some((o) => o.checked);
		const reading = String(picked);
		if (reading !== contributionNoteDrawn) {
			contributionNoteDrawn = reading;
			contributionNote.replaceChildren(...contributionLine(doc, view.sponsor.shortName, picked));
		}
		const refusal = open ? view.refusal : null;
		setHidden(contributionEntry, !open);
		setText(
			contributionMessage,
			refusal === null ? '' : contributionRefusalWords(refusal, view.mostMinor, money)
		);
		setHidden(contributionMessage, refusal === null);
		toggleAttribute(contributionInput, 'aria-invalid', refusal === null ? null : 'true');
		toggleAttribute(
			contributionInput,
			'aria-describedby',
			refusal === null ? 'contribution-note' : 'contribution-problem contribution-note'
		);
		toggleAttribute(
			contributionBox,
			'part',
			partWhen('amount-input', { invalid: refusal !== null })
		);
		const held = api.contributionField.value;
		if (
			parseMinor(contributionInput.value, locale, currency) !== parseMinor(held, locale, currency)
		) {
			contributionInput.value = held;
		}
		return view.minor;
	}

	/**
	 * the words for a total past the most its rail takes, `null` where it is not or where the step
	 * offers a one-time gift instead, which is the press that moves the gift on.
	 */
	function limitShown({ state }: DomApi): MoneyWords | null {
		const limit = state.step === 'give' ? state.limit : null;
		if (limit === null || oneTimeOffered(state)) return null;
		return limitWords(limit, { locale, currency }, platformName);
	}

	/**
	 * the receipt, and the sentence its total would be read out as.
	 *
	 * the sentence is returned rather than said here, because what a patch says out loud is one
	 * decision made in one place (`say` in `update` above) and a second channel opened from inside
	 * this function would be a screen's own words and a figure competing for the same region. it is
	 * built beside the row it restates, so the two cannot state different money.
	 */
	function updateSummary(api: DomApi, screen: Takeover): string {
		const { state } = api;
		const limit = limitShown(api);
		totalMessage.set(limit);
		toggleAttribute(totalRow, 'data-over', limit === null ? null : '');
		// the total the takeover asks the donor to pay is authority's, never the estimate: the
		// correction screen and the mandate are where the server's own figure is consented to.
		const authoritative =
			state.step === 'confirm' || state.step === 'mandate' ? api.confirmButton.totalMinor : null;
		const fv = 'fv' in state ? state.fv : undefined;
		if (fv === undefined) {
			// past the point a gift is decided the projection carries no value at all — a resume
			// knows only what it read back. the receipt keeps the figures it was last given and only
			// the words around them change, which is what "the same receipt" means on those screens.
			if (screen.totalLabel !== '') setText(totalLabel, screen.totalLabel);
			// the one ending that restates its figures rather than keeping them: a fund may grant a
			// different amount from the one the review step showed, and the grant is what was made.
			if (state.step === 'processing' && state.granted !== undefined) {
				const { giftMinor, feeMinor, totalMinor } = state.granted;
				setText(giftFigure, row(giftMinor));
				setText(feeFigure, feeMinor > 0 ? `+ ${row(feeMinor)}` : '');
				setHidden(feeRow, feeMinor === 0);
				writeTotal(money(totalMinor));
			}
			setText(receiptNote, screen.receiptNote);
			setHidden(receiptNote, screen.receiptNote === '');
			// the row on this path is the ledger reading, because no screen reached without a gift
			// value is one the flow answers a fee decision on. said here as well as below rather than
			// left to the branch that has figures: a control this branch never touched would render,
			// and would render holding whatever the last screen with figures put in it.
			updateFeeDecision(api, false, '');
			updateContribution(api, false);
			return '';
		}

		const totalMinor = authoritative ?? api.submitButton.totalMinor ?? fv.amountMinor;
		// what the contribution adds, which is a figure of its own in the column and no part of the fee.
		const contributed = updateContribution(api, state.step === 'give');
		// the fee is the difference between what the flow says will be charged and the gift and
		// contribution it is charged on. no number is recomputed here: all three come off the
		// projection, so the receipt's rows and its total cannot state amounts a unit apart.
		const feeMinor = totalMinor - fv.amountMinor - contributed;
		const feeShown = feeMinor > 0;
		// the fee decision is the review step's, because that is the only step whose press the flow
		// answers `TOGGLE_FEE_COVERAGE` on (./checkout.machine.ts). the receipt travels past it onto
		// the correction screen and every ending, and a control carried along that renders and does
		// nothing is worse than one that is not there.
		// an IRA (QCD) or stock gift is pledged rather than charged: no processor, a fee of nothing, and
		// nothing totalled today. the receipt states the gift alone, the fee decision is not offered, and
		// the press saves the pledge rather than spending money, so it says Continue. the save in flight
		// is `working` on the same rail, and keeps the review step on screen (`visibleStep` above). a
		// stock gift's review step lists its gift in place of the receipt (`updateStockSummary` above).
		const pledging =
			(state.step === 'give' || state.step === 'working') &&
			(state.method === 'ira_qcd' || state.method === 'stock');
		const changeable = state.step === 'give' && !pledging;
		// a coin gift's review step words every line of this block itself (`coinReview` in ./unit.ts);
		// only the rows are this file's.
		const coin = coinReviewOf(state);

		// beside a contribution the account holds two gifts, so each names who receives it, and the
		// nonprofit's name alone is set a step heavier than the words around it. a repeating gift says
		// so here, because the thank-you says it nowhere else.
		if (coin === undefined && contributed > 0) {
			const words =
				fv.frequency === 'one_time'
					? 'Donation for '
					: `${FREQUENCY_LABELS[fv.frequency]} donation for `;
			if (giftLabel.textContent !== `${words}${config.orgLegalName}`) {
				giftLabel.replaceChildren(
					words,
					make(doc, 'span', { class: 'recipient' }, [config.orgLegalName])
				);
			}
		} else setText(giftLabel, coin?.giftLabel ?? `${FREQUENCY_LABELS[fv.frequency]} gift`);
		setText(giftFigure, coin?.gift ?? row(fv.amountMinor));
		// the cause the donor chose, named. only a choice moves this line — a pinned name is the
		// config's and was written at build — and a gift with none chosen has no program to name.
		if (config.program?.mode === 'choice') {
			const chosen = config.program.options.find((option) => option.id === fv.programId);
			setHidden(programLine, chosen === undefined);
			setText(programName, chosen?.name ?? '');
		}
		setHidden(feeRow, pledging || (!feeShown && !changeable));
		setHidden(totalRow, pledging);
		// the column holds what the donor pays, which is what every figure in this receipt is: the
		// gift above it and the total under it are both money leaving the donor's account, and the
		// column adds up down the card. a declined fee adds nothing to that and so states nothing —
		// the switch beside it is what says the decision was made, so a blank here is a column with
		// nothing to add rather than a figure that failed to arrive.
		//
		// the covered reading is blank on the same rule for the opposite cause: the rail prices the
		// fee (`feeMinor` above), and a config that publishes no rule for it leaves nothing to add
		// either.
		//
		// the blank is unconditional here and safe only because of the `setHidden(feeRow, …)` above
		// it: past the review step the visible `Processing fee` label is back and the decision is not
		// the donor's to make, and that condition is what keeps every ending screen from drawing that
		// label with an empty column beside it. the two lines are one rule and neither survives the
		// other being relaxed — ./element.dom.spec.ts, "drops the fee line once the press is past and
		// there is no fee to state".
		setText(
			feeFigure,
			coin !== undefined ? (coin.fee ?? '') : feeShown ? `+ ${row(feeMinor)}` : ''
		);
		// only beside a fee that is covered and priced: with nothing added, "the full $25.00" would stand
		// over a total of $25.00. held while a press is in flight, so Donate stays under the pointer.
		updateFeeDecision(
			api,
			changeable,
			shown === 'give' && feeFigure.textContent !== ''
				? coveredFeeLine(config, coin === undefined ? row(fv.amountMinor) : null)
				: ''
		);
		writeTotal(coin?.total ?? money(totalMinor));
		// what the total is called is the one thing that changes about this block across screens:
		// the gift is charged today, or it is one a bank has not moved yet.
		const totalName = coin?.totalLabel ?? (screen.totalLabel === '' ? TOTAL : screen.totalLabel);
		setText(totalLabel, totalName);
		// the repeat sentence is owed on the review step too, and that is a correctness requirement
		// rather than a preference: the takeovers state it, and a monthly donor who read a total alone
		// would be charged having never been told the gift repeats. held while a press is in flight, as the
		// fee's line above is.
		setText(
			receiptNote,
			shown !== 'give'
				? screen.receiptNote
				: limit === null
					? recurringNote(totalMinor, fv.frequency, money)
					: ''
		);
		setHidden(receiptNote, receiptNote.textContent === '');
		receiptWritten = true;
		// `Donate` alone on every rail that charges, since the total stands in the receipt over the
		// button. a donor who tabs to the button without passing the receipt hears that total as its
		// description. Continue has none: it spends nothing, and on a pledge the total is hidden.
		const charges = coin === undefined && !pledging;
		setText(submitLabel, coin?.action ?? (charges ? 'Donate' : CONTINUE));
		toggleAttribute(
			submitButton,
			'aria-describedby',
			charges ? 'receipt-total-label receipt-total' : null
		);

		return `${totalName} is ${money(totalMinor)}.${limit === null ? '' : ` ${spokenWords(limit)}`}`;
	}

	return {
		root,
		payment,
		challenge,
		heldChallenge,
		toldChallenge,
		ira: iraPanel.host,
		focus() {
			headings[shown].focus();
		},
		pressRefused() {
			answerPress('give');
		},
		update(api) {
			if (current === null) build(api);
			update(api);
		},
		reattached() {
			programSelect.reattached();
			tributeKindSelect.reattached();
			countryCombobox?.reattached();
			// a move took an open panel out of the top layer, and the donor did not ask for it on the
			// page the card now stands in.
			shutUnitPanel();
		},
		stop() {
			clearNotifyMessageTimer();
			depositBlock.stop();
			programSelect.stop();
			tributeKindSelect.stop();
			countryCombobox?.stop();
			unitPanel.stop();
			view?.removeEventListener('resize', rewrapped);
			if (repositioning !== 0) view?.cancelAnimationFrame(repositioning);
			repositioning = 0;
		}
	};
}

/**
 * what the form is raising toward and how far it is, on the registry's bar
 * (./registry/styles/progress-css.usage.md), or nothing on a form with no goal.
 *
 * drawn once: the figures are the ones the config was read with, so nothing on the card moves them.
 */
function goalBlock(doc: Document, config: FormConfig): HTMLElement[] {
	const goal = goalReading(config);
	if (goal === null) return [];
	const { raised, rest, percent } = goal;
	const filled = Math.min(percent, 100);
	const state = percent >= 100 ? 'met' : percent === 0 ? 'empty' : null;
	const fill = make(doc, 'div', { class: 'ds-progress-fill' });
	fill.style.inlineSize = `${filled}%`;
	return [
		make(doc, 'div', { class: 'goal' }, [
			make(doc, 'p', { class: 'goal-figures' }, [
				make(doc, 'span', { class: 'goal-raised' }, [raised]),
				` ${rest}`
			]),
			make(doc, 'div', { class: 'ds-progress' }, [
				make(
					doc,
					'div',
					{
						class: 'ds-progress-track',
						...(state === null ? {} : { 'data-state': state }),
						role: 'progressbar',
						'aria-label': 'Progress toward the goal',
						'aria-valuemin': '0',
						'aria-valuemax': '100',
						'aria-valuenow': String(filled),
						'aria-valuetext': `${percent}% of the goal`
					},
					[fill]
				)
			])
		])
	];
}

/**
 * the shape of a form, before this one's shape is known.
 *
 * what `build` above draws on the first step of the common form, top to bottom: the head, the
 * cadences, the amount tiles, the two optional asks and the button. the note and the tribute are on
 * every form whatever its configuration (`amountStep` above), so each takes a row here; the tiles
 * are `DEFAULT_SHAPE`'s six, which is five presets and Other, and the free entry is not drawn
 * because it stays hidden until Other is chosen. so on a form of that shape the tiles the donor is
 * looking at while the request is in flight are the rows they end up with. the way to other methods
 * under the button has no shape here: it is drawn only where the form offers one, and `.loading`'s
 * floor holds its row.
 *
 * returned already inside `.card-body`, which is the box that pads (`--_inset` in
 * ./styles/layout.css) and the one every other state on this card goes through — `createUnavailable`
 * below builds its own for the same reason. the wrapper is here rather than at the call site because
 * "the layout they end up with" is a claim about the inset as much as about the row count, and a
 * caller that appended this to the card directly would break it while looking correct.
 */
export function createSkeleton(doc: Document): HTMLElement {
	// the head at the real head's height: a block the heading's line tall at its start and one mark
	// per step at its end, each in the target the real mark stands in, so `.step-head` and
	// `.step-dots` in ./styles/layout.css lay this line out exactly as they lay out the real one.
	const marks = make(
		doc,
		'div',
		{ class: 'step-dots' },
		STEP_HEADINGS.map(() =>
			make(doc, 'span', { class: 'step-dot' }, [
				make(doc, 'span', { class: 'skeleton-block skeleton-mark' })
			])
		)
	);
	const head = make(doc, 'div', { class: 'step-head' }, [
		make(doc, 'div', { class: 'skeleton-block skeleton-heading' }),
		marks
	]);
	const segment = make(doc, 'div', { class: 'segment' });
	for (let index = 0; index < DEFAULT_SHAPE.frequencies; index += 1) {
		put(doc, segment, [make(doc, 'div', { class: 'skeleton-block skeleton-segment' })]);
	}
	// each group as `build` above lays the real one out: a label's line, then the tray, in a
	// `.group` so the gap between the two is the real gap rather than a restatement of it.
	const frequencies = make(doc, 'div', { class: 'group' }, [
		make(doc, 'div', { class: 'skeleton-block skeleton-label' }),
		segment
	]);
	const tiles = make(doc, 'div', { class: 'tiles' });
	for (let index = 0; index < DEFAULT_SHAPE.amounts; index += 1) {
		put(doc, tiles, [make(doc, 'div', { class: 'skeleton-block skeleton-tile' })]);
	}
	const amounts = make(doc, 'div', { class: 'group' }, [
		make(doc, 'div', { class: 'skeleton-block skeleton-label' }),
		// the tiles, on the real tray's grid: six cells take the rows five presets and Other take. no
		// box under them — the entry is hidden until the Other tile is chosen
		// (`update` above), so a shape drawing it would reserve a row most cards never open.
		tiles
	]);
	// hidden from the accessibility tree entirely: it is a shape, and the words for what is
	// happening are on the card's own live region.
	const skeleton = make(doc, 'div', { class: 'skeleton', 'aria-hidden': 'true' }, [
		head,
		frequencies,
		amounts,
		// the note and the tribute, one row each.
		make(doc, 'div', { class: 'skeleton-block skeleton-row' }),
		make(doc, 'div', { class: 'skeleton-block skeleton-row' }),
		make(doc, 'div', { class: 'skeleton-block skeleton-action' })
	]);
	return make(doc, 'div', { class: 'card-body', part: part('body') }, [skeleton]);
}

/**
 * a form that cannot be rendered, said out loud.
 *
 * CLAUDE.md's rule about 4xx bodies applies here too: the reader is as likely to be an agent
 * wiring the embed as a person, and neither can see a console. so the message names the value and
 * the `fix` names where it is changed.
 *
 * nothing here is a live region, and that is the fix rather than an omission. a `role="alert"`
 * inserted already holding its sentence is the case assistive technology drops, and the sentence
 * cannot be written after insertion by a node that is built before it. the message reaches a reader
 * one of two ways instead, never both: on the caret, where the element is taking it for this boot
 * (`#reboot` in ./element.ts), and otherwise through the region that outlives every card
 * (`createAnnouncer` below). the
 * `fix` goes neither way — `#showUnavailable` in ./element.ts says why it stays visible here.
 *
 * `retry` is the way back onto the form, where there is one. a read that failed is not the same as
 * a form nobody named: a lost connection comes back and nothing else on the page would ever ask
 * again, so the card that reports one carries the ask. a card whose fix is markup gets no control,
 * because pressing it would render the same card a second time.
 *
 * `focus` is handed out for the reason `CardView`'s is: the caret has to land somewhere when this
 * card replaces one that was holding it, and looking the node up from outside would make this
 * function's internals load-bearing where they are not published.
 */
export function createUnavailable(
	doc: Document,
	message: string,
	fix?: string,
	retry?: () => void
): { readonly root: HTMLElement; focus(): void } {
	// the sentence is the heading rather than a paragraph under one: without one this is the only
	// screen the element shows with no heading at all, and a reader navigating by heading finds
	// nothing where the form was. one node reading from its own content needs no accessible name of
	// its own, and `tabindex="-1"` is what lets the caret land on it — the same reason every heading
	// on the card carries one. the `fix` and the way back stay behind it, in reading and tab order.
	const heading = make(doc, 'h2', { class: 'unavailable', tabindex: -1 }, [message]);
	const alert = make(doc, 'div', { class: 'alert' }, [heading]);
	if (fix !== undefined) {
		put(doc, alert, [make(doc, 'p', { class: 'unavailable-fix' }, [fix])]);
	}
	const body = make(doc, 'div', { class: 'card-body', part: part('body') }, [alert]);
	if (retry !== undefined) {
		// the published `action` name rather than one of its own: the vocabulary is closed
		// (./parts.ts), and a host who has painted the form's primary control has painted this one.
		// the words directly in the control rather than in a `.action-label` span: that span is where
		// the patch writes a label beside a spinner, and this card is never patched and never busy.
		const button = make(
			doc,
			'button',
			{ part: part('action'), class: REGISTRY_CLASS.action, type: 'button' },
			['Try again']
		);
		button.addEventListener('click', retry);
		put(doc, body, [button]);
	}
	return {
		root: make(doc, 'div', { part: part('card'), lang: 'en', 'data-theme': CARD_THEME }, [body]),
		focus() {
			heading.focus();
		}
	};
}

/**
 * the region the element speaks through, built once and kept for the life of the shadow root.
 *
 * outside every card rather than inside one, which is what makes it heard at all: a live region
 * announces what arrives in it while it is already on the page, so a region built as part of the
 * card that carries its first sentence is a region created and filled in one breath — the case
 * assistive technology that diffs the tree per task drops. it therefore survives a reboot, and it
 * is the one channel the loading state, the unavailable card and every patch of the card speak
 * through. `#show` in ./element.ts is what keeps it in place.
 *
 * it is also outside whatever carries `aria-busy` while the flow works, which is an instruction to
 * hold a region's changes back until the flag clears — the interior of the card takes that flag
 * (`update` above), and this is never inside it.
 */
export function createAnnouncer(doc: Document): HTMLElement {
	// its own `lang`, for the reason the cards carry one: it is their sibling in the shadow root
	// rather than a child, so a declaration on the card covers nothing that is said out loud.
	return make(doc, 'div', { class: 'vh', lang: 'en', role: 'status', 'aria-live': 'polite' });
}
