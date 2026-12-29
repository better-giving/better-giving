import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLoaderData, useLocation } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { matchStatus } from '../matching/status';
import {
	type FilingDetails,
	filingDetailsText,
	type GiftCommitmentView,
	type GiftPageView
} from '../server/matching/views';
import * as copy from './copy';
import { GiftPage, type GiftPageProps, type GiftPageResult } from './gift-page';

// a donor's page for one gift, as the donor meets it: which cards stand for which stamps, what the
// details say and what Copy details writes, and what each post sends. the view is built the way
// `readGiftPage` in $lib/server/matching/views.ts builds it, its copied text by the same function.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORG = 'Greenfield Food Bank';
const EMPLOYER = 'Northwind Logistics';
const ADDRESS = '1250 Mill Street, Suite 200, Cincinnati, OH 45202, United States';

const FILING: FilingDetails = {
	nonprofit: 'Greenfield Community Food Bank and Family Resource Network of Hamilton County, Inc.',
	ein: '84-2761093',
	mailingAddress: ADDRESS,
	amountMinor: 15000,
	givenMinor: 15000,
	currency: 'USD',
	givenAt: new Date('2026-11-12T15:00:00Z'),
	receiptSentAt: new Date('2026-11-12T15:01:00Z'),
	receiptEmail: 'maya.reyes@example.com'
};

type Stamps = {
	employer?: string | null;
	packSentAt?: Date | null;
	reminderDueAt?: Date | null;
	remindedAt?: Date | null;
	filedAt?: Date | null;
	matchedAt?: Date | null;
	voidedAt?: Date | null;
	refundedAt?: Date | null;
	filing?: Partial<FilingDetails>;
};

function view(stamps: Stamps = {}): GiftPageView {
	const filing = { ...FILING, ...stamps.filing };
	const row = {
		employer: stamps.employer ?? null,
		packSentAt: stamps.packSentAt ?? null,
		packFailedAt: null,
		remindedAt: stamps.remindedAt ?? null,
		filedAt: stamps.filedAt ?? null,
		matchedAt: stamps.matchedAt ?? null,
		voidedAt: stamps.voidedAt ?? null
	};
	return {
		...row,
		filing,
		copyText: filingDetailsText(filing),
		status: matchStatus(row),
		reminderDueAt: stamps.reminderDueAt ?? null,
		reminderPromised: (stamps.reminderDueAt ?? null) !== null,
		refundedAt: stamps.refundedAt ?? null
	};
}

const MONTHLY: GiftCommitmentView = {
	status: 'active',
	interval: 'monthly',
	amountMinor: 1769,
	currency: 'USD',
	nextChargeAt: new Date('2026-12-12T15:00:00Z'),
	unreachable: false
};

const NAMED: Stamps = {
	employer: EMPLOYER,
	packSentAt: new Date('2026-11-12T15:02:00Z'),
	reminderDueAt: new Date('2026-11-15T15:02:00Z')
};

async function mount(tree: ReactNode): Promise<HTMLElement> {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/** the page at its own address, with every post it makes recorded as the fields it sent. */
async function page(
	gift: GiftPageView,
	result?: GiftPageResult,
	commitment: GiftCommitmentView | null = null,
	confirmCancel = false,
	share?: GiftPageProps['share']
) {
	const posts: Record<string, string>[] = [];
	const Stub = createRoutesStub([
		{
			path: '/gift/:token',
			Component: () => (
				<GiftPage
					orgName={ORG}
					logo={null}
					look={{ brandColour: null }}
					gift={gift}
					commitment={commitment}
					confirmCancel={confirmCancel}
					share={share}
					result={result}
				/>
			),
			action: async ({ request }) => {
				const fields = await request.formData();
				posts.push(Object.fromEntries([...fields].map(([key, value]) => [key, String(value)])));
				return null;
			}
		}
	]);
	const root = await mount(<Stub initialEntries={['/gift/tok_1']} />);
	return { root, posts };
}

/**
 * the page as the route mounts it, `result` the action's own answer: each post is recorded, held
 * until `release` lets it answer, and answered with `answer`. a cancel that is done is cancelled in
 * the loader's next read, which lands after the answer does.
 */
async function answering(
	gift: GiftPageView,
	answer: GiftPageResult,
	commitment: GiftCommitmentView | null = null,
	address = '/gift/tok_1'
) {
	const posts: Record<string, string>[] = [];
	let cancelled = false;
	let release = () => {};
	const Stub = createRoutesStub([
		{
			path: '/gift/:token',
			Component: function Mounted() {
				const result = useActionData() as GiftPageResult | undefined;
				const read = useLoaderData() as { cancelled: boolean };
				const { search } = useLocation();
				return (
					<GiftPage
						orgName={ORG}
						logo={null}
						look={{ brandColour: null }}
						gift={gift}
						commitment={
							commitment !== null && read.cancelled
								? { ...commitment, status: 'cancelled', nextChargeAt: null }
								: commitment
						}
						confirmCancel={new URLSearchParams(search).get('confirm') === 'cancel'}
						result={result}
					/>
				);
			},
			loader: () => ({ cancelled }),
			action: async ({ request }) => {
				const fields = await request.formData();
				posts.push(Object.fromEntries([...fields].map(([key, value]) => [key, String(value)])));
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				cancelled = 'done' in answer && answer.done === 'cancel';
				return { ...answer };
			}
		}
	]);
	const root = await mount(<Stub initialEntries={[address]} />);
	return {
		root,
		posts,
		release: async () => {
			release();
			await flushed();
		}
	};
}

/**
 * the page with a loader that answers its first read at once and holds every later one until
 * `reload` lets it go, so a case can press while a post's answer is still landing.
 */
async function reloading(gift: GiftPageView) {
	const posts: Record<string, string>[] = [];
	let reads = 0;
	let reload = () => {};
	const Stub = createRoutesStub([
		{
			path: '/gift/:token',
			Component: () => (
				<GiftPage
					orgName={ORG}
					logo={null}
					look={{ brandColour: null }}
					gift={gift}
					commitment={null}
					confirmCancel={false}
				/>
			),
			loader: async () => {
				reads += 1;
				if (reads > 1) {
					await new Promise<void>((resolve) => {
						reload = resolve;
					});
				}
				return null;
			},
			action: async ({ request }) => {
				const fields = await request.formData();
				posts.push(Object.fromEntries([...fields].map(([key, value]) => [key, String(value)])));
				return null;
			}
		}
	]);
	const root = await mount(<Stub initialEntries={['/gift/tok_1']} />);
	return { root, posts, reload: () => reload() };
}

/** the cards the page stands, by their headings. */
function cards(root: HTMLElement): string[] {
	return [...root.querySelectorAll('h2')].map((heading) => heading.textContent ?? '');
}

function button(root: HTMLElement, words: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((node) => node.textContent === words);
	if (found === undefined) throw new Error(`no ${words} button`);
	return found;
}

/** the details as rows of label and value, a date's no-break spaces read as spaces. */
function rows(root: HTMLElement): [string, string][] {
	return [...root.querySelectorAll('dl > div')].map((row) => [
		row.querySelector('dt')?.textContent ?? '',
		(row.querySelector('dd')?.textContent ?? '').replaceAll('\u00a0', ' ')
	]);
}

function type(box: HTMLInputElement, value: string): void {
	act(() => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** the router's own promises, let through. */
async function flushed(): Promise<void> {
	for (let at = 0; at < 20; at += 1) await Promise.resolve();
}

async function press(node: HTMLElement): Promise<void> {
	await act(async () => {
		node.click();
		await flushed();
	});
}

/** a node's words, a no-break space read as a space. */
const plain = (node: Element | null) => (node?.textContent ?? '').replaceAll('\u00a0', ' ');

describe('the cards a gift’s stamps stand', () => {
	it('stands the details, the employer box and the filed press on a gift nobody has acted on', async () => {
		const { root } = await page(view());

		expect(root.querySelector('h1')?.textContent).toBe(copy.GIFT_HEADING);
		expect(cards(root)).toEqual([copy.FILING_HEADING, copy.EMPLOYER_HEADING, copy.FILED_HEADING]);
		expect(rows(root)).toEqual([
			['Nonprofit', FILING.nonprofit],
			['EIN', '84-2761093'],
			['Mailing address', ADDRESS],
			['Gift amount', '$150.00'],
			['Gift date', 'November 12, 2026'],
			['Receipt', 'Emailed to maya.reyes@example.com on November 12, 2026']
		]);
		expect(root.textContent).toContain('$150.00 on November 12, 2026');
		expect(plain(root)).toContain('Greenfield Food Bank is the nonprofit you file for.');
	});

	it('states one figure where nothing was refunded', async () => {
		const { root } = await page(view());

		expect(rows(root)).toContainEqual(['Gift amount', '$150.00']);
		expect(root.querySelector('.gift-sum')?.textContent).toBe('$150.00 on November 12, 2026');
		expect(root.textContent).not.toContain('after refunds');
	});

	it('states the amount to file beside what was given after a partial refund', async () => {
		const { root } = await page(view({ filing: { amountMinor: 10000 } }));

		expect(rows(root)).toContainEqual(['Amount to file', '$100.00']);
		expect(rows(root)).toContainEqual(['Amount given', '$150.00']);
		expect(root.querySelector('.gift-sum')?.textContent).toBe(
			'$100.00 after refunds, of $150.00 given on November 12, 2026'
		);
	});

	it('hides the details, the employer and the filed card on a refunded gift', async () => {
		const { root } = await page(
			view({
				...NAMED,
				voidedAt: new Date('2026-11-20T10:00:00Z'),
				refundedAt: new Date('2026-11-20T10:00:00Z')
			})
		);

		expect(cards(root)).toEqual(['Refunded on November 20, 2026']);
		expect(root.querySelector('dl')).toBeNull();
		expect(root.querySelector('form')).toBeNull();
		expect(root.textContent).toContain('Don’t submit this gift to an employer for matching.');
		expect(root.querySelector('.ds-badge')?.textContent).toBe(copy.GIFT_REFUNDED_BADGE);
	});

	it('states what was given on a gift refunded whole, beside the badge', async () => {
		const { root } = await page(
			view({ filing: { amountMinor: 0 }, refundedAt: new Date('2026-11-20T10:00:00Z') })
		);

		expect(root.querySelector('.gift-sum > span')?.textContent).toBe(
			'$150.00 on November 12, 2026'
		);
		expect(root.textContent).not.toContain('after refunds');
	});

	it('keeps the details on a voided gift and hides the employer and the filed card', async () => {
		const { root } = await page(view({ ...NAMED, voidedAt: new Date('2026-11-18T10:00:00Z') }));

		expect(cards(root)).toEqual([copy.GIFT_CLOSED_TITLE, copy.FILING_HEADING]);
		expect(root.querySelector('form')).toBeNull();
		expect(root.textContent).toContain('There is nothing more to file. Your receipt is unchanged.');
		expect(root.textContent).not.toContain(EMPLOYER);
	});

	it('draws no void reason, whatever reaches it beside the view', async () => {
		const reason = 'Duplicate of a gift already matched';
		const leaked = { ...view({ voidedAt: new Date('2026-11-18T10:00:00Z') }), voidReason: reason };
		const { root } = await page(leaked);

		expect(root.innerHTML).not.toContain(reason);
	});

	it('names no employer on any state where none was named', async () => {
		for (const stamps of [
			{},
			{ filedAt: new Date('2026-11-16T10:00:00Z') },
			{ matchedAt: new Date('2026-11-25T10:00:00Z') },
			{ voidedAt: new Date('2026-11-18T10:00:00Z') }
		]) {
			const { root } = await page(view(stamps));
			expect(root.innerHTML).not.toContain(EMPLOYER);
			expect(root.querySelector('.gift-employer')).toBeNull();
		}
	});

	it('says the press on a filed gift as a status row, with the employer still named', async () => {
		const { root } = await page(view({ ...NAMED, filedAt: new Date('2026-11-16T10:00:00Z') }));

		expect(cards(root)).toEqual([copy.FILING_HEADING, copy.EMPLOYER_HEADING]);
		const row = root.querySelector('[role="status"].gift-done');
		expect(row?.textContent).toBe(`${copy.markedFiled('November 16, 2026')}${copy.orgCanSee(ORG)}`);
		expect(root.querySelector('form')).toBeNull();
		// the reminder is not coming once the gift is filed, and the name is no longer changed here.
		expect(root.textContent).toContain(copy.employerEmailed('November 12', null));
		expect([...root.querySelectorAll('button')].map((node) => node.textContent)).toEqual([
			copy.COPY_DETAILS
		]);
	});

	it('draws no employer box on a gift matched with nobody named', async () => {
		const { root } = await page(view({ matchedAt: new Date('2026-11-25T10:00:00Z') }));

		expect(cards(root)).toEqual([copy.FILING_HEADING]);
		expect(root.querySelector('input[name="employer"]')).toBeNull();
		expect(root.querySelector('[role="status"].gift-done')?.textContent).toBe(
			copy.matchArrived(null, 'November 25, 2026')
		);
	});

	it('says a match arrived in the filed row’s place', async () => {
		const { root } = await page(view({ ...NAMED, matchedAt: new Date('2026-11-25T10:00:00Z') }));

		expect(root.querySelector('[role="status"].gift-done')?.textContent).toBe(
			copy.matchArrived(EMPLOYER, 'November 25, 2026')
		);
		expect(root.querySelector('form')).toBeNull();
	});
});

describe('the details', () => {
	it('sets the EIN in the code face and the amount in the text face', async () => {
		const { root } = await page(view());
		const value = (label: string) =>
			[...root.querySelectorAll('dl > div')]
				.find((row) => row.querySelector('dt')?.textContent === label)
				?.querySelector('dd');

		expect(value('EIN')?.className).toBe('gift-mono');
		expect(value('Gift amount')?.className).toBe('');
		expect(root.querySelector('.page-profile-ein-number')?.textContent).toBe('84-2761093');
		expect(root.querySelector('.gift-sum')?.querySelector('.gift-mono')).toBeNull();
	});

	it('leaves a profile with no mailing address out of the rows and out of the copied text', async () => {
		const writes: string[] = [];
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: async (text: string) => void writes.push(text) }
		});
		const { root } = await page(view({ filing: { mailingAddress: null } }));

		expect(rows(root).map(([label]) => label)).not.toContain('Mailing address');
		await press(button(root, copy.COPY_DETAILS));
		expect(writes).toHaveLength(1);
		expect(writes[0]).not.toContain('Mailing address');
		expect(writes[0]).toContain(`Nonprofit: ${FILING.nonprofit}`);
	});

	it('says Copied in a region on the page from its first paint', async () => {
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async () => {} } });
		const { root } = await page(view());
		const region = root.querySelector('.gift-card [role="status"]');
		expect(region?.textContent).toBe('');

		await press(button(root, copy.COPY_DETAILS));

		expect(root.querySelector('.gift-card [role="status"]')).toBe(region);
		expect(region?.textContent).toBe(copy.DETAILS_COPIED);
		// the press says it too, where a sighted donor's eye is.
		expect(button(root, copy.DETAILS_COPIED)).toBeDefined();
	});

	it('says a copy the browser refused', async () => {
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: async () => Promise.reject(new Error('denied')) }
		});
		const { root } = await page(view());

		await press(button(root, copy.COPY_DETAILS));

		expect(root.querySelector('.gift-card [role="status"]')?.textContent).toBe(
			copy.DETAILS_NOT_COPIED
		);
		expect(button(root, copy.DETAILS_NOT_COPIED)).toBeDefined();
		expect(() => button(root, copy.COPY_DETAILS)).toThrow();
	});
});

describe('the posts', () => {
	function box(root: HTMLElement): HTMLInputElement {
		const found = root.querySelector('input[name="employer"]');
		if (!(found instanceof HTMLInputElement)) throw new Error('no employer box');
		return found;
	}

	it('refuses Save employer on a blank box under the box, with the caret in it, posting nothing', async () => {
		const { root, posts } = await page(view());
		const save = button(root, copy.SAVE_EMPLOYER);

		// muted while blank, by the registry's `button.ds-btn[aria-disabled="true"]`, and pressable.
		expect(save.getAttribute('aria-disabled')).toBe('true');
		expect(save.hasAttribute('disabled')).toBe(false);
		expect(save.className).toBe('ds-btn ds-btn-primary');
		expect(root.querySelector('.ds-field-err')).toBeNull();
		type(box(root), '   ');
		expect(save.getAttribute('aria-disabled')).toBe('true');
		await press(save);

		expect(posts).toEqual([]);
		const refusal = root.querySelector('.ds-field-err');
		expect(refusal?.textContent).toBe(copy.EMPLOYER_BLANK);
		expect(box(root).getAttribute('aria-describedby')?.split(' ')).toContain(refusal?.id);
		expect(box(root).getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(box(root));

		// a name clears it as it is typed.
		type(box(root), EMPLOYER);
		expect(root.querySelector('.ds-field-err')).toBeNull();
		expect(box(root).hasAttribute('aria-invalid')).toBe(false);
		expect(save.hasAttribute('aria-disabled')).toBe(false);
	});

	it('describes a blank Save by the card hint, and drops it once a name is typed', async () => {
		const { root } = await page(view());
		const save = button(root, copy.SAVE_EMPLOYER);

		const hint = document.getElementById(save.getAttribute('aria-describedby') ?? '');
		expect(hint?.textContent).toBe(copy.EMPLOYER_HINT);
		expect(root.contains(hint)).toBe(true);

		type(box(root), EMPLOYER);
		expect(save.hasAttribute('aria-describedby')).toBe(false);
	});

	it('posts nothing for a blank Save pressed while an employer post is out, and Save stays unavailable', async () => {
		const { root, posts } = await reloading(view());

		type(box(root), EMPLOYER);
		await press(button(root, copy.SAVE_EMPLOYER));
		expect(posts).toEqual([{ intent: 'employer', employer: EMPLOYER }]);
		expect(button(root, copy.SAVE_EMPLOYER).getAttribute('aria-busy')).toBe('true');

		type(box(root), '');
		await press(button(root, copy.SAVE_EMPLOYER));

		expect(posts).toHaveLength(1);
		expect(button(root, copy.SAVE_EMPLOYER).getAttribute('aria-disabled')).toBe('true');
		expect(root.querySelector('.ds-field-err')?.textContent).toBe(copy.EMPLOYER_BLANK);
	});

	it('posts the filed press once while its answer is still landing', async () => {
		const { root, posts, reload } = await reloading(view());

		await press(button(root, copy.MARK_FILED));
		expect(button(root, copy.MARK_FILED).getAttribute('aria-busy')).toBe('true');
		await press(button(root, copy.MARK_FILED));
		expect(posts).toEqual([{ intent: 'filed' }]);

		await act(async () => {
			reload();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
		expect(button(root, copy.MARK_FILED).hasAttribute('aria-busy')).toBe(false);
	});

	it('posts once for two presses in one tick', async () => {
		const { root, posts } = await reloading(view());
		const filed = button(root, copy.MARK_FILED);

		await act(async () => {
			filed.form?.requestSubmit(filed);
			filed.form?.requestSubmit(filed);
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(posts).toEqual([{ intent: 'filed' }]);
	});

	it('posts the employer under its intent, and nothing else', async () => {
		const { root, posts } = await page(view());

		type(box(root), EMPLOYER);
		const save = button(root, copy.SAVE_EMPLOYER);
		expect(save.hasAttribute('aria-disabled')).toBe(false);
		await press(save);

		expect(posts).toEqual([{ intent: 'employer', employer: EMPLOYER }]);
	});

	it('posts the filed press as its intent alone', async () => {
		const { root, posts } = await page(view());

		await press(button(root, copy.MARK_FILED));

		expect(posts).toEqual([{ intent: 'filed' }]);
	});

	it('opens the box over a named employer on Change, holding the name, with the caret in it', async () => {
		const { root, posts } = await page(view(NAMED));
		expect(root.querySelector('.gift-employer')?.textContent).toContain(EMPLOYER);
		expect(root.textContent).toContain(copy.employerEmailed('November 12', 'November 15'));

		await press(button(root, copy.CHANGE_EMPLOYER));

		expect(box(root).value).toBe(EMPLOYER);
		expect(document.activeElement).toBe(box(root));
		type(box(root), 'Contoso');
		await press(button(root, copy.SAVE_EMPLOYER));
		expect(posts).toEqual([{ intent: 'employer', employer: 'Contoso' }]);
	});

	it.each([
		['Save employer', copy.SAVE_EMPLOYER, { done: 'employer' }],
		['I’ve filed it', copy.MARK_FILED, { done: 'filed' }]
	] as const)(
		'holds %s while its post is in flight, and sends one post for two presses',
		async (_, words, answer) => {
			const { root, posts, release } = await answering(view(), answer);
			if (words === copy.SAVE_EMPLOYER) type(box(root), EMPLOYER);
			const pressed = button(root, words);

			await press(pressed);
			expect(pressed.getAttribute('aria-busy')).toBe('true');
			expect(pressed.getAttribute('aria-disabled')).toBe('true');
			await press(pressed);
			expect(posts).toHaveLength(1);

			await act(async () => {
				release();
				for (let at = 0; at < 20; at += 1) await Promise.resolve();
			});
		}
	);

	it('closes the box on Cancel over the saved name, posting nothing, with the caret back on Change', async () => {
		const { root, posts } = await page(view(NAMED));

		await press(button(root, copy.CHANGE_EMPLOYER));
		type(box(root), 'Contoso');
		await press(button(root, copy.CANCEL_EMPLOYER));

		expect(root.querySelector('input[name="employer"]')).toBeNull();
		expect(root.querySelector('.gift-employer-name')?.textContent).toBe(EMPLOYER);
		expect(document.activeElement).toBe(button(root, copy.CHANGE_EMPLOYER));
		expect(posts).toEqual([]);
	});

	it('offers no Cancel where nobody is named yet', async () => {
		const { root } = await page(view());

		expect(() => button(root, copy.CANCEL_EMPLOYER)).toThrow();
	});

	it('closes the box on a save of the same name, says it saved, and puts the caret on the name', async () => {
		const { root, posts, release } = await answering(view(NAMED), { done: 'employer' });

		await press(button(root, copy.CHANGE_EMPLOYER));
		await press(button(root, copy.SAVE_EMPLOYER));
		await act(async () => {
			release();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(posts).toEqual([{ intent: 'employer', employer: EMPLOYER }]);
		expect(root.querySelector('input[name="employer"]')).toBeNull();
		const shown = root.querySelector('.gift-employer');
		expect(document.activeElement).toBe(shown);
		expect(shown?.textContent).toContain(copy.EMPLOYER_SAVED);
	});

	it('puts the caret on the row a filed post landed on', async () => {
		const { root } = await page(view({ filedAt: new Date('2026-11-16T10:00:00Z') }), {
			done: 'filed'
		});

		expect(document.activeElement).toBe(root.querySelector('.gift-done'));
	});

	it('states a refused employer under the box, tied to it, with the caret in it', async () => {
		const error = 'Name your employer in 200 characters or fewer.';
		const { root } = await page(view(), { intent: 'employer', error });
		const refusal = root.querySelector('.ds-field-err');

		expect(refusal?.textContent).toBe(error);
		expect(box(root).getAttribute('aria-describedby')?.split(' ')).toContain(refusal?.id);
		expect(box(root).getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(box(root));
	});

	it('states a refused filed press at the press', async () => {
		const error = 'That didn’t save. Try again.';
		const { root } = await page(view(), { intent: 'filed', error });
		const refusal = root.querySelector('.gift-refusal');

		expect(refusal?.textContent).toBe(error);
		expect(button(root, copy.MARK_FILED).getAttribute('aria-describedby')).toBe(refusal?.id);
	});
});

describe('the repeating gift', () => {
	const CANCEL = 'Cancel monthly gift';
	const KEEP = 'Keep monthly gift';
	const dialog = (root: HTMLElement) => root.querySelector('dialog');
	/** the dialog's own button, which says what the page's does. */
	const inDialog = (root: HTMLElement, words: string) => {
		const node = dialog(root);
		if (node === null) throw new Error('no dialog');
		return button(node, words);
	};
	const link = (root: HTMLElement, words: string) => {
		const found = [...root.querySelectorAll('a')].find((node) => node.textContent === words);
		if (found === undefined) throw new Error(`no ${words} link`);
		return found;
	};
	const alert = (root: HTMLElement) => root.querySelector('[role="alert"]');
	const said = (root: HTMLElement) => [...(alert(root)?.querySelectorAll('p') ?? [])].map(plain);
	const cancelledNotice = (root: HTMLElement) =>
		[...root.querySelectorAll('section')].find(
			(node) => node.querySelector('h2')?.textContent === 'Monthly gift cancelled'
		);
	/** Escape, as the browser hands it to an open dialog. */
	const pressEscape = (root: HTMLElement) =>
		act(() => {
			dialog(root)?.dispatchEvent(new Event('cancel', { cancelable: true }));
		});

	it('stands first with its amount and next day, and the cancel last on the page', async () => {
		const { root } = await page(view(), undefined, MONTHLY);
		expect(cards(root)[0]).toBe('Monthly gift');
		expect(rows(root).slice(0, 2)).toEqual([
			['Amount', '$17.69'],
			['Next charge', 'December 12, 2026']
		]);
		expect([...root.querySelectorAll('button')].at(-1)?.textContent).toBe(CANCEL);
	});

	it('leaves the next charge out while the processor has not said one', async () => {
		const { root } = await page(view(), undefined, { ...MONTHLY, nextChargeAt: null });
		expect(rows(root).map(([label]) => label)).not.toContain('Next charge');
		await press(button(root, CANCEL));
		expect(plain(dialog(root))).toContain('You won’t be charged $17.69 again.');
	});

	it('is still cancellable on a refunded gift', async () => {
		const refundedAt = new Date('2026-11-13T00:00:00Z');
		const { root } = await page(view({ refundedAt }), undefined, MONTHLY);
		expect(button(root, CANCEL)).toBeTruthy();
	});

	it('is still cancellable once its payments failed, since they can start again', async () => {
		const { root } = await page(view(), undefined, {
			...MONTHLY,
			status: 'lapsed',
			nextChargeAt: null
		});
		expect(cards(root)[0]).toBe('Your monthly gift stopped because payments failed');
		expect(root.textContent).toContain('can start again if your payment method works');
		await press(button(root, CANCEL));
		expect(plain(dialog(root))).toContain('Your $17.69 monthly charges won’t start again.');
	});

	it('offers no cancel once cancelled', async () => {
		const { root } = await page(view(), undefined, { ...MONTHLY, status: 'cancelled' });
		expect(cards(root)[0]).toBe('Monthly gift cancelled');
		expect(root.textContent).toContain('Nothing more will be charged.');
		const words = [...root.querySelectorAll('button')].map((node) => node.textContent);
		expect(words).not.toContain(CANCEL);
	});

	it('asks before it posts, on Keep, and Keep closes it with nothing sent', async () => {
		const { root, posts } = await page(view(), undefined, { ...MONTHLY, interval: 'yearly' });
		const opener = button(root, 'Cancel yearly gift');
		opener.focus();
		await press(opener);
		expect(plain(dialog(root))).toContain(
			'You won’t be charged $17.69 on December 12, 2026, or any year after.'
		);
		const keep = inDialog(root, 'Keep yearly gift');
		expect(document.activeElement).toBe(keep);
		await press(keep);
		expect(dialog(root)).toBeNull();
		expect(document.activeElement).toBe(opener);
		expect(posts).toEqual([]);
	});

	it('posts once, holds Keep and Escape while it is out, and lands on the notice', async () => {
		const { root, posts, release } = await answering(view(), { done: 'cancel' }, MONTHLY);
		await press(button(root, CANCEL));
		await press(inDialog(root, CANCEL));
		expect(inDialog(root, CANCEL).getAttribute('aria-busy')).toBe('true');
		await press(inDialog(root, CANCEL));
		await press(inDialog(root, KEEP));
		await pressEscape(root);
		// what stops a browser closing it over a refused Escape.
		expect(dialog(root)?.getAttribute('closedby')).toBe('none');
		expect(posts).toEqual([{ intent: 'cancel' }]);
		await act(async () => release());
		expect(dialog(root)).toBeNull();
		expect(cancelledNotice(root)).toBeDefined();
		expect(document.activeElement).toBe(cancelledNotice(root));
	});

	it('says a lost answer by the press, which goes again, and forgets it once closed', async () => {
		const { root, posts, release } = await answering(
			view(),
			{ intent: 'cancel', failed: 'unreached' },
			MONTHLY
		);
		await press(button(root, CANCEL));
		await press(inDialog(root, CANCEL));
		await act(async () => release());
		expect(alert(root)).not.toBeNull();
		expect(inDialog(root, CANCEL).getAttribute('aria-describedby')).toBe(alert(root)?.id);
		await press(inDialog(root, CANCEL));
		expect(posts).toHaveLength(2);
		expect(alert(root)).toBeNull();
		await act(async () => release());
		expect(alert(root)).not.toBeNull();
		await pressEscape(root);
		await press(button(root, CANCEL));
		expect(alert(root)).toBeNull();
		await press(inDialog(root, CANCEL));
		await act(async () => release());
		expect(alert(root)).not.toBeNull();
	});

	it.each([
		[
			'unreached',
			'Couldn’t reach the payment company.',
			'Your monthly gift may not be cancelled yet. Try again.'
		],
		[
			'unrecorded',
			'Couldn’t cancel your monthly gift.',
			'Your monthly gift may not be cancelled yet. Try again.'
		],
		['refused', 'Couldn’t cancel your monthly gift.', `Ask ${ORG} to cancel it.`]
	] as const)('says why an %s cancel failed and what to do', async (failed, why, next) => {
		const { root } = await page(view(), { intent: 'cancel', failed }, MONTHLY, true);
		expect(said(root)).toEqual([why, next]);
	});

	it('holds the press for good on a refusal that would come back the same', async () => {
		const { root, posts, release } = await answering(
			view(),
			{ intent: 'cancel', failed: 'refused' },
			MONTHLY
		);
		await press(button(root, CANCEL));
		await press(inDialog(root, CANCEL));
		await act(async () => release());
		await press(inDialog(root, KEEP));
		await press(button(root, CANCEL));
		expect(alert(root)).not.toBeNull();
		expect(inDialog(root, CANCEL).getAttribute('aria-disabled')).toBe('true');
		await press(inDialog(root, CANCEL));
		expect(posts).toHaveLength(1);
	});

	it('is held from the start where the processor cannot be called, claiming no failure', async () => {
		const { root, posts } = await page(view(), undefined, { ...MONTHLY, unreachable: true });
		await press(button(root, CANCEL));
		const why = inDialog(root, CANCEL).getAttribute('aria-describedby') ?? '';
		expect(document.getElementById(why)?.textContent).toBe(`Ask ${ORG} to cancel it.`);
		expect(alert(root)).toBeNull();
		await press(inDialog(root, CANCEL));
		expect(posts).toEqual([]);
	});

	// what a donor without script meets: the button asks the server for the question, and only the
	// question carries the post.
	it('sends the button to the question where nothing opens the dialog', async () => {
		const { root } = await page(view(), undefined, MONTHLY);
		const asks = button(root, CANCEL).form;
		expect(asks?.method).toBe('get');
		expect(Object.fromEntries(new FormData(asks ?? undefined))).toEqual({ confirm: 'cancel' });
	});

	it('asks on the page itself where the address does, in the button’s place', async () => {
		const { root, posts } = await page(view(), undefined, MONTHLY, true);
		expect(dialog(root)).toBeNull();
		expect(cards(root).at(-1)).toBe('Cancel your monthly gift?');
		// back to the question, which is where a failure is said.
		const asks = button(root, CANCEL).form;
		expect(asks?.method).toBe('post');
		expect(asks?.getAttribute('action')).toContain('?confirm=cancel');
		await press(button(root, CANCEL));
		expect(posts).toEqual([{ intent: 'cancel' }]);
	});

	it('holds Keep on that card while the cancel is out, and lands on the notice', async () => {
		const { root, posts, release } = await answering(
			view(),
			{ done: 'cancel' },
			MONTHLY,
			'/gift/tok_1?confirm=cancel'
		);
		await press(button(root, CANCEL));
		await press(link(root, KEEP));
		await act(async () => release());
		expect(posts).toEqual([{ intent: 'cancel' }]);
		expect(cancelledNotice(root)).toBeDefined();
		expect(document.activeElement).toBe(cancelledNotice(root));
	});

	it('goes back to the page’s button on Keep there, with nothing sent', async () => {
		const { root, posts } = await answering(
			view(),
			{ done: 'cancel' },
			MONTHLY,
			'/gift/tok_1?confirm=cancel'
		);
		await press(link(root, KEEP));
		expect(cards(root)).not.toContain('Cancel your monthly gift?');
		expect(document.activeElement).toBe(button(root, CANCEL));
		expect(posts).toEqual([]);
	});
});

describe('the share card', () => {
	const SHARE = {
		sharing: { message: 'Winter coats', url: 'https://give.example.org/coats' },
		subject: 'campaign'
	} as const;

	const shareSection = (root: HTMLElement) =>
		[...root.querySelectorAll('section')].find((section) => {
			const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
			return heading?.textContent === 'Share this campaign';
		}) ?? null;

	it('renders the public share card after the gift cards and before Cancel on a live gift', async () => {
		const { root } = await page(view(), undefined, MONTHLY, false, SHARE);
		expect(cards(root)).toEqual([
			'Monthly gift',
			copy.FILING_HEADING,
			copy.EMPLOYER_HEADING,
			copy.FILED_HEADING,
			'Share this campaign'
		]);
		const card = shareSection(root);
		expect(card).not.toBeNull();
		if (!card) throw new Error('expected share card');
		const link = card.querySelector('a[href^="https://x.com/"]');
		expect(link).not.toBeNull();
		if (!link) throw new Error('expected X share link');
		expect(link.getAttribute('href')).toBe(
			'https://x.com/intent/tweet?text=Winter%20coats&url=https%3A%2F%2Fgive.example.org%2Fcoats'
		);
		expect([...root.querySelectorAll('button')].at(-1)?.textContent).toBe('Cancel monthly gift');
	});

	it('omits the share card on a refunded gift or without a share target', async () => {
		const refunded = await page(
			view({ refundedAt: new Date('2026-11-20T10:00:00Z') }),
			undefined,
			MONTHLY,
			false,
			SHARE
		);
		expect(shareSection(refunded.root)).toBeNull();

		const none = await page(view(), undefined, null, false, null);
		expect(shareSection(none.root)).toBeNull();

		const absent = await page(view());
		expect(shareSection(absent.root)).toBeNull();
	});
});
