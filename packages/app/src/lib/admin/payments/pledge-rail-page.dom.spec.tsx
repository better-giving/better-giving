import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { PLEDGE_RAIL_FORMS } from '$lib/payments/pledge-rail-forms';
import * as ira from '../../../routes/_app.admin.payments.ira';
import * as stocks from '../../../routes/_app.admin.payments.stocks';

// the Stocks and IRA (QCD) pages, mounted under a stub whose action records each body it is sent and
// whose loader reads the rail back, so a press that lands redraws the page from the stored state as
// the real one does.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Rail = {
	readonly standing: 'on' | 'off' | 'not_set_up';
	readonly details: Readonly<Record<string, string>>;
};

const STOCK_DETAILS = {
	brokerage_name: 'Harbor Street Securities',
	dtc_number: '0164',
	account_number: 'Z12-345678',
	account_name: 'Cedar Fork Community Pantry Inc.'
};

const STOCK_NEW: Rail = {
	standing: 'not_set_up',
	details: { brokerage_name: '', dtc_number: '', account_number: '', account_name: '' }
};
const STOCK_ON: Rail = { standing: 'on', details: STOCK_DETAILS };
const IRA_NEW: Rail = {
	standing: 'not_set_up',
	details: { payee_name: '', mailing_address: '' }
};

const OFF_FORMS: readonly unknown[] = [PLEDGE_RAIL_FORMS.stockOff, PLEDGE_RAIL_FORMS.iraQcdOff];

/** an action that answers every press as the route does when it lands. */
const landing = (body: FormData, rail: Rail): [Rail, unknown] =>
	OFF_FORMS.includes(body.get(WHICH_FORM))
		? [{ ...rail, standing: 'off' }, { outcome: 'disabled' }]
		: [
				{
					standing: 'on',
					details: Object.fromEntries(
						Object.keys(rail.details).map((name) => [name, String(body.get(name))])
					)
				},
				{ outcome: 'saved' }
			];

/** `landing`, its answer held until `release` is called. */
function held() {
	let release: () => void = () => {};
	return {
		answer: (body: FormData, rail: Rail): [Rail, unknown] => {
			const [next, said] = landing(body, rail);
			return [next, new Promise((done) => (release = () => done(said)))];
		},
		release: () => act(async () => release())
	};
}

/** `check` held to until it passes, the router's own updates let land before each look. */
function until(check: () => void): Promise<void> {
	return vi.waitFor(async () => {
		await act(async () => {
			await new Promise((settle) => setTimeout(settle, 0));
		});
		check();
	});
}

/** a page over `stored`, which the action's `answer` may rewrite before it answers. */
async function page(route: typeof stocks | typeof ira, stored: Rail, answer = landing) {
	let rail = stored;
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			path: '/page',
			handle: route.handle,
			loader: () => rail,
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				const [next, said] = answer(body, rail);
				rail = next;
				return said;
			},
			Component: () => createElement(route.default as never, { loaderData: useLoaderData() }),
			HydrateFallback: () => null
		}
	]);
	const root = document.createElement('main');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: ['/page'] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	await until(() => expect(root.querySelector('form')).not.toBeNull());
	return { root, posted };
}

function box(root: HTMLElement, label: string): HTMLInputElement {
	const named = [...root.querySelectorAll('label')].find((one) => one.textContent === label);
	const found = named === undefined ? null : document.getElementById(named.htmlFor);
	if (!(found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement)) {
		throw new Error(`no box labelled ${label}`);
	}
	return found as HTMLInputElement;
}

const buttons = (root: HTMLElement) =>
	[...root.querySelectorAll('button')].map((one) => one.textContent);

function button(root: HTMLElement, name: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((one) => one.textContent === name);
	if (found === undefined) throw new Error(`no ${name} button`);
	return found;
}

async function type(target: HTMLInputElement, text: string): Promise<void> {
	await act(async () => {
		target.value = text;
		target.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** a press the reader makes, which leaves focus on what was pressed. */
async function press(target: HTMLElement): Promise<void> {
	await act(async () => {
		target.focus();
		target.click();
	});
}

/** a press that posts, waited for until the action has answered and the rail is read back. */
async function pressPosting(target: HTMLElement, posted: readonly FormData[]): Promise<void> {
	const before = posted.length;
	await press(target);
	await until(() => {
		expect(posted).toHaveLength(before + 1);
		expect(document.querySelector('[aria-busy="true"]')).toBeNull();
	});
}

const badge = (root: HTMLElement) => root.querySelector('.ds-badge')?.textContent ?? null;
const status = (root: HTMLElement) => root.querySelector('[role="status"]')?.textContent;
const alerts = (root: HTMLElement) =>
	[...root.querySelectorAll('[role="alert"]')].map((one) => one.textContent);

const STOCK_BOXES = {
	'Brokerage name': STOCK_DETAILS.brokerage_name,
	'DTC number': STOCK_DETAILS.dtc_number,
	'Account number': STOCK_DETAILS.account_number,
	'Account name': STOCK_DETAILS.account_name
};

describe('Enable', () => {
	it('flags every empty box, puts the caret in the first, and turns nothing on', async () => {
		const { root, posted } = await page(stocks, STOCK_NEW);
		await type(box(root, 'Brokerage name'), STOCK_DETAILS.brokerage_name);
		await press(button(root, 'Enable stocks'));

		for (const label of ['DTC number', 'Account number', 'Account name']) {
			expect(box(root, label).getAttribute('aria-invalid'), label).toBe('true');
		}
		expect(alerts(root)).toEqual(['required', 'required', 'required']);
		expect(box(root, 'Brokerage name').getAttribute('aria-invalid')).toBeNull();
		expect(document.activeElement).toBe(box(root, 'DTC number'));
		expect(posted).toHaveLength(0);
		expect(badge(root)).toBe('Not set up');
	});

	it('turns the rail on with the details, and says Saved until a box is edited', async () => {
		const { root, posted } = await page(stocks, STOCK_NEW);
		expect(buttons(root)).toEqual(['Enable stocks']);
		for (const [label, text] of Object.entries(STOCK_BOXES)) await type(box(root, label), text);
		await pressPosting(button(root, 'Enable stocks'), posted);
		await until(() => expect(status(root)).toBe('Saved'));

		expect(Object.fromEntries(posted[0] ?? [])).toEqual({
			[WHICH_FORM]: PLEDGE_RAIL_FORMS.stock,
			...STOCK_DETAILS
		});
		expect(badge(root)).toBeNull();
		expect(root.textContent).toContain('You mark each gift received when the shares arrive.');
		expect(buttons(root)).toEqual(['Disable stocks']);
		// the button pressed is gone, so the reader is put on the page's name.
		expect(document.activeElement).toBe(root.querySelector('h1'));

		await type(box(root, 'DTC number'), '0165');
		expect(buttons(root)).toEqual(['Save', 'Disable stocks']);
		expect(status(root)).toBe('');
	});
});

describe('Save', () => {
	it('stays, and says no Saved, over a box edited while it was out', async () => {
		// a save of the details already stored, so the landing moves no record and resets no box.
		const { answer, release } = held();
		const { root, posted } = await page(stocks, STOCK_ON, answer);
		await press(button(root, 'Save'));
		await until(() => expect(posted).toHaveLength(1));
		await type(box(root, 'DTC number'), '0165');
		await release();
		await until(() => expect(root.querySelector('[aria-busy="true"]')).toBeNull());

		expect(box(root, 'DTC number').value).toBe('0165');
		expect(buttons(root)).toEqual(['Save', 'Disable stocks']);
		expect(status(root)).toBe('');
	});

	it('keeps what was typed while a save that moves the record was out, the untouched boxes on the stored values', async () => {
		const { answer, release } = held();
		// the store writes the brokerage its own way, so the untouched box has a value of its own to take.
		const { root, posted } = await page(stocks, STOCK_ON, (body, rail) => {
			const [next, said] = answer(body, rail);
			return [
				{
					...next,
					details: { ...next.details, brokerage_name: 'Harbor Street Securities LLC' }
				},
				said
			];
		});
		await type(box(root, 'Account name'), 'Cedar Fork Pantry');
		await press(button(root, 'Save'));
		await until(() => expect(posted).toHaveLength(1));
		await type(box(root, 'DTC number'), '0165');
		await release();
		await until(() => {
			expect(root.querySelector('[aria-busy="true"]')).toBeNull();
			expect(box(root, 'Brokerage name').value).toBe('Harbor Street Securities LLC');
		});

		expect(box(root, 'DTC number').value).toBe('0165');
		expect(box(root, 'Account name').value).toBe('Cedar Fork Pantry');
		expect(status(root)).toBe('');

		// the next save sends what the boxes now hold.
		await press(button(root, 'Save'));
		await until(() => expect(posted).toHaveLength(2));
		expect(posted[1]?.get('dtc_number')).toBe('0165');
		expect(posted[1]?.get('brokerage_name')).toBe('Harbor Street Securities LLC');
		await release();
	});

	// Enter in IRA (QCD)'s one text box submits the form with no submit button mounted
	// (https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission):
	// a `submit` with no submitter, dispatched by hand, since happy-dom's `requestSubmit()` names one
	// the form does not own.
	const enter = (root: HTMLElement) =>
		act(async () => {
			root
				.querySelector('form')
				?.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
			for (let at = 0; at < 10; at += 1) await Promise.resolve();
		});

	it('sends nothing on Enter while Saved stands over the boxes it saved, or while a save is out', async () => {
		const { answer, release } = held();
		const { root, posted } = await page(ira, IRA_NEW, answer);
		await type(box(root, 'Payee name'), 'Cedar Fork Community Pantry Inc.');
		await type(box(root, 'Mailing address'), '412 Alder Lane, Suite 3\nCedar Fork, OR 97330');
		await press(button(root, 'Enable IRA (QCD)'));
		await until(() => expect(posted).toHaveLength(1));

		await enter(root);
		await release();
		await until(() => expect(status(root)).toBe('Saved'));
		await enter(root);
		expect(posted).toHaveLength(1);

		// an edit since is a submit that sends.
		await type(box(root, 'Payee name'), 'Cedar Fork Pantry');
		await enter(root);
		await until(() => expect(posted).toHaveLength(2));
		expect(posted[1]?.get('payee_name')).toBe('Cedar Fork Pantry');
		await release();
	});
});

it('says who can receive a QCD before IRA (QCD) is on and after, both boxes required', async () => {
	const { root, posted } = await page(ira, IRA_NEW);
	const closing =
		'Only public charities can receive a QCD, not private foundations or supporting organizations.';
	expect(root.textContent).toContain(closing);
	for (const label of ['Payee name', 'Mailing address']) {
		expect(box(root, label).getAttribute('aria-required'), label).toBe('true');
	}

	await type(box(root, 'Payee name'), 'Cedar Fork Community Pantry Inc.');
	await type(box(root, 'Mailing address'), '412 Alder Lane');
	await pressPosting(button(root, 'Enable IRA (QCD)'), posted);

	await until(() =>
		expect(root.textContent).toContain(
			`You mark each gift received when the check arrives. ${closing}`
		)
	);
});

describe('Disable', () => {
	it('turns the rail off and keeps the details, ready to enable again', async () => {
		const { root, posted } = await page(stocks, STOCK_ON);
		await pressPosting(button(root, 'Disable stocks'), posted);
		await until(() => expect(badge(root)).toBe('Off'));

		expect(posted.map((body) => body.get(WHICH_FORM))).toEqual([PLEDGE_RAIL_FORMS.stockOff]);
		expect(buttons(root)).toEqual(['Enable stocks']);
		expect(box(root, 'Account number').value).toBe(STOCK_DETAILS.account_number);
		expect(document.activeElement).toBe(root.querySelector('h1'));
	});

	it('leaves no Saved and no flagged box behind', async () => {
		const { root, posted } = await page(stocks, STOCK_ON);
		await pressPosting(button(root, 'Save'), posted);
		await until(() => expect(status(root)).toBe('Saved'));
		await type(box(root, 'DTC number'), '');
		await press(button(root, 'Save'));
		expect(alerts(root)).toEqual(['required']);

		await pressPosting(button(root, 'Disable stocks'), posted);
		await until(() => expect(badge(root)).toBe('Off'));

		expect(alerts(root)).toEqual([]);
		expect(status(root)).toBe('');
		expect(box(root, 'DTC number').value).toBe(STOCK_DETAILS.dtc_number);
	});
});

describe('a press that never reached the server', () => {
	/** an action refusing the first press, and landing every one after it. */
	function refusingFirst() {
		let presses = 0;
		return (body: FormData, rail: Rail): [Rail, unknown] => {
			presses += 1;
			if (presses > 1) return landing(body, rail);
			const result = { status: 'error', error: { '': ['Not saved. Try again.'] } };
			return [rail, { form: { id: String(body.get(WHICH_FORM)), result } }];
		};
	}

	it('is said by its own button, with focus kept there, until a press of the other lands', async () => {
		const { root, posted } = await page(stocks, STOCK_ON, refusingFirst());
		await pressPosting(button(root, 'Disable stocks'), posted);
		await until(() => expect(alerts(root)).toEqual(['Not saved. Try again.']));

		const said = (name: string) =>
			document.getElementById(button(root, name).getAttribute('aria-describedby') ?? '')
				?.textContent;
		expect(said('Disable stocks')).toBe('Not saved. Try again.');
		expect(said('Save')).toBeUndefined();
		expect(document.activeElement).toBe(button(root, 'Disable stocks'));

		await pressPosting(button(root, 'Save'), posted);
		await until(() => expect(status(root)).toBe('Saved'));
		expect(alerts(root)).toEqual([]);
	});

	it('goes with the rail turned off after a refused save', async () => {
		const { root, posted } = await page(stocks, STOCK_ON, refusingFirst());
		await pressPosting(button(root, 'Save'), posted);
		await until(() => expect(alerts(root)).toEqual(['Not saved. Try again.']));

		await pressPosting(button(root, 'Disable stocks'), posted);
		await until(() => expect(badge(root)).toBe('Off'));
		expect(alerts(root)).toEqual([]);
	});
});
