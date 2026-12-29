import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { type ListedOwnRecurring, RecurringGifts, type RecurringTab } from './recurring';

const PLANS: readonly ListedOwnRecurring[] = [
	{
		id: 'plan-lapsed',
		status: 'lapsed',
		interval: 'monthly',
		amount: '$17.69',
		supports: { name: 'Keep the pantry trucks running', href: '/f/keep-the-trucks' },
		nextChargeAt: null,
		nextChargeOn: null,
		unreachable: false
	},
	{
		id: 'plan-active',
		status: 'active',
		interval: 'monthly',
		amount: '$25.00',
		supports: { name: 'Backpack meals', href: '/programs/p1' },
		nextChargeAt: '2027-01-15T12:00:00.000Z',
		nextChargeOn: '2027-01-15',
		unreachable: false
	},
	{
		id: 'plan-nodate',
		status: 'active',
		interval: 'yearly',
		amount: '$500.00',
		supports: { name: 'Riverside Food Pantry', href: '/' },
		nextChargeAt: null,
		nextChargeOn: null,
		unreachable: false
	},
	{
		id: 'plan-cancelled',
		status: 'cancelled',
		interval: 'monthly',
		amount: '$40.00',
		supports: { name: 'Harvest bags', href: null },
		nextChargeAt: null,
		nextChargeOn: null,
		unreachable: false
	}
];

function renderScreen(
	options: {
		readonly plans?: readonly ListedOwnRecurring[];
		readonly tab?: RecurringTab;
		readonly cancelAnswer?: { status: string };
	} = {}
) {
	const cancelledIds: string[] = [];
	const plans = options.plans ?? PLANS;
	const tab = options.tab ?? 'active';
	const Stub = createRoutesStub([
		{
			path: '/fundraise/recurring',
			Component: () => (
				<RecurringGifts
					email="jordan@example.org"
					orgName="Riverside Food Pantry"
					tab={tab}
					plans={plans}
				/>
			)
		},
		{
			path: '/fundraise/recurring/:id/cancel',
			action: ({ params }) => {
				if (params.id) cancelledIds.push(params.id);
				return options.cancelAnswer ?? { status: 'cancelled' };
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(<Stub initialEntries={['/fundraise/recurring']} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return { root, cancelledIds };
}

it('shows the whole empty page without tabs when the donor has never had a recurring gift', () => {
	const { root } = renderScreen({ plans: [] });
	expect(root.querySelector('[role="tablist"]')).toBeNull();
	expect(root.textContent).toContain('No recurring gifts yet');
	expect(root.textContent).toContain('jordan@example.org');
	expect(root.querySelector('a[href="/"]')?.textContent).toBe('Donate');
});

it('omits Next charge and Actions columns on the Cancelled tab and shows empty-tab state cards', () => {
	const { root } = renderScreen({ tab: 'cancelled' });
	const heads = [...root.querySelectorAll('thead th')].map((th) => th.textContent);
	expect(heads).toEqual(['Supports', 'Status', 'How often', 'Amount']);
	expect(root.querySelectorAll('tbody tr')).toHaveLength(1);

	const emptyActive = renderScreen({
		tab: 'active',
		plans: PLANS.filter((p) => p.status === 'cancelled')
	});
	expect(emptyActive.root.querySelector('.ds-state-card-title')?.textContent).toBe(
		'No active recurring gifts'
	);

	const emptyCancelled = renderScreen({
		tab: 'cancelled',
		plans: PLANS.filter((p) => p.status !== 'cancelled')
	});
	expect(emptyCancelled.root.querySelector('.ds-state-card-title')?.textContent).toBe(
		'No cancelled gifts'
	);
});

it('opens the cancel dialog with supports name, cancels in place on Active, and moves focus to Cancelled', async () => {
	const { root, cancelledIds } = renderScreen({ tab: 'active' });
	const cancelBtn = root.querySelector<HTMLButtonElement>(
		'button[aria-label="Cancel, Backpack meals"]'
	);
	expect(cancelBtn).not.toBeNull();

	act(() => cancelBtn?.click());

	const dialog = root.querySelector('dialog');
	expect(dialog?.textContent).toContain('Cancel your monthly gift?');
	expect(dialog?.textContent).toContain(
		'You won’t be charged $25.00 for Backpack meals on January\u00a015,\u00a02027, or any month\u00a0after.'
	);
	expect(dialog?.textContent).toContain('Charges already made stay as they are.');
	expect(document.activeElement?.textContent).toBe('Keep monthly gift');

	const confirmBtn = [...(dialog?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === 'Cancel monthly gift'
	);
	await act(async () => {
		confirmBtn?.click();
	});
	await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));

	expect(cancelledIds).toEqual(['plan-active']);
	expect(root.querySelector('dialog')).toBeNull();
	// Still visible in Active tab with Cancelled badge and focus on it.
	expect(root.querySelectorAll('tbody tr')).toHaveLength(3);
	expect(document.activeElement?.textContent).toBe('Cancelled');
	expect(root.querySelector('[role="status"]')?.textContent).toBe(
		'Monthly gift cancelled. Nothing more will be charged.'
	);
});

it('shows lapsed wording, retries on unreached, and holds on refused or unreachable', async () => {
	const { root } = renderScreen({ tab: 'active', cancelAnswer: { status: 'unreached' } });
	const lapsedBtn = root.querySelector<HTMLButtonElement>(
		'button[aria-label="Cancel, Keep the pantry trucks running"]'
	);
	act(() => lapsedBtn?.click());

	const dialog = root.querySelector('dialog');
	expect(dialog?.textContent).toContain(
		'Your $17.69 monthly charges for Keep the pantry trucks running won’t start again.'
	);

	const confirmBtn = [...(dialog?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === 'Cancel monthly gift'
	);
	await act(async () => {
		confirmBtn?.click();
	});

	expect(dialog?.querySelector('[role="alert"]')?.textContent).toContain(
		'Couldn’t reach the payment company.'
	);
	expect(confirmBtn?.getAttribute('aria-disabled')).toBeNull();

	// Unreachable plan holds the button from the start with plain gray help (not role="alert").
	const activePlan = PLANS[1];
	if (!activePlan) throw new Error('missing active fixture');
	const unreachableScreen = renderScreen({
		plans: [{ ...activePlan, unreachable: true }],
		tab: 'active'
	});
	act(() =>
		unreachableScreen.root
			.querySelector<HTMLButtonElement>('button[aria-label="Cancel, Backpack meals"]')
			?.click()
	);
	const heldDialog = unreachableScreen.root.querySelector('dialog');
	expect(heldDialog?.querySelector('[role="alert"]')).toBeNull();
	expect(heldDialog?.textContent).toContain('Ask Riverside Food Pantry to cancel it.');
	const heldConfirm = [...(heldDialog?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === 'Cancel monthly gift'
	);
	expect(heldConfirm?.getAttribute('aria-disabled')).toBe('true');

	// Refused answer shows the error alert and locks the confirm button with contact guidance.
	const refusedScreen = renderScreen({
		plans: [activePlan],
		tab: 'active',
		cancelAnswer: { status: 'refused' }
	});
	act(() =>
		refusedScreen.root
			.querySelector<HTMLButtonElement>('button[aria-label="Cancel, Backpack meals"]')
			?.click()
	);
	const refusedDialog = refusedScreen.root.querySelector('dialog');
	const refusedConfirm = [...(refusedDialog?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === 'Cancel monthly gift'
	);
	await act(async () => {
		refusedConfirm?.click();
	});
	expect(refusedDialog?.querySelector('[role="alert"]')?.textContent).toContain(
		'Couldn’t cancel your monthly gift.'
	);
	expect(refusedDialog?.textContent).toContain('Ask Riverside Food Pantry to cancel it.');
	expect(refusedConfirm?.getAttribute('aria-disabled')).toBe('true');
});

it('shows all plans on the All tab with blank Next charge and Actions for cancelled rows', () => {
	const { root } = renderScreen({ tab: 'all' });
	const heads = [...root.querySelectorAll('thead th')].map((th) => th.textContent);
	expect(heads).toEqual(['Supports', 'Status', 'Next charge', 'How often', 'Amount', 'Actions']);
	const rows = [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
	expect(rows).toHaveLength(4);
	const cancelledRow = rows[3];
	expect(cancelledRow?.cells[1]?.textContent).toBe('Cancelled');
	expect(cancelledRow?.cells[2]?.textContent).toBe('');
	expect(cancelledRow?.cells[5]?.textContent).toBe('');
});
