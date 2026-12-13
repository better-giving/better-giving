// lengths read out of this package's own stylesheets as text, for code that has to know how tall
// something the sheets draw will stand before anything is laid out (`firstStepHeight` in
// ../embed/reservation.ts). the sheets stay the one source: a step moved in ./tokens.css or a rule
// moved in ./layout.css is a step the reckoning follows, with no copy of the number here.
//
// a reader for the shapes these sheets are written in and no more: a rule's selector list and its
// declarations, a rule inside one `@container` or `@media` block, and the length functions the
// tokens use — `var()` with or without a fallback, `calc()`, `min()`, `max()`, `clamp()`, and `px`,
// `em` and `rem`. a rule it cannot find, or a value it cannot read, throws and names it.

/** the sheet with its comments taken out, which is where a `{` in prose would otherwise land. */
function uncommented(sheet: string): string {
	return sheet.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** the text between the brace that opens at `from` and the one that closes it. */
function blockAt(sheet: string, from: number): string {
	let depth = 0;
	for (let at = from; at < sheet.length; at += 1) {
		if (sheet[at] === '{') depth += 1;
		else if (sheet[at] === '}') {
			depth -= 1;
			if (depth === 0) return sheet.slice(from + 1, at);
		}
	}
	throw new Error('a block opened and never closed');
}

type Declarations = Readonly<Record<string, string>>;

/** every rule in `sheet`, in order, read inside the block `condition` opens where one is named. */
function rules(
	sheet: string,
	condition: string | undefined
): { readonly selectors: readonly string[]; readonly declarations: Declarations }[] {
	let text = uncommented(sheet);
	if (condition !== undefined) {
		const at = text.indexOf(condition);
		if (at === -1) throw new Error(`no block opens at ${condition}`);
		text = blockAt(text, text.indexOf('{', at));
	}
	return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
		selectors: (selectors ?? '').split(',').map((name) => name.trim().replace(/\s+/g, ' ')),
		declarations: Object.fromEntries(
			(body ?? '')
				.split(';')
				.map((line) => line.trim())
				.filter((line) => line.includes(':'))
				.map((line) => {
					const colon = line.indexOf(':');
					return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
				})
		)
	}));
}

/**
 * the declarations of the first rule in `sheet` whose selector list holds `selector`, read inside
 * the block `condition` opens where one is named (`@container donate (min-width: …)`).
 */
export function declarations(sheet: string, selector: string, condition?: string): Declarations {
	const found = rules(sheet, condition).find((rule) => rule.selectors.includes(selector));
	if (found === undefined) {
		throw new Error(`no rule for ${selector}${condition === undefined ? '' : ` in ${condition}`}`);
	}
	return found.declarations;
}

/** `property` as the first rule for `selector` that declares it states it. */
export function declared(
	sheet: string,
	selector: string,
	property: string,
	condition?: string
): string {
	const found = rules(sheet, condition).find(
		(rule) => rule.selectors.includes(selector) && property in rule.declarations
	);
	const value = found?.declarations[property];
	if (value === undefined) throw new Error(`no rule for ${selector} declares ${property}`);
	return value;
}

/**
 * what each condition opened by `opening` compares against, in order: `calc(26em - 2px)` out of
 * `@container donate (min-width: calc(26em - 2px))`.
 */
export function conditionsOf(sheet: string, opening: string): readonly string[] {
	const text = uncommented(sheet);
	const found: string[] = [];
	for (let at = text.indexOf(opening); at !== -1; at = text.indexOf(opening, at + 1)) {
		let depth = 1;
		let end = at + opening.length;
		for (; end < text.length && depth > 0; end += 1) {
			if (text[end] === '(') depth += 1;
			else if (text[end] === ')') depth -= 1;
		}
		if (depth > 0) throw new Error(`the condition at ${opening} never closes`);
		found.push(text.slice(at + opening.length, end - 1).trim());
	}
	return found;
}

/** a shorthand's first value: `var(--_border)` out of `var(--_border) solid var(--_n6)`. */
export function firstOf(shorthand: string): string {
	return valuesOf(shorthand)[0] ?? shorthand;
}

/** a shorthand's last value: a `gap`'s column gap, which is its row gap where it states one. */
export function lastOf(shorthand: string): string {
	return valuesOf(shorthand).at(-1) ?? shorthand;
}

/** the values a shorthand lists, split on the spaces no parenthesis holds. */
function valuesOf(shorthand: string): string[] {
	const found: string[] = [];
	let depth = 0;
	let start = 0;
	for (let at = 0; at <= shorthand.length; at += 1) {
		const char = shorthand[at] ?? ' ';
		if (char === '(') depth += 1;
		else if (char === ')') depth -= 1;
		else if (depth === 0 && /\s/.test(char)) {
			if (at > start) found.push(shorthand.slice(start, at));
			start = at + 1;
		}
	}
	return found;
}

/** the sizes `em` and `rem` resolve against where the value is used. */
export type FontSizes = { readonly em: number; readonly rem: number };

/** `value` substituted from `scope` and resolved to px, or to a bare number where it has no unit. */
export function px(
	value: string,
	scope: Readonly<Record<string, string>>,
	sizes: FontSizes
): number {
	const source = substitute(value, scope);
	let at = 0;

	const peek = (): string => source.slice(at).trimStart()[0] ?? '';
	const skip = (): void => {
		while (/\s/.test(source[at] ?? '')) at += 1;
	};
	const take = (token: string): void => {
		skip();
		if (!source.startsWith(token, at)) throw new Error(`expected ${token} at ${at} in ${source}`);
		at += token.length;
	};

	function args(): number[] {
		take('(');
		const read = [sum()];
		while (peek() === ',') {
			take(',');
			read.push(sum());
		}
		take(')');
		return read;
	}

	function factor(): number {
		skip();
		const name = /^[a-z]+(?=\()/.exec(source.slice(at))?.[0];
		if (name !== undefined) {
			at += name.length;
			const read = args();
			const [low = Number.NaN, middle = Number.NaN, high = Number.NaN] = read;
			if (name === 'calc' && read.length === 1) return low;
			if (name === 'max') return Math.max(...read);
			if (name === 'min') return Math.min(...read);
			if (name === 'clamp' && read.length === 3) return Math.min(Math.max(middle, low), high);
			throw new Error(`no reading of ${name}() in ${source}`);
		}
		if (peek() === '(') {
			take('(');
			const inner = sum();
			take(')');
			return inner;
		}
		if (peek() === '-') {
			take('-');
			return -factor();
		}
		const number = /^(\d*\.?\d+)(px|rem|em)?/.exec(source.slice(at));
		if (number === null) throw new Error(`no length at ${at} in ${source}`);
		at += number[0].length;
		const figure = Number(number[1]);
		if (number[2] === 'em') return figure * sizes.em;
		if (number[2] === 'rem') return figure * sizes.rem;
		return figure;
	}

	function product(): number {
		let value = factor();
		for (let next = peek(); next === '*' || next === '/'; next = peek()) {
			take(next);
			value = next === '*' ? value * factor() : value / factor();
		}
		return value;
	}

	function sum(): number {
		let value = product();
		for (let next = peek(); next === '+' || next === '-'; next = peek()) {
			take(next);
			value = next === '+' ? value + product() : value - product();
		}
		return value;
	}

	const result = sum();
	skip();
	if (at !== source.length) throw new Error(`more than one length in ${source}`);
	return result;
}

/** every `var()` in `value` replaced by what `scope` holds for it, else by its fallback. */
function substitute(value: string, scope: Readonly<Record<string, string>>, depth = 0): string {
	if (depth > 20) throw new Error(`a custom property refers back to itself in ${value}`);
	const at = value.indexOf('var(');
	if (at === -1) return value;
	let close = at + 4;
	for (let open = 1; open > 0; close += 1) {
		if (value[close] === '(') open += 1;
		else if (value[close] === ')') open -= 1;
		if (close >= value.length) throw new Error(`var() never closes in ${value}`);
	}
	const inner = value.slice(at + 4, close - 1);
	const comma = inner.indexOf(',');
	const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
	const fallback = comma === -1 ? undefined : inner.slice(comma + 1).trim();
	const held = scope[name] ?? fallback;
	if (held === undefined) throw new Error(`nothing declares ${name}`);
	const replaced = `${value.slice(0, at)}(${substitute(held, scope, depth + 1)})${value.slice(close)}`;
	return substitute(replaced, scope, depth + 1);
}
