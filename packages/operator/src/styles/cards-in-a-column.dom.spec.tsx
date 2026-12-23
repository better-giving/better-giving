import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '../components/render.testing';
import { Column, List, Section } from '../components/shell/Layout.jsx';
import { PageHeading } from '../components/shell/PageHeading.jsx';
import { rulesIn, sheet } from './sheet-rule.testing';

// ./adm.css spaces a card by what stands before it in its column, and by nothing the markup says of
// itself: a selector that stopped matching would go on passing every other gate. so each rule is
// found in the sheet and its selector is matched against markup the real components drew, as
// ./group-in-a-group.dom.spec.tsx does.

const rules = rulesIn(sheet('adm.css'));

const spacing = rules
	.filter(({ stated }) => stated.has('margin-block-start') || stated.has('margin-block-end'))
	.map(({ selector }) => selector);

/** the one rule that opens with `start`. */
function rule(start: string): string {
	const [found, ...more] = spacing.filter((selector) => selector.startsWith(start));
	if (found === undefined || more.length > 0) throw new Error(`not one spacing rule: ${start}`);
	return found;
}

const UNDER_ANYTHING = rule('.adm-stack > :not(h1, .adm-vh, .adm-card');
const UNDER_A_CARD = rule('.adm-stack > :is(.adm-card');
const PRESSES =
	'.adm-stack > header:has(+ .adm-vh), .adm-stack > header:has(.adm-headpress), .adm-members__screen > header';
const LIST_UNDER_PRESSES = '.adm-stack > header:has(.adm-headpress) + .adm-list';

/** what `selector` reaches in a column holding `children`, by id. */
function reached(selector: string, children: ReactNode): string[] {
	const root = render(() => <Column>{children}</Column>, {});
	return Array.from(root.querySelectorAll(selector), (item) => item.id);
}

/** a card inside the form that saves it, as an editor draws one. */
const card = (id: string) => (
	<form id={id}>
		<Section card>
			<h2>{id}</h2>
		</Section>
	</form>
);

describe('a card in a column', () => {
	it('takes no step under the hidden heading, and gives the closer one to what stands under it', () => {
		const page = (
			<>
				<PageHeading title="Integrations" />
				{card('first')}
				{card('second')}
				<div id="none-yet">None yet.</div>
			</>
		);
		expect(reached(UNDER_ANYTHING, page)).toEqual([]);
		expect(reached(UNDER_A_CARD, page)).toEqual(['second', 'none-yet']);
	});

	it('takes the wider step under a sentence', () => {
		const page = (
			<>
				<p>Only admins can change these.</p>
				{card('first')}
			</>
		);
		expect(reached(UNDER_ANYTHING, page)).toEqual(['first']);
		expect(reached(UNDER_A_CARD, page)).toEqual([]);
	});

	it('takes no wider step under a region that takes no room', () => {
		const page = (
			<>
				<PageHeading title="Donations" primary={<button type="button">Add donation</button>} />
				<p role="status" className="adm-vh" />
				{card('first')}
			</>
		);
		expect(reached(UNDER_ANYTHING, page)).toEqual([]);
	});

	it('leaves a dialog after it to its own margins', () => {
		const page = (
			<>
				{card('first')}
				<dialog id="key" />
			</>
		);
		expect(reached(UNDER_A_CARD, page)).toEqual([]);
	});

	it('takes the same steps with no form round it', () => {
		const page = (
			<>
				<p>Only admins can change these.</p>
				<Section card>First</Section>
				<Section card>Second</Section>
			</>
		);
		const words = (selector: string) =>
			Array.from(
				render(() => <Column>{page}</Column>, {}).querySelectorAll(selector),
				(item) => item.textContent
			);
		expect(words(UNDER_ANYTHING)).toEqual(['First']);
		expect(words(UNDER_A_CARD)).toEqual(['Second']);
	});
});

describe('a page’s row of presses', () => {
	const page = (body: ReactNode, presses?: ReactNode) => (
		<>
			<PageHeading title="Programs" primary={presses} />
			{body}
		</>
	);
	const press = (
		<div className="adm-headpress">
			<button type="button">Create program</button>
		</div>
	);

	it('steps away from whatever stands under it, and further from a list', () => {
		expect(spacing).toEqual(expect.arrayContaining([PRESSES, LIST_UNDER_PRESSES]));
		expect(reached(PRESSES, page(<p>None yet.</p>, press))).toHaveLength(1);
		expect(reached(LIST_UNDER_PRESSES, page(<p>None yet.</p>, press))).toEqual([]);
		expect(reached(LIST_UNDER_PRESSES, page(<List>rows</List>, press))).toHaveLength(1);
	});

	it('steps away from what stands under a region said to a screen reader alone', () => {
		const gifts = (
			<>
				<PageHeading title="Donations" primary={<button type="button">Add donation</button>} />
				<p role="status" className="adm-vh" />
				<p>No gifts yet.</p>
			</>
		);
		expect(reached(PRESSES, gifts)).toHaveLength(1);
	});

	it('steps away on Members when the header holds a link alone', () => {
		const column = (className: string) => (
			<div className={className}>
				<PageHeading
					title="Members"
					secondary={[{ label: 'Change your password', href: '/admin/members/password' }]}
				/>
				<p>ada@example.org</p>
			</div>
		);
		const steps = (className: string) =>
			render(() => column(className), {}).querySelectorAll(PRESSES).length;
		expect(steps('adm-stack adm-members__screen')).toBe(1);
		expect(steps('adm-stack')).toBe(0);
	});

	it('is no row on a page without presses', () => {
		expect(reached(PRESSES, page(<List>rows</List>))).toEqual([]);
		expect(reached(LIST_UNDER_PRESSES, page(<List>rows</List>))).toEqual([]);
	});
});

describe('the heading over a card’s contents', () => {
	const sized = rules
		.filter(({ stated }) => stated.get('font-size') === 'var(--admin-cardhead-size)')
		.map(({ selector }) => selector)
		.join(', ');

	it('takes the card’s size alone, in a head, in a row, beside a switch and over a field', () => {
		const inside = (
			<Section card>
				<h2 id="alone">Name and status</h2>
				<div className="adm-record__head">
					<h2 id="head">Waiting to arrive</h2>
				</div>
				<div className="adm-rowcard">
					<div>
						<h2 id="row-with-hint">End campaign</h2>
					</div>
				</div>
				<div className="adm-rowcard">
					<h2 id="row">Delete campaign</h2>
				</div>
				<div className="adm-switchhead">
					<h2 id="switched">Donor-advised funds</h2>
				</div>
				<div className="ds-field">
					<div className="adm-fieldset">
						<h2 id="field">Sites</h2>
					</div>
				</div>
				<h2 id="settings" className="adm-cardtitle">
					QR code
				</h2>
			</Section>
		);
		expect(reached(sized, inside)).toEqual([
			'alone',
			'head',
			'row-with-hint',
			'row',
			'switched',
			'field'
		]);
	});
});
