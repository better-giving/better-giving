import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { configurationDocUrl } from '$lib/deployment-wording';
import Mail from './_app.admin.settings_.mail';

// what the Mail screen says about the one thing a deployment can be missing without any box on it
// being wrong — the mail values, which are set in `.env` — mounted inside a stub because its test
// send is a fetcher, which does not render without a router.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Drawn = {
	readonly askDonorAddress?: boolean;
	readonly mail: {
		readonly from: string;
		readonly host: string;
		readonly delivers: boolean;
	} | null;
};

/** mounts the screen, keeping each test send's destination in `sent` and address toggles in `addressActions.posted`. */
function mailScreen(
	drawn: Drawn,
	sent: unknown[] = [],
	addressActions: { readonly posted: unknown[]; readonly refusal?: string } = { posted: [] }
): HTMLElement {
	const data = { askDonorAddress: false, ...drawn };
	const Stub = createRoutesStub([
		{
			id: 'mail',
			path: '/admin/settings/mail',
			loader: () => data,
			action: async ({ request }) => {
				const form = await request.formData();
				if (form.get('__form_id__') === 'settings-donor-address') {
					addressActions.posted.push(form.get('enabled'));
					if (addressActions.refusal !== undefined) {
						return {
							form: {
								id: 'settings-donor-address',
								result: { status: 'error', error: { '': [addressActions.refusal] } }
							}
						};
					}
					return { donorAddress: { enabled: form.get('enabled') === 'true' } };
				}
				sent.push(form.get('to'));
				return null;
			},
			Component: () =>
				createElement(Mail as never, {
					loaderData: useLoaderData(),
					actionData: undefined,
					params: {},
					matches: []
				})
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() =>
		mounted.render(
			createElement(Stub, {
				initialEntries: ['/admin/settings/mail'],
				hydrationData: { loaderData: { mail: data } }
			})
		)
	);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	expect(root.querySelector('h1')?.textContent).toBe('Settings');
	expect([...root.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Donations', 'Mail']);
	return root;
}

/** types an address and presses Send test email, then lets the press settle. */
async function pressSend(mail: HTMLElement): Promise<HTMLButtonElement> {
	const box = mail.querySelector<HTMLInputElement>('input[name="to"]');
	const send = mail.querySelector<HTMLButtonElement>('button[type="submit"]');
	if (box === null || send === null) throw new Error('no test send');
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
			box,
			'staff@riverbanktrust.org'
		);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
	await act(async () => {
		send.focus();
		send.click();
		await new Promise((settled) => setTimeout(settled, 20));
	});
	return send;
}

const SET = {
	from: 'giving@riverbanktrust.org',
	host: 'smtp.riverbanktrust.org',
	delivers: true
};

describe('the Mail screen', () => {
	it('links to the mail setup guide when mail is missing and omits the test send', () => {
		const mail = mailScreen({ mail: null });
		const mailCard = mail.querySelector('[aria-labelledby="settings-mail-title"]');
		const notice = mailCard?.querySelector('[role="status"]');
		expect(notice?.textContent).toContain('Receipts and member alerts aren’t being sent');
		expect(notice?.textContent).toContain('Mail isn’t set up on the server yet.');
		expect(notice?.querySelector('a')?.getAttribute('href')).toBe(configurationDocUrl('mail'));
		expect(mail.querySelector('input[name="to"]')).toBeNull();
	});

	it('identifies placeholder values and links to the mail setup guide', () => {
		const mail = mailScreen({
			mail: { from: 'donations@example.org', host: 'smtp.example.org', delivers: false }
		});
		const mailCard = mail.querySelector('[aria-labelledby="settings-mail-title"]');
		const notice = mailCard?.querySelector('[role="status"]');
		expect(notice?.textContent).toContain('Receipts and member alerts aren’t being sent');
		expect(notice?.textContent).toContain('placeholder mail settings');
		expect(notice?.querySelector('a')?.getAttribute('href')).toBe(configurationDocUrl('mail'));
		expect(mail.textContent).toContain('donations@example.org');
		expect(mail.textContent).toContain('smtp.example.org');
		expect(mail.textContent).not.toContain('go out from this address');
	});

	it('holds the test send while a placeholder is left, and says so beside it', async () => {
		const sent: unknown[] = [];
		const mail = mailScreen(
			{ mail: { from: 'donations@example.org', host: 'smtp.example.org', delivers: false } },
			sent
		);

		const send = await pressSend(mail);

		expect(sent).toEqual([]);
		expect(document.activeElement).toBe(send);
		expect(send.getAttribute('aria-disabled')).toBe('true');
		expect(document.getElementById(send.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
			'Finish mail setup before sending a test email.'
		);
	});

	it('sends the test email to the address typed, with mail set', async () => {
		const sent: unknown[] = [];

		await pressSend(mailScreen({ mail: SET }, sent));

		await vi.waitFor(() => expect(sent).toEqual(['staff@riverbanktrust.org']));
	});

	it('states the sender and the host, and offers a test send box, with mail set', () => {
		const mail = mailScreen({ mail: SET });

		expect(mail.textContent).toContain('giving@riverbanktrust.org');
		expect(mail.textContent).toContain('smtp.riverbanktrust.org');
		expect(mail.textContent).toContain(
			'Receipts to donors and notices to members go out from this address.'
		);
		expect(mail.textContent).not.toContain('Receipts and member alerts aren’t being sent');
		expect(mail.querySelector('input[name="to"]')).not.toBeNull();
		expect(mail.querySelector('button[type="submit"]')?.textContent).toBe('Send test email');
	});

	it('toggles the donor address switch and displays a refusal when saving fails', async () => {
		const posted: unknown[] = [];
		const root = mailScreen({ mail: SET, askDonorAddress: false }, [], {
			posted,
			refusal: 'Couldn’t save the donor address setting. Try again.'
		});
		const toggle = root.querySelector<HTMLInputElement>('input[role="switch"]');
		if (toggle === null) throw new Error('no donor address switch');
		expect(toggle.checked).toBe(false);

		await act(async () => {
			toggle.click();
		});

		await vi.waitFor(() => {
			expect(posted).toEqual(['true']);
			expect(root.textContent).toContain('Couldn’t save the donor address setting. Try again.');
		});
	});
});
