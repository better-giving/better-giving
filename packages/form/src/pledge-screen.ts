// a saved pledge's own block on the full-card screen: what was pledged, where it is sent, the
// controls that copy each value a donor hands on, the benefits panel, and the notice the screen
// carries.
//
// built once and patched, for the reason ./views.ts is. the words are the card's (`takeoverFor` in
// ./views.ts, off the rows in ./pledge.ts); what is here is the order they are read in and the Copy
// controls, which are the address screen's controls in a list rather than in a sentence
// (`run` in ./deposit.ts).
//
// the order is the screen's: the info notice heads the block, on the thank-you and on a pending
// screen whose pledge was saved again, where a donor who has already asked for the transfer reads it
// before the lead that says to ask. the error notice stands under the panel it follows on the pending
// screen, directly over the press it asks the donor to make again.

import { type GlyphName, glyph } from './glyph';
import type { PledgeRail } from './embed/rails';
import type { PledgeRow } from './pledge';
import { part } from './parts';

/** a notice the registry's notice card draws (../registry/styles/notice-card-css.usage.md). */
export type PledgeNotice = {
	readonly tone: 'info' | 'destructive';
	readonly title: string;
	/** one fact each, a paragraph of its own under the title. */
	readonly lines: readonly NoticeLine[];
};

/** a notice's line, `opening` the bold words that say which donor the rest of it is for. */
export type NoticeLine = { readonly opening?: string; readonly words: string };

/** a notice as one string, for the card's live region (`pledgedScreen` in ./views.ts). */
export function spokenNotice(notice: PledgeNotice): string {
	const lines = notice.lines.map(({ opening, words }) =>
		opening === undefined ? words : `${opening} ${words}`
	);
	return [`${notice.title}.`, ...lines].join(' ');
}

/** the benefits panel's words. */
export type Benefits = { readonly title: string; readonly body: string; readonly fine: string };

/**
 * each pledge rail's benefits panel, word for word as the PM and legal approved it: a claim changes
 * only with their approval, and neither panel states a figure.
 */
export const BENEFITS: Readonly<Record<PledgeRail, Benefits>> = {
	stock: {
		title: 'Benefits of donating appreciated stock',
		body: 'If you itemize and give shares you have held for more than a year, you may be able to deduct their market value on the day of the gift, and you generally avoid the capital gains tax you would owe if you sold them. Deduction limits apply.',
		fine: 'This is general information, not tax advice. Talk to your tax adviser about your own situation.'
	},
	ira_qcd: {
		title: 'Benefits of giving from an IRA',
		body: 'If you are 70½ or older, you can give up to the IRS yearly limit from your traditional IRA. Your IRA custodian must pay us directly, not you and not a donor-advised fund. It can count toward any required minimum distribution and isn’t added to your taxable income (you can’t also deduct it).',
		fine: 'This is general information, not tax advice. Talk to your tax adviser or IRA custodian about your own situation.'
	}
};

/** the block's words for one screen, as the card writes them. */
export type PledgeScreen = {
	readonly notice: PledgeNotice | null;
	/** what the donor does next, then when the gift counts. `null` on the thank-you. */
	readonly lead: readonly [instruction: string, fact: string] | null;
	readonly summary: readonly PledgeRow[];
	/** where the gift is sent. */
	readonly details: readonly PledgeRow[];
	readonly benefits: Benefits | null;
};

export type PledgeView = {
	readonly root: HTMLElement;
	/** the block patched to `screen`, or taken off the card where it is `null`. */
	update(screen: PledgeScreen | null): void;
};

/** what a Copy control last reported, as `data-outcome` on it, which picks the face it shows. */
type CopyOutcome = 'ready' | 'copied' | 'failed';

/**
 * the benefits panel: a title, the claim, and the fine print under it. a heading at `level`, so it
 * sits one rank under whatever heading the panel stands below.
 */
export function benefitsPanel(doc: Document, benefits: Benefits, level: 'h3' | 'h4'): HTMLElement {
	const title = doc.createElement(level);
	title.className = 'benefits-title';
	title.textContent = benefits.title;
	const body = doc.createElement('p');
	body.className = 'benefits-body';
	body.textContent = benefits.body;
	const fine = doc.createElement('p');
	fine.className = 'benefits-fine';
	fine.textContent = benefits.fine;
	const panel = doc.createElement('div');
	panel.className = 'benefits';
	panel.append(title, body, fine);
	return panel;
}

export function createPledgeBlock(
	doc: Document,
	/** the card's live region, for the one sentence a Copy says (`say` in ./views.ts). */
	say: (words: string) => void
): PledgeView {
	const make = <K extends keyof HTMLElementTagNameMap>(
		tag: K,
		className: string,
		children: readonly (Node | string)[] = []
	): HTMLElementTagNameMap[K] => {
		const element = doc.createElement(tag);
		if (className !== '') element.className = className;
		element.append(...children);
		return element;
	};

	const noticeLine = ({ opening, words }: NoticeLine): HTMLElement =>
		make(
			'p',
			'notice-line',
			opening === undefined ? [words] : [make('span', 'notice-opening', [opening]), ` ${words}`]
		);

	/**
	 * one notice, in its tone, and no live region of its own. a role set in the patch that shows the
	 * card is a region created and filled in one breath, which assistive technology drops
	 * (`createAnnouncer` in ./views.ts); its words are said by the card's own region instead, which is
	 * already on the page (`announce` and `arrival` in `pledgedScreen`, ./views.ts).
	 */
	const notice = (id: string) => {
		const icon = make('span', 'ds-notice-card-icon');
		icon.setAttribute('aria-hidden', 'true');
		const title = make('p', 'ds-notice-card-title');
		title.id = id;
		const body = make('div', 'ds-notice-card-body');
		const node = make('section', 'ds-notice-card', [
			icon,
			make('div', 'ds-notice-card-content', [make('div', 'ds-notice-card-text', [title, body])])
		]);
		node.setAttribute('aria-labelledby', id);
		node.hidden = true;
		let drawn = '';
		return {
			node,
			set(next: PledgeNotice | null) {
				node.hidden = next === null;
				if (next === null) return;
				const mark: GlyphName = next.tone === 'info' ? 'info' : 'alert';
				node.className = `ds-notice-card ds-notice-card-${next.tone}`;
				icon.replaceChildren(glyph(doc, mark, 'notice-glyph'));
				if (title.textContent !== next.title) title.textContent = next.title;
				const key = JSON.stringify(next.lines);
				if (key === drawn) return;
				drawn = key;
				body.replaceChildren(...next.lines.map(noticeLine));
			}
		};
	};

	/**
	 * the control that copies one value: the copy mark alone, named `Copy {noun}` and described by the
	 * value, so what it copies is said after its name.
	 *
	 * it reports its own outcome in place — a tick, or the danger mark with the value selected so it
	 * can be copied by hand — and says it on the card's region, which is the only report a donor not
	 * looking at it gets. ready again once the caret leaves it. the same control and the same two
	 * sentences as the address screen's (`run` in ./deposit.ts).
	 */
	const copyControl = (row: PledgeRow & { readonly copy: string }, value: HTMLElement) => {
		const face = (outcome: CopyOutcome, mark: GlyphName) =>
			make('span', `copy-face ${outcome}`, [glyph(doc, mark, 'copy-glyph')]);
		const button = make('button', 'copy', [
			face('ready', 'copy'),
			face('copied', 'tick'),
			face('failed', 'alert')
		]);
		button.type = 'button';
		button.dataset.outcome = 'ready';
		button.setAttribute('part', part('action-quiet'));
		button.setAttribute('aria-label', `Copy ${row.copy}`);
		button.setAttribute('aria-describedby', value.id);
		const named = `${row.copy.charAt(0).toUpperCase()}${row.copy.slice(1)}`;
		const failed = (): void => {
			button.dataset.outcome = 'failed';
			say(`${named} not copied. It is selected so you can copy it.`);
			const selection = doc.getSelection();
			if (selection === null) return;
			const range = doc.createRange();
			range.selectNodeContents(value);
			selection.removeAllRanges();
			selection.addRange(range);
		};
		button.addEventListener('click', () => {
			const clipboard = doc.defaultView?.navigator.clipboard;
			if (clipboard === undefined) {
				failed();
				return;
			}
			clipboard.writeText(row.value).then(() => {
				button.dataset.outcome = 'copied';
				say(`${named} copied.`);
			}, failed);
		});
		button.addEventListener('blur', () => {
			button.dataset.outcome = 'ready';
		});
		return button;
	};

	const list = (className: string, prefix: string) =>
		createPledgeList(doc, className, prefix, copyControl);

	const topNotice = notice('pledge-notice-top');
	const footNotice = notice('pledge-notice-foot');
	const instruction = make('p', 'pledge-instruction');
	const fact = make('p', 'pledge-fact');
	const lead = make('div', 'pledge-lead', [instruction, fact]);
	const summary = list('pledge-summary', 'pledge-summary');
	const details = list('pledge-details', 'pledge-detail');
	const benefits = make('div', 'pledge-benefits');
	let benefitsDrawn = '';

	const root = make('div', 'pledge', [
		topNotice.node,
		lead,
		summary.node,
		details.node,
		benefits,
		footNotice.node
	]);
	root.hidden = true;

	return {
		root,
		update(screen) {
			root.hidden = screen === null;
			if (screen === null) return;
			topNotice.set(screen.notice?.tone === 'info' ? screen.notice : null);
			footNotice.set(screen.notice?.tone === 'destructive' ? screen.notice : null);
			lead.hidden = screen.lead === null;
			const [next, counts] = screen.lead ?? ['', ''];
			if (instruction.textContent !== next) instruction.textContent = next;
			if (fact.textContent !== counts) fact.textContent = counts;
			summary.set(screen.summary);
			details.set(screen.details);
			benefits.hidden = screen.benefits === null;
			const key = JSON.stringify(screen.benefits);
			if (screen.benefits !== null && key !== benefitsDrawn) {
				benefitsDrawn = key;
				benefits.replaceChildren(benefitsPanel(doc, screen.benefits, 'h3'));
			}
		}
	};
}

/** a pledge list as `createPledgeList` builds it. */
export type PledgeList = {
	readonly node: HTMLElement;
	/** the rows drawn, or the list taken off where they are `null`. */
	set(rows: readonly PledgeRow[] | null): void;
};

/**
 * a list of rows, as `<dt>` and `<dd>` pairs in one `<div>` each, rebuilt when its rows change. the
 * pledge screens' lists, and the review step's for a stock gift (`stockSummary` in ./views.ts).
 *
 * a row's `<div>` may hold its `<dt>` and `<dd>` and nothing else
 * (https://html.spec.whatwg.org/multipage/grouping-content.html#the-dl-element), so a Copy stands
 * in the `<dd>` after the value's own `<span>`, which is what the Copy is described by and selects.
 * `prefix` names the values' ids, so two lists on one card hold none in common.
 */
export function createPledgeList(
	doc: Document,
	className: string,
	prefix: string,
	copyControl?: (row: PledgeRow & { readonly copy: string }, value: HTMLElement) => HTMLElement
): PledgeList {
	const make = (tag: string, name: string, children: readonly (Node | string)[]): HTMLElement => {
		const element = doc.createElement(tag);
		element.className = name;
		element.append(...children);
		return element;
	};
	const node = make('dl', `pledge-list ${className}`, []);
	let drawn = '';
	return {
		node,
		set(rows) {
			node.hidden = rows === null;
			const key = JSON.stringify(rows);
			if (rows === null || key === drawn) return;
			drawn = key;
			node.replaceChildren(
				...rows.map((row, at) => {
					const text = make('span', 'pledge-text', [row.value]);
					text.id = `${prefix}-${at}`;
					const value = make('dd', row.mono === true ? 'pledge-value mono' : 'pledge-value', [
						text
					]);
					const { copy } = row;
					if (copy !== undefined && copyControl !== undefined) {
						value.append(copyControl({ ...row, copy }, text));
					}
					return make('div', 'pledge-row', [make('dt', 'pledge-label', [row.label]), value]);
				})
			);
		}
	};
}
