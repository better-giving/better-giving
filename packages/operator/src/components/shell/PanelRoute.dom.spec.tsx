import { describe, expect, it } from 'vitest';
import { render } from '../render.testing';
import { PanelRoute } from './PanelRoute.jsx';

/** a panel route's direct children in document order, as their tag name and text. */
function rows(root: HTMLElement): Array<{ tag: string; text: string }> {
	return [...(root.firstElementChild?.children ?? [])].map((node) => ({
		tag: node.tagName.toLowerCase(),
		text: node.textContent ?? ''
	}));
}

describe('PanelRoute landmark and strip ordering', () => {
	it('draws only the main region when no strips are given', () => {
		// a route handed no strip is a panel in the middle of the window and nothing over it. an
		// empty strip is a row above the panel with nothing in it, and the panel is centred in what
		// is left under a bar that is not there.
		const root = render(PanelRoute, { children: <h1>Sign in</h1> });

		expect(rows(root)).toEqual([{ tag: 'main', text: 'Sign in' }]);
	});

	it('draws the bar above the main region and preserves its children', () => {
		// the head is the first row because it is written first — ../../styles/adm.css places
		// nothing by name. a strip written after the panel is the panel centred against the wrong
		// half of the window.
		const root = render(PanelRoute, {
			bar: (
				<>
					<span>better-giving</span>
					<span>v0.4.1</span>
				</>
			),
			children: <h1>Sign in</h1>
		});

		const children = [...(root.firstElementChild?.children ?? [])];
		expect(children.map((node) => node.tagName.toLowerCase())).toEqual(['div', 'main']);
		expect(
			[...(children[0]?.querySelectorAll('span') ?? [])].map((node) => node.textContent)
		).toEqual(['better-giving', 'v0.4.1']);
		expect(children[1]?.textContent).toBe('Sign in');
	});

	it('draws the foot below the main region and nothing above it', () => {
		// the order is the whole of the assertion. a foot written before the panel would stand where
		// the head does, and ../../styles/adm.css tracks the rows by which strips are there rather
		// than by name — so a route carrying a foot alone hands the panel the row that grows and the
		// foot the one that does not.
		const root = render(PanelRoute, {
			foot: <a href="https://example.org">Elsewhere</a>,
			children: <h1>Sign in</h1>
		});

		expect(rows(root)).toEqual([
			{ tag: 'main', text: 'Sign in' },
			{ tag: 'div', text: 'Elsewhere' }
		]);
	});

	it('draws both strips, bar above and foot below the main region', () => {
		const root = render(PanelRoute, {
			bar: <span>better-giving</span>,
			foot: (
				<>
					<a href="https://example.org/one">One</a>
					<a href="https://example.org/two">Two</a>
				</>
			),
			children: <h1>Sign in</h1>
		});

		const children = [...(root.firstElementChild?.children ?? [])];
		expect(children.map((node) => node.tagName.toLowerCase())).toEqual(['div', 'main', 'div']);
		expect(children[0]?.textContent).toBe('better-giving');
		expect(children[1]?.textContent).toBe('Sign in');
		expect([...(children[2]?.querySelectorAll('a') ?? [])].map((node) => node.textContent)).toEqual(
			['One', 'Two']
		);
	});
});
