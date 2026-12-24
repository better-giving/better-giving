import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLoaderData } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import Mail from './_app.admin.settings_.mail';

// what the Mail screen says about the one thing a deployment can be missing without any box on it
// being wrong — the mail values, which are set in `.env` — mounted inside a stub because its test
// send is a fetcher, which does not render without a router.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Drawn = {
	readonly mail: {
		readonly from: string;
		readonly host: string;
		readonly delivers: boolean;
	} | null;
};

function mailScreen(drawn: Drawn): HTMLElement {
	const Stub = createRoutesStub([
		{
			id: 'mail',
			path: '/admin/settings/mail',
			loader: () => drawn,
			action: () => null,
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
				hydrationData: { loaderData: { mail: drawn } }
			})
		)
	);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	expect(root.querySelector('h1')?.textContent).toBe('Settings');
	expect(root.querySelector('h2')?.textContent).toBe('Mail');
	return root;
}

const SET = {
	from: 'giving@riverbanktrust.org',
	host: 'smtp.riverbanktrust.org',
	delivers: true
};

describe('the Mail screen', () => {
	it('explains how to set up missing mail and omits the test send', () => {
		const mail = mailScreen({ mail: null });
		const notice = mail.querySelector('[role="status"]')?.textContent;
		expect(notice).toContain('Receipts and member alerts aren’t being sent');
		expect(notice).toContain('Add the mail settings to .env');
		expect(notice).toContain('docker compose up -d --force-recreate app');
		expect(mail.querySelector('input[name="to"]')).toBeNull();
	});

	it('identifies placeholder values and explains how to replace them', () => {
		const mail = mailScreen({
			mail: { from: 'donations@example.org', host: 'smtp.example.org', delivers: false }
		});
		const notice = mail.querySelector('[role="status"]')?.textContent;
		expect(notice).toContain('Receipts and member alerts aren’t being sent');
		expect(notice).toContain('Replace the placeholders from .env.example');
		expect(mail.textContent).toContain('donations@example.org');
		expect(mail.textContent).toContain('smtp.example.org');
		expect(mail.textContent).not.toContain('go out from this address');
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
});
