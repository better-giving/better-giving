import { z } from 'zod';
import { AMOUNT_TEXT, FORM_CURRENCY, readAmount, readSuggestedAmounts } from './amounts';
import { floorProblem, readBenefit } from './benefit';
import { ORIGIN_PROBLEMS, readOriginList } from '@better-giving/operator/origins';
import { PROGRAM_MODES, type ProgramMode } from './program-modes';
import { EDITABLE_FORM_STATUSES } from './statuses';

// what one box of a donation form may hold, in the one place a server parser and a browser may
// both import from.
//
// not under `$lib/server/**`, for the reason ./fields.ts and ./statuses.ts are not: these rules
// are the source of what `$lib/server/forms/form-input.ts` refuses *and* the source of what the
// create and edit screens check in the browser before they submit, and a component may not import
// from `$lib/server/**` at all. declared twice they drift, and the half that drifts silently is
// the client's — it would refuse a value the server accepts, with no way for anyone to tell which
// of the two was right.
//
// that is the general rule and not a local arrangement: a schema that runs in the browser cannot
// live under `$lib/server/**`. the browser half runs the very schema a screen stated —
// `$lib/admin/use-admin-form.ts` hands it to conform's `onValidate` — so the shared schema modules
// sit at `$lib/contacts/` and here, next to the vocabulary they already share, and
// `packages/app/form-rules.ts` is what refuses one reached for from the server tree. the
// dependency runs server -> shared and never back: form-input.ts imports this, and nothing here
// imports from `$lib/server/**`.
//
// what a site allowed to embed a form may be is not in this folder at all, and sits one step
// further out than that: `@better-giving/operator/origins` holds those rules, because the add box
// on a form's own screen applies the same ones in front of the operator typing a site. the
// constraint above is what the leaf package satisfies: it imports nothing of the app's, so
// the schema below still reaches the rules from a browser where `$lib/server/**` is closed to it.
//
// what is here is field-level with stated exceptions. three are the giving group's: the suggested
// amounts, which read three boxes; the two bounds being the right way round, which read two; and
// the benefit, whose two boxes are one answer worth no more than the smallest gift. one is the
// program group's, where a pinned mode and the cause it names are one decision the column itself
// holds to one answer. one is the sites group's, where a typed site counts towards the picked ones.
// each is an object-level check rather than a field rule because a `.check()` on a key cannot see a
// sibling, and the amounts have a second reason on top of that: the box it is about — like the
// sites — is a repeating row editor, so it is an array field whose message `setError` cannot key,
// and the sentence has to come out of the schema or nowhere. the rules themselves are
// still the plain typescript in `@better-giving/operator/origins` and ./amounts.ts, for the reasons
// stated on them. the floor under the smallest gift is the one rule about an amount that stays in
// form-input.ts, where `MIN_AMOUNT_MINOR` is; the pair is stated here and the server re-checks it
// on the numbers it stores.
//
// ---------------------------------------------------------------------------
// the rules every parse boundary in this repo is written to. every field rule below is an
// instance of them, and each exists because the failure it names is a parse that *succeeds* —
// nothing here is caught by the type checker.
//
// a parse boundary is two schemas and never one `.pipe()` across the whole of it: a clean stage
// (trim, blank -> null) is `parse`d, then a limits stage is `safeParse`d over its output. a
// failed pipe carries no data, so one over-long field would leave every cross-field rule with
// nothing to read and *every error at once* would silently become *the first one*. the clean
// stage earns its keep on its own too — an absent key on a bare `z.string()` yields
// `Invalid input: expected string, received undefined`, a library sentence in front of an
// operator whose box is simply blank.
//
// half of each parser is deliberately not zod, and every retained block says why on itself.
// `$lib/server/contacts/contact-input.ts`, `$lib/server/org/org-input.ts`,
// `$lib/server/forms/form-input.ts` and `$lib/server/donations/quote-input.ts` are each part schema
// and part ordered typescript: a rule whose *sequence* is the rule (`readRow` in
// `@better-giving/operator/origins` has to test for `*` before the parse, which accepts one), a
// count cap that must say nothing about the individual lines (`.array().max()` reports the cap
// *and* one issue per element), and a rule about three fields at once. do not finish the port —
// read the comment on the block first, because somebody already decided.
//
// error identity is `issue.path[0]`, never `flatten()`, which files a nested issue under the
// top-level key and leaves a form with a sentence and no input to put it under; the walk is
// `fieldErrorsFrom` in `@better-giving/operator/zod-issues`. zod's `.brand()` is a runtime no-op,
// so a parser that marks its output as checked does it with a hand-rolled `unique symbol` and
// exactly one `as unknown as` at the return — see `PostableAccountId` in
// `$lib/server/db/postable.ts`.
//
// `.default()` never runs the checks above it and `.prefault()` does: a trivially conformant
// literal may be defaulted, and anything a rule could refuse must be prefaulted. the live case
// is the two row editors below, argued on the field blocks. and no `z.coerce.*` anywhere —
// it is javascript coercion, and the values it silently accepts are exactly the ones a form
// sends: the string `'false'` coerces to true, an empty box to 0.
// ---------------------------------------------------------------------------

/**
 * caps, generous and here to stop a pathological row rather than to model a real form.
 *
 * exported so the spec asserts the boundary rather than a number copied out of this file, which
 * is how a cap silently stops being tested when it is raised.
 */
export const MAX_FORM_NAME = 200;

/**
 * a required amount bound, which is stricter than the column it lands in.
 *
 * the columns are nullable for rows nothing in v0 can create, and `readFormConfig` in
 * packages/form/src/config.ts returns null when either bound is missing — so a form saved with a blank
 * bound is one that renders nothing and says nothing about why. the blank check aborts, because
 * a blank box is not also worth a sentence about how to write a figure, and the same sentence is
 * the string check's so that a box the request did not carry at all reads the same as one left
 * empty.
 */
export function amountBound() {
	return z.string({ error: REQUIRED }).min(1, { error: REQUIRED, abort: true }).pipe(AMOUNT_TEXT);
}

/**
 * what a fundraiser reads about a site, for each word `@better-giving/operator/origins` returns.
 *
 * the module's own words are short and technical because `/connector/v1` hands them to a program;
 * a form screen says the same refusal in the words the design draws for each (the site problems
 * frame), and nothing else.
 *
 * a repeat has no sentence here: on a form screen it is not a refusal. the field announces the repeat.
 * a save that carries one site twice stores it once
 * (`formInputValues` in `$lib/server/forms/form-input.ts`). `screenProblem` below drops the word.
 */
const SITE_SENTENCES: Record<string, string> = {
	[ORIGIN_PROBLEMS.invalid]:
		'Type the site’s address as it shows in your browser, like www.example.org.',
	[ORIGIN_PROBLEMS.httpsOnly]: 'Use the address that starts with https://',
	[ORIGIN_PROBLEMS.tooLong]: 'This address is too long',
	[ORIGIN_PROBLEMS.tooMany]: 'A form can go on up to 50 sites'
};

/**
 * what `readOriginList` said, less the repeat a form screen does not refuse, or `null` where that
 * was all it said.
 */
export function screenProblem(problem: string | null): string | null {
	if (problem === null) return null;
	const words = problem.split(', ').filter((word) => word !== ORIGIN_PROBLEMS.duplicate);
	return words.length === 0 ? null : words.join(', ');
}

/**
 * the plain sentence for the first thing `readOriginList` said.
 *
 * the first and not one per word it joined: the design's sentences are drawn one under a box, and
 * two of them end in no stop, so a pair run together would read as one. a list wrong two ways
 * shows the second once the first is fixed.
 *
 * exported because the add box on the screen (`$lib/admin/forms/origins-fields.tsx`) reads a typed
 * site the same way before it adds a row, and has to say the same thing the save would.
 */
export function siteSentence(problem: string): string {
	const [first = problem] = problem.split(', ');
	return SITE_SENTENCES[first] ?? first;
}

/**
 * what a required box left blank is told, and the shape every field message on an operator screen
 * takes.
 *
 * a message is the predicate of the label over it and nothing more — `required`, `must be at most
 * 200 characters`, `must be less than largest gift of $20` — lowercase, with no period and no
 * verb the label supplies, because the screen draws label, box and message as one column and the
 * three read as one sentence. and it is an instruction rather than a report: it says what the
 * value must be, never what is wrong with it, because the operator is about to retype it. a
 * figure it echoes is written the way the operator wrote it (`formatMinorBrief` in
 * `$lib/donations/money.ts`), so `$20` and never a `$20.00` nobody typed. a message that repeats
 * the label reads it twice, and a message that adds a consequence says what the screen already
 * shows. `$lib/contacts/input-schema.ts` and `src/routes/login.tsx` word theirs the same way, and
 * each states the word itself because the three schemas import from nothing in common.
 *
 * exported so ./input-schema.spec.ts asserts the sentence rather than a copy of it.
 */
export const REQUIRED = 'required';

/**
 * one rule per box, and the only place either stage states one.
 *
 * every rule is stated here rather than at each call site, because both stages read these and a
 * rule spelled twice is a rule that drifts.
 */
export const FORM_FIELD_RULES = {
	/**
	 * `.prefault('')` so a box that never arrived is refused by `.min(1)` below rather than by the
	 * type check above it, which is what keeps the giving group's cross-field rules running.
	 *
	 * conform strips an empty box to `undefined`, and `z.string()` meeting that pushes an issue that
	 * aborts the field — after which zod runs no object-level `.check()` at all, so a create screen
	 * submitted with a blank name would say nothing about the two bounds being the wrong way round
	 * until the name was fixed. prefaulting to `''` runs the same checks a typed-then-cleared box
	 * meets, and their issues continue.
	 *
	 * the sentence is unchanged either way: `REQUIRED` is both rules' message, so a box the body
	 * never carried reads the same as one left empty.
	 */
	name: z
		.string({ error: REQUIRED })
		.trim()
		.min(1, { error: REQUIRED })
		.max(MAX_FORM_NAME, { error: `must be at most ${MAX_FORM_NAME} characters` })
		.prefault(''),
	// the check constraint on `form.status` is derived from `FORM_STATUSES`, of which this is the
	// editable subset, so a value that passes here is one the database accepts by construction.
	// the message is stated rather than left to the default, which would list the values it
	// expected — those are column values, and CLAUDE.md keeps them off a screen. stated at the
	// schema level so it is also what a request carrying no status at all is told.
	status: z.enum(EDITABLE_FORM_STATUSES, { error: REQUIRED }),
	min_minor: amountBound(),
	max_minor: amountBound(),
	// what a donor gets back, blank on a form that gives nothing back. both are plain text here and
	// `benefitRule` below is the whole of the rule, because each half is measured against the other.
	benefit_description: z.string().prefault(''),
	benefit_value_minor: z.string().prefault(''),
	// the check constraint on `form.program_mode` is derived from `PROGRAM_MODES`, so a value that
	// passes here is one the database accepts by construction. the message is stated rather than
	// left to the default, which would list the values it expected — those are column values, and
	// CLAUDE.md keeps them off a screen. stated at the schema level so it is also what a request
	// carrying no mode at all is told.
	program_mode: z.enum(PROGRAM_MODES, { error: REQUIRED }),
	/**
	 * the cause a pinned form names, blank in the other two modes.
	 *
	 * the one field rule in this file that refuses nothing, and the blank is why: the box is in the
	 * tree in every mode and hidden in two of them
	 * (`$lib/admin/forms/program-fields.tsx`), so what a `none` form submits is the empty string and
	 * that is the value rather than a box left unfilled. `null` is what the column holds for it, so
	 * the shape is settled here and the mode decides the rest — `pinnedProgramRule` below.
	 *
	 * `.optional()` in front of the transform rather than `.prefault('')`, because conform strips
	 * an empty box to `undefined` and the two have to reach the same answer: a box the body never
	 * carried is refused by `mustArrive` (`$lib/server/conform.ts`) before this ever runs, so what
	 * is left for this to read is a blank one.
	 *
	 * no length cap and no shape check. an id is minted by the column's own `$defaultFn` and never
	 * typed, so what an operator can put here is one of the options the screen drew — and a body
	 * naming anything else is answered by the write, which reads the program before it pins to one
	 * (`$lib/server/forms/queries.ts`).
	 */
	program_id: z
		.string()
		.optional()
		.transform((value) => {
			const chosen = value?.trim() ?? '';
			return chosen === '' ? null : chosen;
		}),
	/**
	 * each removable chip submits one hidden checkbox named `allowed_origins`. no chips means
	 * no key, so `.prefault([])` supplies the empty list. the fixed donation page submits
	 * nothing because the deployment's own address is always allowed (`$lib/server/api/cors.ts`).
	 *
	 * the chips share one name, so `siteSentence` reports the result of `readOriginList`
	 * once for the group. amount rows have individual indexed names.
	 */
	allowed_origins: z.array(z.string()).check((ctx) => {
		const problem = screenProblem(readOriginList(ctx.value).problem);
		if (problem !== null) {
			ctx.issues.push({
				code: 'custom',
				input: ctx.value,
				message: siteSentence(problem),
				continue: true
			});
		}
	}),
	/**
	 * the deployer's pending address. saving before pressing Enter still adds it to the selected
	 * sites (`formInputValues` in `$lib/server/forms/form-input.ts`).
	 */
	new_site: z.string().optional(),
	/**
	 * the suggested amounts box, which is one `<input>` per amount in a repeating row editor.
	 *
	 * nothing but the shape is stated here, and the whole rule about what the boxes may hold is
	 * `suggestedAmountsRule` below. it cannot be a field rule: every amount is measured against the
	 * two gift bounds, and a `.check()` on this key cannot see a sibling.
	 *
	 * a row nobody typed into is an empty box, and the form layer strips one to `undefined` — so
	 * without the default here a bare `z.string()` element refuses the state both form screens are
	 * *drawn* in: a form suggesting no amounts opens with one blank row, and an operator who saves
	 * the group without touching it would be refused under that row's own key, with zod's sentence
	 * about a type. it is not the ban on a default standing in for a box that must arrive, which is about a
	 * key a body never carried: this row arrived, empty, and empty is what a row editor's spare box
	 * is. what happens to it is `readSuggestedAmounts` in ./amounts.ts, which drops it.
	 */
	suggested_amounts: z.array(z.string().default(''))
} as const;

/**
 * the boxes the giving group's rules about amounts read.
 *
 * narrower than any schema they are checked on, which is what lets one statement of a rule serve
 * them all: a payload carrying more keys than these is still a payload carrying these.
 */
type GivingBoxes = {
	min_minor: string;
	max_minor: string;
	suggested_amounts: string[];
};

/**
 * what a save is refused with while the two bounds are the wrong way round.
 *
 * one sentence for the browser and for `$lib/server/forms/form-input.ts`, which re-checks the pair
 * on the numbers it would store: the two sides cannot word the refusal differently.
 */
export const INVERTED_BOUNDS = 'must be larger than smallest gift';

/**
 * the two gift bounds the right way round, as one message under the largest gift.
 *
 * an inverted pair is a form that refuses every gift, and the browser says so before a round trip
 * does. keyed to `max_minor` because that is the box the sentence names; a pair has no field of
 * its own. an object-level check because it reads a sibling, which a `.check()` on a key cannot.
 *
 * only when both bounds parsed: a bound that did not is answered by its own box, and a pair with a
 * bound missing is not inverted, it is unset.
 *
 * `continue: true` because an issue pushed from a `.check()` stops every check chained after it,
 * and `suggestedAmountsRule` still has to measure the amounts: `parseFormGiving` in
 * `$lib/server/forms/form-input.ts` measures them whatever the bounds did, so a screen that skipped
 * them would call a save fine that the boundary then refuses.
 */
export function boundsRule(
	ctx: z.core.ParsePayload<Pick<GivingBoxes, 'min_minor' | 'max_minor'>>
): void {
	const minMinor = readAmount(ctx.value.min_minor, FORM_CURRENCY).minor;
	const maxMinor = readAmount(ctx.value.max_minor, FORM_CURRENCY).minor;
	if (minMinor !== null && maxMinor !== null && minMinor > maxMinor) {
		ctx.issues.push({
			code: 'custom',
			input: ctx.value.max_minor,
			path: ['max_minor'],
			message: INVERTED_BOUNDS,
			continue: true
		});
	}
}

/**
 * the boxes the benefit rule reads, narrower than any schema it is checked on, for the reason
 * `GivingBoxes` is.
 */
type BenefitBoxes = {
	min_minor: string;
	benefit_description: string;
	benefit_value_minor: string;
};

/**
 * what a donor gets back, both halves or neither, and never worth more than the smallest gift.
 *
 * the rules are `readBenefit` and `floorProblem` in ./benefit.ts, which `parseFormGiving` in
 * `$lib/server/forms/form-input.ts` reads too. what is added here is the box each message goes under.
 *
 * `continue: true` for the reason `boundsRule` gives: the suggested amounts still have to be
 * measured.
 */
export function benefitRule(ctx: z.core.ParsePayload<BenefitBoxes>): void {
	const refuse = (box: keyof BenefitBoxes, message: string | null | undefined) => {
		if (message === null || message === undefined) return;
		ctx.issues.push({
			code: 'custom',
			input: ctx.value[box],
			path: [box],
			message,
			continue: true
		});
	};
	const read = readBenefit(ctx.value.benefit_description, ctx.value.benefit_value_minor);
	refuse('benefit_description', read.problems.description);
	refuse('benefit_value_minor', read.problems.value);
	const { minor } = readAmount(ctx.value.min_minor, FORM_CURRENCY);
	refuse('min_minor', floorProblem(minor, read.benefit));
}

/**
 * the boxes the program group's one cross-field rule reads.
 *
 * narrower than either schema it is checked on, which is what lets one statement of the rule serve
 * both: a payload carrying more keys than these is still a payload carrying these.
 */
type ProgramBoxes = {
	program_mode: ProgramMode;
	program_id: string | null;
};

/**
 * a pinned form names a cause, as one message under the program box.
 *
 * the two boxes are one decision and the database says so — `form_program_pinned_check` in
 * `$lib/server/db/schema.ts` holds `program_id is not null` and `program_mode = 'pinned'` to the
 * same answer — so a half-made pair is a write the column would refuse with a constraint error and
 * a 500. it is caught here instead, in the browser, before a round trip.
 *
 * keyed to `program_id` because that is the box to fill in: the mode is the thing the operator
 * chose. an object-level check because it reads a sibling, which a `.check()` on a key cannot.
 *
 * only one direction is stated. the other half of the constraint — a mode that is not `pinned`
 * holding an id — is not a refusal at all: the box is hidden in those modes and submits whatever it
 * was drawn with, so the id is dropped rather than complained about, by the one thing that decides
 * what is stored (`parseFormProgram` in `$lib/server/forms/form-input.ts`). a message under a
 * control nobody can see is a refusal with no way out of it.
 *
 * `continue: true` because an issue pushed from a `.check()` stops every check chained after it,
 * and the giving group's rules still have to run: an operator who left the program box blank
 * would otherwise be told about their amounts one round trip later.
 */
export function pinnedProgramRule(ctx: z.core.ParsePayload<ProgramBoxes>): void {
	if (ctx.value.program_mode === 'pinned' && ctx.value.program_id === null) {
		ctx.issues.push({
			code: 'custom',
			input: ctx.value.program_id,
			path: ['program_id'],
			message: REQUIRED,
			continue: true
		});
	}
}

/**
 * every suggested amount measured against this form's own bounds, as one message under each box
 * that holds an offending figure.
 *
 * the rule is `readSuggestedAmounts` in ./amounts.ts and stays plain typescript there for the
 * reasons stated on it — the count cap must say nothing about the individual boxes, and the range
 * check is a comparison between three fields. what is added here is only the way the messages reach
 * a screen.
 *
 * an object-level check rather than a field rule, because the rule reads two siblings and a
 * `.check()` on the key cannot. pushed from here with an explicit `path`, an issue arrives under
 * the name the box that carries it was drawn with: `['suggested_amounts', 1]` is the row editor's
 * second input, `suggested_amounts[1]`, which is the one bracket a submitted body may hold
 * (`$lib/server/conform.ts`) and what `getFieldList()` reads that row's `errors` from. the count
 * cap keeps the bare group path, because the list holding too many is a fact about no one row.
 *
 * it stays here rather than moving to an action because the schema can state it, and because the
 * schema is what the browser runs too: a rule an action owns is a round trip the operator waits
 * for.
 *
 * the bounds are read back through `readAmount` rather than taken as numbers, because they are still
 * text at this point: `amountBound` above stops at the check and produces no number, so what this
 * rule is handed is what the boxes carried. a `null` from that read cannot be reached from here —
 * a bound that did not parse aborts, and an aborted field is why this never runs — and is passed
 * on rather than asserted away, because the rule below takes it from
 * `$lib/server/forms/form-input.ts` too and that side does reach it.
 *
 * whether it runs at all is carried by the abort flag on the other fields' issues, and that is a
 * decision rather than a default. zod does not run an object check over a value one of whose fields
 * aborted, and an issue pushed from a `.check()` aborts unless it says `continue: true` — so which
 * refusals silence this one is exactly which of them leave it off. the two bound rules keep it: a
 * mistyped bound makes this say nothing, because the ruler every amount is measured against is the
 * thing that could not be read, and telling an operator their amounts are out of a range nobody set
 * is a sentence about the wrong box. every other rule in this file sets `continue: true` for the
 * opposite reason: a bad origin has nothing to do with the amounts, and swallowing this message would
 * cost the operator a whole round trip to be told the second thing.
 *
 * `$lib/server/forms/form-input.ts` reaches the same function whatever the bounds did and is the
 * authority on what may be stored.
 *
 * an issue per offending row rather than one sentence naming them all, which the sites group beside
 * it cannot do: a chip shares its input name, where a row is an input with an indexed one. a
 * row's own message is what lets an operator read the refusal off the box they have to edit, and
 * `readSuggestedAmounts` numbers its rows by their position in the submitted list — blanks and
 * repeats skipped rather than renumbered — so the key names the box the figure is actually in.
 *
 * stated once and checked onto both schema assemblies below, the way `FORM_FIELD_RULES` above is one
 * statement of every field rule.
 */
export function suggestedAmountsRule(ctx: z.core.ParsePayload<GivingBoxes>): void {
	const minMinor = readAmount(ctx.value.min_minor, FORM_CURRENCY).minor;
	const maxMinor = readAmount(ctx.value.max_minor, FORM_CURRENCY).minor;
	const rows = ctx.value.suggested_amounts;
	const { problem, problems } = readSuggestedAmounts(rows, minMinor, maxMinor);
	if (problem !== null) {
		ctx.issues.push({
			code: 'custom',
			input: rows,
			path: ['suggested_amounts'],
			message: problem
		});
	}
	for (const refused of problems) {
		ctx.issues.push({
			code: 'custom',
			input: rows[refused.row],
			path: ['suggested_amounts', refused.row],
			message: refused.problem
		});
	}
}

/** the boxes the add-a-site rule reads. */
type OriginBoxes = { allowed_origins: string[]; new_site?: string | undefined };

/**
 * a site still typed in the add box, read the way the save will read it.
 *
 * object-level because the cap counts the selected sites and the typed one together, and a `.check()`
 * on the key cannot see a sibling. keyed `new_site`, the box the fundraiser typed into, so the
 * sentence stands under it. a site already selected is not a problem — the save adds nothing — so
 * the cap reads the list `readOriginList` would store, which counts it once.
 */
export function newSiteRule(ctx: z.core.ParsePayload<OriginBoxes>): void {
	const typed = ctx.value.new_site?.trim() ?? '';
	if (typed === '') return;
	const problem =
		readOriginList([typed]).problem ??
		(readOriginList([...ctx.value.allowed_origins, typed]).problem === ORIGIN_PROBLEMS.tooMany
			? ORIGIN_PROBLEMS.tooMany
			: null);
	if (problem !== null) {
		ctx.issues.push({
			code: 'custom',
			input: ctx.value.new_site,
			path: ['new_site'],
			message: siteSentence(problem),
			continue: true
		});
	}
}

/**
 * the blocks a donation form's boxes are grouped into, each one exactly the fields its own heading
 * covers.
 *
 * they are the shared half of two arrangements rather than a third list. the screen that makes a
 * form draws them all inside one `<form>` and posts them together; the screen that edits one posts
 * a group at a time, each from a `<form>` of its own, with the giving and benefit blocks in one
 * group. so the whole-form schema and the group schemas below are both assembled from these, and a
 * rule is stated once in `FORM_FIELD_RULES` above and grouped once here.
 *
 * how often a gift may repeat is in none of them and is not an input at all: what a donor may pick
 * is decided by whether this deployment's own processor account can collect a repeating gift
 * (`offeredCadences` in `$lib/server/forms/offered-cadences.ts`) and by whether the form gives
 * something back (`$lib/server/forms/published-config.ts`), so no box on either screen posts it.
 * the same move the rails made — see `$lib/forms/offered-rails.ts`.
 *
 * the defaults are the reason each block is a plain object rather than several `z.object` calls
 * merged: `.prefault()` and `.default()` belong to the field and travel with it into whichever
 * schema takes it, so an empty row editor answers for itself the same way on both screens.
 *
 * a required single-value text box takes `.prefault('')`, and what that buys is which rule refuses
 * an absent key. conform strips an empty box to `undefined`, and a `z.string()` meeting that aborts
 * the field — after which zod runs no object-level check at all, so the giving group's
 * cross-field rules would go silent on any submission that was also missing a name. `''` is what an
 * untouched box submits, so the prefaulted value meets the same `.min(1)` a cleared box does and an
 * empty POST is still a refusal, in the same words. `status` takes none: an enum has no blank to
 * stand in for, and its `<select>` posts a member.
 *
 * `.default('')` on one of them would be the failure that arrangement exists to avoid — it hands
 * its value back without ever running the check above it, so a body carrying no name would
 * validate as a form called nothing. the one `.default('')` in this file is a row of the amounts
 * editor rather than a box, argued on its own field block above.
 *
 * the two list fields take `.prefault([])` and not `.default([])`, and the difference is the whole
 * rule. a group with nothing in it — no selected site, no typed row — is absent from a submitted body
 * rather than empty, so something has to stand in; but `.default()` hands its value back without
 * ever running the check above it, so a rule that could refuse the empty list would never see it.
 * `.prefault([])` feeds it through the same check a rendered page's empty group meets.
 *
 * neither list refuses its empty value: a form suggesting no amounts is an ordinary form, and a form
 * on no site loads on this deployment's own donation page. so what `.prefault` buys on both is that
 * the empty list is answered by the field's own rule rather than by this line.
 */
const FORM_NAME_FIELDS = {
	name: FORM_FIELD_RULES.name,
	status: FORM_FIELD_RULES.status
} as const;

export const FORM_PROGRAM_FIELDS = {
	program_mode: FORM_FIELD_RULES.program_mode,
	program_id: FORM_FIELD_RULES.program_id
} as const;

export const FORM_GIVING_FIELDS = {
	min_minor: FORM_FIELD_RULES.min_minor,
	max_minor: FORM_FIELD_RULES.max_minor,
	suggested_amounts: FORM_FIELD_RULES.suggested_amounts.prefault([])
} as const;

/**
 * what a donor gets back, drawn in the giving group.
 *
 * a block of its own because the donation page's giving group leaves it out: a benefit stops the
 * form taking repeating gifts and several ways to pay, and that page is where all of them live.
 */
export const FORM_BENEFIT_FIELDS = {
	benefit_description: FORM_FIELD_RULES.benefit_description,
	benefit_value_minor: FORM_FIELD_RULES.benefit_value_minor
} as const;

const FORM_ORIGINS_FIELDS = {
	allowed_origins: FORM_FIELD_RULES.allowed_origins.prefault([]),
	new_site: FORM_FIELD_RULES.new_site
} as const;

/**
 * the create screen as it is submitted, and as the browser checks it before it is.
 *
 * flat, with no nested object, and that is not a style choice: a nested name posted against a flat
 * schema is discarded and the form still validates. `$lib/forms/definition.ts` holds the shape at
 * both ends rather than at the first submission (`$lib/server/conform.ts`) — its own type refuses a
 * nested output, and `defineForm` refuses a nested input when the form is stated. the two amount
 * bounds stay text here and `form-input.ts` is where the number comes out of them.
 *
 * every field and every default is the blocks above, so the create screen and the editor's groups
 * cannot disagree about what a box may hold.
 *
 * the giving group's three cross-field rules are checked onto this whole-form schema and onto the
 * group's own schema below, from the one statement of each above: the fields they read are in both,
 * and a rule stated twice is a rule that drifts. the pair rule goes first; `boundsRule` says why
 * the order matters.
 */
export const FORM_INPUT_FORM = z
	.object({
		...FORM_NAME_FIELDS,
		...FORM_PROGRAM_FIELDS,
		...FORM_GIVING_FIELDS,
		...FORM_BENEFIT_FIELDS,
		...FORM_ORIGINS_FIELDS
	})
	.check(pinnedProgramRule)
	.check(boundsRule)
	.check(benefitRule)
	.check(suggestedAmountsRule)
	.check(newSiteRule);

export type FormInputForm = z.infer<typeof FORM_INPUT_FORM>;

/**
 * a member submits selected sites only. their search text must never become a new site.
 * including `new_site` would make `defineForm` require a field the member never submits
 * (`$lib/server/conform.ts`).
 */
const FORM_MEMBER_ORIGINS_FIELDS = {
	allowed_origins: FORM_ORIGINS_FIELDS.allowed_origins
} as const;

/**
 * the create screen as a member submits it: the same fields without `new_site`. the rules are the
 * whole-form schema's, so the two cannot drift.
 */
export const FORM_INPUT_FORM_MEMBER = z
	.object({
		...FORM_NAME_FIELDS,
		...FORM_PROGRAM_FIELDS,
		...FORM_GIVING_FIELDS,
		...FORM_BENEFIT_FIELDS,
		...FORM_MEMBER_ORIGINS_FIELDS
	})
	.check(pinnedProgramRule)
	.check(boundsRule)
	.check(benefitRule)
	.check(suggestedAmountsRule);

/**
 * the four groups the screen that edits a form saves one at a time, as four schemas.
 *
 * assembled from the same `FORM_FIELD_RULES` and the same field blocks the whole-form schema
 * above is, which is the rule they exist under: a rule must not be spelled twice. the editor posts
 * one group at a time — a `<form>` element, a branch of the action and a write for each, which can
 * each fail on their own — so each action needs a schema covering its own fields and nothing
 * else. a group validated against the whole form would refuse a save because a box in a
 * different group, that this submission never carried, is blank.
 *
 * the ids these are validated under are stated as literals at each action, never derived
 * (`$lib/server/conform.ts`). an id derived from the schema's shape makes two structurally
 * identical groups one form, after which each action's response would update both forms on the
 * screen. see the `*_FORM_ID` constants in `src/routes/_app.admin.forms.$id.tsx`.
 *
 * the create screen keeps one form and one schema: a form that does not exist yet cannot have a
 * group saved against it, so `FORM_INPUT_FORM` above is what `../new/` validates.
 */
export const FORM_NAME_INPUT = z.object(FORM_NAME_FIELDS);
export const FORM_PROGRAM_INPUT = z.object(FORM_PROGRAM_FIELDS).check(pinnedProgramRule);
export const FORM_GIVING_INPUT = z
	.object({ ...FORM_GIVING_FIELDS, ...FORM_BENEFIT_FIELDS })
	.check(boundsRule)
	.check(benefitRule)
	.check(suggestedAmountsRule);
export const FORM_ORIGINS_INPUT = z.object(FORM_ORIGINS_FIELDS).check(newSiteRule);
/** the sites group as a member saves it, without `new_site`: `FORM_INPUT_FORM_MEMBER` says why. */
export const FORM_ORIGINS_MEMBER_INPUT = z.object(FORM_MEMBER_ORIGINS_FIELDS);

/** where a page's donation box opens, one checkbox each, absent when unticked. */
export const PAGE_SWITCH_FIELDS = {
	open_on_monthly: z.boolean().default(false),
	dedication_on: z.boolean().default(false)
} as const;

export type FormNameInput = z.infer<typeof FORM_NAME_INPUT>;
export type FormProgramInput = z.infer<typeof FORM_PROGRAM_INPUT>;
export type FormGivingInput = z.infer<typeof FORM_GIVING_INPUT>;
export type FormOriginsInput = z.infer<typeof FORM_ORIGINS_INPUT>;
