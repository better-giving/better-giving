import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import AssetsPage, { meta } from './_app.admin.assets';

// what the page hands its card. the card's own behaviour is $lib/admin/assets's specs', and the
// loader's is ./_app.admin.assets.db.spec.ts's.

vi.mock('$lib/admin/assets/qr-png', async (actual) => ({
	...(await actual<typeof import('$lib/admin/assets/qr-png')>()),
	qrPng: async () => 'data:image/png;base64,'
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function screen(): Promise<HTMLElement> {
	// happy-dom loads no image and calls every one complete, which reads as a logo that failed.
	vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
	const loaderData = { origin: 'https://give.example', logo: '/image/logo' };
	const Stub = createRoutesStub([
		{
			path: '/admin/assets',
			Component: () => createElement(AssetsPage as never, { loaderData, params: {}, matches: [] })
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(<Stub initialEntries={['/admin/assets']} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

it('offers the home page’s code with the logo, saved as the home page’s', async () => {
	const root = await screen();
	const saved: string[] = [];
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
		this: HTMLAnchorElement
	) {
		saved.push(this.download);
	});

	expect(root.querySelector('p')?.textContent).toBe('Home page: https://give.example/');
	expect(root.querySelector('img[src="/image/logo"]')).not.toBeNull();
	await act(async () =>
		root.querySelector<HTMLButtonElement>('button[aria-label="Download QR code"]')?.click()
	);
	expect(saved).toEqual(['qr-code-home.png']);
});

it('is titled Assets, heading and tab alike', async () => {
	const root = await screen();

	expect(root.querySelector('h1')?.textContent).toBe('Assets');
	expect(meta({ matches: [] } as unknown as Parameters<typeof meta>[0])).toEqual([
		{ title: 'Assets' }
	]);
});
