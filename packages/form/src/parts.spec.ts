import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	PRE_UPGRADE_RESERVATION,
	RESERVE_PROPERTY,
	RESERVED_FLOOR,
	RESERVED_MIN_HEIGHT
} from './embed/reservation';
import { part, partWhen, PART_NAMES, ROLE_TOKENS, SLOT_NAMES, STATE_TOKENS } from './parts';

// node pool: this is a comparison between two lists and needs no DOM at all. the assertion that
// the element only ever emits names from this list is a `*.dom.spec.ts`, because that one needs
// a rendered shadow root to walk.

type Manifest = {
	modules: {
		declarations: {
			tagName?: string;
			description?: string;
			cssParts?: { name: string; description?: string }[];
			cssProperties?: { name: string; syntax?: string; default?: string }[];
			attributes?: { name: string }[];
			slots?: { name: string }[];
			events?: { name: string }[];
		}[];
	}[];
};

const manifest = JSON.parse(
	readFileSync(new URL('../custom-elements.json', import.meta.url), 'utf8')
) as Manifest;

const element = manifest.modules
	.flatMap((module) => module.declarations)
	.find((declaration) => declaration.tagName === 'bg-donate-form');

// a seed published once stays published (AGENTS.md → Permanent contracts). a retired one is listed
// with no effect, so the stylesheet registers nothing for it and the registration comparisons below
// read the live seeds alone.
const RETIRED_SEEDS = ['--donate-shade'];

const publishedSeeds = Object.fromEntries(
	(element?.cssProperties ?? [])
		.filter((property) => !RETIRED_SEEDS.includes(property.name))
		// a length the wait reads through `var()` with its own fallback, and no seed: nothing
		// registers it, so the registration comparisons below are not about it.
		.filter((property) => property.name !== RESERVE_PROPERTY)
		.map((property) => [property.name, property])
);

// whitespace and nothing else. a color spelled two ways is two strings here, because the claim
// under test is that the published string is the shipped string — a comparison that resolved
// either side would go on passing while an integrator read a value the element never computes.
const squash = (value: string) => value.trim().replace(/\s+/g, ' ');

type Registration = { syntax: string; initialValue: string | undefined };

// comments are stripped before the sheet is scanned: ./styles/tokens.css explains `@property` in
// prose above the rules, and prose naming the at-rule is not a registration.
const registeredSeeds: Record<string, Registration> = {};

for (const match of readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')
	.replace(/\/\*[\s\S]*?\*\//g, '')
	.matchAll(/@property\s+(--donate-[\w-]+)\s*\{([^}]*)\}/g)) {
	const [, name, body] = match;
	// both groups are mandatory in the pattern above, so a match carries both. the throw is what
	// keeps a later edit to the pattern from turning a seed it stopped reading into one silently
	// absent from the list, which is the drift these comparisons exist to catch.
	if (name === undefined || body === undefined) {
		throw new Error(`@property rule read without a name and a body: ${match[0]}`);
	}
	const initialValue = body.match(/initial-value:\s*([^;]+);/)?.[1];

	registeredSeeds[name] = {
		syntax: squash(body.match(/syntax:\s*'([^']*)'/)?.[1] ?? ''),
		initialValue: initialValue === undefined ? undefined : squash(initialValue)
	};
}

// every token the element can put on a part, read from the two builders in ./parts.ts that are the
// only way one reaches an attribute. the comparisons below hold the manifest's *name* lists against
// the code; a token is claimed in a part's description instead, which is prose no list reads — so a
// token documented on a part and emitted by nothing passes every other assertion in this file.
const emittedTokens = new Set<string>();

for (const file of readdirSync(new URL('./', import.meta.url), {
	recursive: true,
	encoding: 'utf8'
})) {
	if (!file.endsWith('.ts') || file.includes('.spec.')) continue;

	const source = readFileSync(new URL(file, new URL('./', import.meta.url)), 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		// the `[^:]` keeps a `https://` inside a string from being read as a comment.
		.replace(/(^|[^:])\/\/.*$/gm, '$1');

	// `part(name, 'a', 'b')`: every quoted argument after the name is a token. prose naming
	// `::part(action)` survives the strip above and matches here, and carries no quoted argument.
	for (const [, args] of source.matchAll(/\bpart\(([^)]*)\)/g)) {
		for (const [, token] of [...(args ?? '').matchAll(/'([^']*)'/g)].slice(1)) {
			if (token !== undefined) emittedTokens.add(token);
		}
	}

	// `partWhen(name, { a: cond, b })`: every key is a token the call can emit, whether or not the
	// condition holds at runtime. a key is kept only when it is one of the declared tokens, so a
	// value split across a comma contributes nothing.
	for (const [, body] of source.matchAll(/\bpartWhen\([^,]*,\s*\{([^}]*)\}/g)) {
		for (const entry of (body ?? '').split(',')) {
			const key = entry.split(':')[0]?.trim() ?? '';
			if (([...STATE_TOKENS, ...ROLE_TOKENS] as readonly string[]).includes(key)) {
				emittedTokens.add(key);
			}
		}
	}
}

// a sentence saying a part never takes a token is the opposite of a claim that it does, and
// `action` carries one about `disabled`.
const documentedTokens = (element?.cssParts ?? []).map((cssPart) => ({
	name: cssPart.name,
	tokens: [
		...(cssPart.description ?? '').replace(/Never takes[^.]*\./g, '').matchAll(/`([\w-]+)`/g)
	]
		.map(([, token]) => token ?? '')
		.filter((token) => (STATE_TOKENS as readonly string[]).includes(token))
}));

describe('the part vocabulary', () => {
	it('is sixteen names, and a seventeenth is a decision rather than an edit', () => {
		// the number is asserted on purpose. every name is permanent the day it ships, so growing
		// the list has to be something a reader of the diff cannot miss. the one withdrawal the list
		// has had, and the two additions, are argued at the top of ./parts.ts.
		expect(PART_NAMES).toHaveLength(16);
		expect(PART_NAMES).toContain('link');
		expect(PART_NAMES.slice(0, 2)).toEqual(['card', 'body']);
	});

	it('holds no duplicate name', () => {
		expect(new Set(PART_NAMES).size).toBe(PART_NAMES.length);
	});

	it('declares no state a part can never be in', () => {
		// a token nothing emits is a state a host writes a rule for and never sees fire, and it is
		// permanent the day it is published — so it costs an integrator a rule that silently does
		// nothing and costs this repository a name it may not withdraw twice.
		expect(STATE_TOKENS.filter((token) => !emittedTokens.has(token))).toEqual([]);
	});

	it('never spells a state or a role as a name', () => {
		// the rule that keeps the list small: `part="amount-option selected"`, never a part called
		// `amount-option-selected`. a name that collides with a token would make `::part(selected)`
		// match a surface as well as a state.
		const names: readonly string[] = PART_NAMES;
		const tokens = [...STATE_TOKENS, ...ROLE_TOKENS];

		expect(tokens.filter((token) => names.includes(token))).toEqual([]);
	});

	it('names no layout container and no semantic-color surface', () => {
		// the absent names are the enforcement. a host's normal declaration beats an inner one
		// across the boundary, so naming the tile grid hands over the layout that holds the 375px
		// floor, and naming the error banner hands back exactly what "semantic color is legibility,
		// not brand" took away.
		const names: readonly string[] = PART_NAMES;
		const refused = [
			'grid',
			'row',
			'step',
			'amount-grid',
			'frequency-group',
			'error',
			'success',
			'banner',
			'divider',
			'icon',
			'spinner',
			'badge',
			'wallet',
			'skeleton'
		];

		expect(refused.filter((name) => names.includes(name))).toEqual([]);
	});
});

describe('the published manifest', () => {
	it('lists exactly the names the code emits', () => {
		// `custom-elements.json` is the copy an integrator reads, and it is the contract rather
		// than the docs, because the vocabulary is unguessable. a name added in one place and not
		// the other fails here rather than being discovered by a host whose rule does nothing.
		const published = (element?.cssParts ?? []).map((cssPart) => cssPart.name);

		expect(published.sort()).toEqual([...PART_NAMES].sort());
	});

	it('claims no state on a part that the element never puts on it', () => {
		// the descriptions are where the states are published, and nothing else in this file reads
		// them: the assertions around it compare name lists, so a state claimed in prose and emitted
		// by nothing would be invisible to all of them.
		const unemitted = documentedTokens.flatMap(({ name, tokens }) =>
			tokens.filter((token) => !emittedTokens.has(token)).map((token) => `${name}: ${token}`)
		);

		expect(unemitted).toEqual([]);
	});

	it('names the two consent boxes under the note among the boxes `checkbox` reaches', () => {
		// a host rule on the part lands on every box carrying it, so a box the description leaves out
		// is one a host paints without having been told (src/views.ts, `notePublicToggle` and
		// `noteAnonymousToggle`).
		const checkbox = element?.cssParts?.find((cssPart) => cssPart.name === 'checkbox');

		expect(checkbox?.description).toContain('“Show my note on');
		expect(checkbox?.description).toContain('“Show it as Anonymous”');
	});

	it('names the pledge screens’ controls among the presses `action-quiet` reaches', () => {
		// the told screen's Done and the pending screen's mail link are the registry's filled
		// secondary button (src/views.ts, `secondary.filled` and `secondaryLink`), and each pledge
		// row's copy mark carries the part too, as the card's own `copy` box rather than a registry
		// button (`copyControl` in src/pledge-screen.ts).
		const quiet = element?.cssParts?.find((cssPart) => cssPart.name === 'action-quiet');

		expect(quiet?.description).toContain('`Done`');
		expect(quiet?.description).toContain('`Email these instructions`');
		expect(quiet?.description).toContain('the pledge screen');
	});

	it('names the IRA (QCD) row among the payment box’s own rows', () => {
		const payment = element?.cssParts?.find((cssPart) => cssPart.name === 'payment');

		expect(payment?.description).toContain('IRA (QCD)');
	});

	it('says what `summary` and `action` hold on the IRA (QCD) review step', () => {
		// a pledge is charged nothing, so that step's receipt hides the fee row and the total and its
		// `submit` press reads Continue with no receipt line over it (`pledging` in src/views.ts).
		const summary = element?.cssParts?.find((cssPart) => cssPart.name === 'summary');
		const action = element?.cssParts?.find((cssPart) => cssPart.name === 'action');

		expect(summary?.description).toContain('On the IRA (QCD) review step');
		expect(summary?.description).toContain('no processing fee line and no total');
		expect(action?.description).toContain('on the IRA (QCD) review step');
		expect(action?.description).toContain('labelled `Continue`');
	});

	it('says the custodian box carries `field` and `label` where the element’s own rule cannot reach', () => {
		// the box stands in a shadow root of its own inside the `payment` slot (src/ira-panel.ts), so a
		// rule on the element's parts misses it; a description saying "every text input" would promise
		// a host it does not.
		const field = element?.cssParts?.find((cssPart) => cssPart.name === 'field');
		const label = element?.cssParts?.find((cssPart) => cssPart.name === 'label');

		expect(field?.description).toContain('`bg-donate-form::part(field)` does not reach it');
		expect(label?.description).toContain('`bg-donate-form::part(label)` does not reach it');
	});

	it('publishes the two seeds, the retired shade and the reserve, and no more', () => {
		const published = (element?.cssProperties ?? []).map((property) => property.name);

		expect(published).toEqual([
			'--donate-primary',
			'--donate-corner',
			...RETIRED_SEEDS,
			RESERVE_PROPERTY
		]);
		expect(Object.keys(publishedSeeds)).toEqual(['--donate-primary', '--donate-corner']);
	});

	it('publishes the reserve’s fallback as its default, and registers nothing for it', () => {
		const reserve = element?.cssProperties?.find((property) => property.name === RESERVE_PROPERTY);

		expect(reserve?.default).toBe(RESERVED_MIN_HEIGHT);
		expect(reserve?.syntax).toBe('<length>');
		expect(RESERVE_PROPERTY in registeredSeeds).toBe(false);
	});

	// the Continue draws no stack of payment discs (the trigger under it carries the marks), so the
	// sheet styles none and reads no ring for one.
	it('styles no payment disc stack on the Continue', () => {
		const sheet = readFileSync(new URL('./styles/parts.css', import.meta.url), 'utf8');

		expect(sheet).not.toMatch(/\.method-marks\b/);
		expect(sheet).not.toContain('--ds-payment-disc-ring');
	});

	it('registers nothing for a retired seed', () => {
		expect(RETIRED_SEEDS.filter((name) => name in registeredSeeds)).toEqual([]);
	});

	it('names the same seeds the stylesheet registers, in both directions', () => {
		// the sheet is where a seed becomes real and the manifest is where an integrator learns it
		// exists. read one way this catches a documented seed nothing registers, whose value a host
		// sets and the element never reads; read the other, a registered seed nobody was told about.
		expect(Object.keys(publishedSeeds).sort()).toEqual(Object.keys(registeredSeeds).sort());
	});

	it('publishes each seed default as the string the stylesheet registers', () => {
		// the `default` an integrator reads is the `initial-value` that computes when they seed
		// nothing, so the two are one value written twice and only this holds them together.
		const registered: Record<string, string> = {};
		const published: Record<string, string> = {};

		for (const [name, registration] of Object.entries(registeredSeeds)) {
			if (registration.initialValue === undefined) continue;

			registered[name] = registration.initialValue;
			published[name] = squash(publishedSeeds[name]?.default ?? '');
		}

		expect(published).toEqual(registered);
	});

	it('registers every seed with an initial value', () => {
		// the comparison above is what holds the manifest's published default to the sheet's own
		// registration, and it can only make it for a seed that has one. a seed registered without
		// an `initial-value` is also a seed left unvalidated — `@property` drops the whole block —
		// so an absence here is two failures rather than an untested default.
		const withoutInitialValue = Object.entries(registeredSeeds)
			.filter(([, registration]) => registration.initialValue === undefined)
			.map(([name]) => name);

		expect(withoutInitialValue).toEqual([]);
	});

	it('publishes each seed syntax as the stylesheet registers it', () => {
		// the syntax is what a host's malformed value is rejected against, so a manifest promising
		// `<color>` where the sheet accepts `*` documents a guarantee the element does not make.
		const registered = Object.fromEntries(
			Object.entries(registeredSeeds).map(([name, registration]) => [name, registration.syntax])
		);
		const published = Object.fromEntries(
			Object.keys(registeredSeeds).map((name) => [name, publishedSeeds[name]?.syntax])
		);

		expect(published).toEqual(registered);
	});

	// the same list `OBSERVED_ATTRIBUTES` in src/element.ts holds, which src/element.dom.spec.ts asserts.
	it('publishes the attributes the element observes and no other', () => {
		const published = (element?.attributes ?? []).map((attribute) => attribute.name);

		expect(published.sort()).toEqual(
			['form', 'variant', 'program', 'program-id', 'open-monthly', 'open-tribute'].sort()
		);
	});

	// a slot name is as permanent as a part name and as unguessable: a host writing `slot="loading"`
	// is writing against this list. the `payment` name is on it because the element projects its own
	// light DOM through it, which is observable from the host's page whether or not they use it.
	it('lists exactly the slot names the element projects through', () => {
		const published = (element?.slots ?? []).map((slot) => slot.name);

		expect(published.sort()).toEqual([...SLOT_NAMES].sort());
	});
});

// the element is an unknown inline element until its script has run, and the snippet loads that
// script `async` — so the parser builds the element, lays the host's page out around a box of no
// size, and reflows the whole page by the card's full height when the definition lands. nothing the
// script does can fix that: it has to run to inject anything, and by then the upgrade has happened.
// so the reservation is published rather than injected, and these are the two ends it has to hold
// together — a host page's rule against a sheet that is only adopted after the upgrade it precedes.
describe('the reservation a host page holds before the element upgrades', () => {
	const layout = readFileSync(new URL('./styles/layout.css', import.meta.url), 'utf8').replace(
		/\/\*[\s\S]*?\*\//g,
		''
	);
	const block = (selector: string): string =>
		squash(layout.match(new RegExp(`${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? '');
	// `:host([hidden])` and the rest are left out by the brace: this is the block that dresses the
	// element's own box. the floor is not on it — it belongs to the one card that reserves rather
	// than measures, which is the wait.
	const hostBlock = block(':host');
	const loadingBlock = block('\\.loading');

	it('reserves exactly the height the element’s own sheet holds after it', () => {
		// one number written in two files that no cascade ever brings together — the sheet is adopted
		// into a shadow root the host page cannot see, and the rule is in a document the sheet cannot
		// reach. changed on either side alone, the page reflows by the difference on every load.
		expect(loadingBlock).toContain(`min-height: ${RESERVED_FLOOR}`);
		expect(PRE_UPGRADE_RESERVATION).toContain(`min-height: ${RESERVED_FLOOR}`);
	});

	// a page that knows its form's first step supplies it, and both ends follow it; one that does
	// not gets the fixed reserve.
	it('follows the height a host page supplies, and falls back to the fixed reserve', () => {
		expect(RESERVED_FLOOR).toBe(`var(${RESERVE_PROPERTY}, ${RESERVED_MIN_HEIGHT})`);
	});

	// and the element's own floor ends with the wait rather than outliving it. held on `:host` it
	// applies to every card the element ever draws, so every shorter step is stretched to one form's
	// first step — see `.loading` in ./styles/layout.css, and "lets the card size to its own
	// content once there is a card" in ./element.browser.spec.ts, which measures it.
	it('puts that floor under the wait alone, not under every card that follows it', () => {
		expect(hostBlock).not.toContain('min-height');
		expect(hostBlock).not.toContain('min-block-size');
	});

	it('lays the box out the way the element lays its own out', () => {
		// a custom element is `display: inline` until told otherwise, and a `min-height` on an inline
		// box does nothing at all — so the reservation reserves nothing without this half of it.
		expect(hostBlock).toContain('display: block');
		expect(PRE_UPGRADE_RESERVATION).toContain('display: block');
	});

	it('names the element under the tag the manifest publishes', () => {
		expect(PRE_UPGRADE_RESERVATION).toContain(`${element?.tagName}:not(:defined)`);
	});

	// the manifest is the integration contract an integrator reads, and a reservation nobody is told
	// about is one nobody pastes.
	it('is recorded in the published manifest', () => {
		expect(element?.description).toContain(':not(:defined)');
		expect(element?.description).toContain(RESERVED_MIN_HEIGHT);
		expect(element?.description).toContain('the same number `.loading` carries');
		expect(element?.description).not.toContain('`:host` carries');
	});

	it('is the rule docs/embed.md tells an integrator to paste', () => {
		const guide = readFileSync(new URL('../../../docs/embed.md', import.meta.url), 'utf8');

		expect(guide).toContain(PRE_UPGRADE_RESERVATION);
		expect(guide).toContain(RESERVE_PROPERTY);
	});

	// a host page's style-src is written against that list, so a writer it leaves out is one an
	// integrator was never told about.
	//
	// the two writes MDN's style-src page names as refused without 'unsafe-inline' are the ones
	// swept: `style.cssText =` and `setAttribute('style', …)`
	// (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src).
	// a single property written through the element's own `style` object — `style.display =`, which
	// that page shows passing, and `style.setProperty`, the same CSSOM write by name — is outside
	// it, so ./views.ts, ./deposit.ts and ./zag.ts writing that way are not on the list. code lines
	// only, because ./zag.ts names the refused call in its header to say why it does not make it.
	it('names every module that writes inline style text', () => {
		const src = new URL('./', import.meta.url);
		const writesStyleText = /\.style\.cssText\s*=|\.setAttribute\(\s*['"]style['"]/;
		const code = (file: string): string[] =>
			readFileSync(new URL(file, src), 'utf8')
				.split('\n')
				.filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
		const writers = readdirSync(src, { recursive: true, encoding: 'utf8' })
			.filter((file) => file.endsWith('.ts') && !file.includes('.spec.'))
			.filter((file) => code(file).some((line) => writesStyleText.test(line)))
			.filter((file) => file !== 'element.ts');
		expect(writers.length).toBeGreaterThan(0);
		for (const file of writers) expect(element?.description).toContain(`packages/form/src/${file}`);
	});

	// README.md and DEPLOY.md are held to this reservation in scripts/embed-snippet.spec.ts, not
	// here — nothing under packages/form/** reads outside its own tree.
});

describe('the part builder', () => {
	it('writes a bare name when there is no state to report', () => {
		expect(part('card')).toBe('card');
	});

	it('appends tokens to the name they qualify', () => {
		expect(part('action', 'submit', 'busy')).toBe('action submit busy');
	});

	it('keeps only the tokens whose condition holds', () => {
		expect(partWhen('amount-option', { selected: true, invalid: false })).toBe(
			'amount-option selected'
		);
	});

	it('drops every token when none holds', () => {
		expect(partWhen('amount-option', { selected: false, invalid: false })).toBe('amount-option');
	});
});

// the free amount entry is the box every keyboard donor choosing "Other" types in, and the caret
// alone is not a focus indicator (WCAG 2.4.7). the ring is on the input rather than the surface:
// the surface is the part a host restyles, and a host's `::part()` rule outranks any ring drawn on
// it. a real engine painting it is ./styles/validity.browser.spec.ts's; this is the rule.
describe('the free amount entry with the keyboard in it', () => {
	const parts = readFileSync(new URL('./styles/parts.css', import.meta.url), 'utf8').replace(
		/\/\*[\s\S]*?\*\//g,
		''
	);
	/** every declaration block whose selector list names `selector` exactly. */
	const rulesFor = (selector: string): string[] =>
		[...parts.matchAll(/([^{}]+)\{([^}]*)\}/g)]
			.filter(([, selectors]) =>
				(selectors ?? '').split(',').some((one) => squash(one) === selector)
			)
			.map(([, , body]) => squash(body ?? ''));

	it('rings the whole box from the focus-ring token, and the input not at all', () => {
		const drawn = rulesFor("[part~='amount-input']:has(input:focus-visible)::before");

		expect(drawn.some((body) => /box-shadow:[^;]*var\(--_focus-ring\)/.test(body))).toBe(true);
		expect(rulesFor("[part~='amount-input'] input:focus-visible")).toEqual([
			'outline: none; box-shadow: none;'
		]);
	});

	it('rings a refused entry in the danger colour only where it stands alone on a bare tray', () => {
		const drawn = rulesFor(
			".bare > [part~='amount-input'][part~='invalid']:has(input:focus-visible)::before"
		);

		expect(drawn.some((body) => /box-shadow:[^;]*var\(--_bad-edge\)/.test(body))).toBe(true);
		expect(
			rulesFor("[part~='amount-input'][part~='invalid']:has(input:focus-visible)::before")
		).toEqual([]);
	});
});

// the events are the one surface the element speaks to a host page on, and a name only in the
// source is one an integrator was never told. the dom spec holds the names the element dispatches
// while it runs; this holds every name its source spells, which covers an event no scenario there
// reaches.
describe('the events the element dispatches', () => {
	it('are the events the manifest lists, and no others', () => {
		const spelled = new Set(
			readFileSync(new URL('./element.ts', import.meta.url), 'utf8')
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/(^|[^:])\/\/.*$/gm, '$1')
				.match(/'bg-donate:[a-z-]+'/g)
				?.map((literal) => literal.slice(1, -1))
		);
		const listed = (element?.events ?? []).map((event) => event.name);

		expect([...spelled].sort()).toEqual([...listed].sort());
		expect(listed).toHaveLength(4);
	});
});
