import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { QrCode, type QrCodeProps } from './qr-code';
import { qrPng, qrShape } from './qr-png';

// what the section draws and what its download is handed. the PNG is ./qr-png.dom.spec.ts's.

vi.mock('./qr-png', async (actual) => ({
	...(await actual<typeof import('./qr-png')>()),
	qrPng: vi.fn(async () => 'data:image/png;base64,made')
}));

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOME = 'https://give.example/';
const LOGO = '/image/logo';

/** the file each press of Download saved, by name and content. */
let saved: [name: string, content: string][];
/** happy-dom loads no image and calls every one complete, so whether one has settled is stated. */
let settled: boolean;

beforeEach(() => {
	saved = [];
	settled = false;
	vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(() => settled);
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
		this: HTMLAnchorElement
	) {
		saved.push([this.download, this.href]);
	});
});

afterEach(() => {
	vi.mocked(qrPng).mockClear();
});

function mount(props: Partial<QrCodeProps> = {}) {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	const draw = (next: Partial<QrCodeProps>) =>
		act(() =>
			mounted.render(<QrCode name="Home page" address={HOME} fileId="home" logo={LOGO} {...next} />)
		);
	draw(props);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});

	const find = <T extends Element>(selector: string): T => {
		const found = root.querySelector<T>(selector);
		if (found === null) throw new Error(`nothing matches ${selector}`);
		return found;
	};
	const press = async (words: string) => {
		const button = [...root.querySelectorAll('button')].find((b) => b.textContent === words);
		if (button === undefined) throw new Error(`no button reads ${words}`);
		await act(async () => button.click());
	};
	return { root, draw, find, press };
}

describe('the QR code section', () => {
	it('draws the address’s code in black, with the name and the address under it', () => {
		const { find } = mount();

		expect(find('path').getAttribute('d')).toBe(qrShape(HOME).path);
		expect(find('path').getAttribute('fill')).toBe('#000000');
		expect(find('p').textContent).toBe(`Home page: ${HOME}`);
	});

	it('breaks a long address after each slash and nowhere else', () => {
		const { find } = mount();

		expect(find('.adm-url').innerHTML).toBe('https:/<wbr>/<wbr>give.example/<wbr>');
	});
});

describe('Download', () => {
	it('saves the code with the logo, under the file name it was given', async () => {
		const { press } = mount();

		await press('Download');

		expect(vi.mocked(qrPng).mock.calls).toEqual([[qrShape(HOME), '#000000', LOGO]]);
		expect(saved).toEqual([['qr-code-home.png', 'data:image/png;base64,made']]);
	});

	it('follows the picked color and the logo’s box', async () => {
		const { root, find, press } = mount();
		const well = find<HTMLInputElement>('input[type="color"]');
		act(() => {
			// react tracks the value it set, so the pick goes in through the element's own setter.
			Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
				well,
				'#aa3300'
			);
			well.dispatchEvent(new Event('input', { bubbles: true }));
		});
		act(() => find<HTMLInputElement>('input[type="checkbox"]').click());

		expect(find('path').getAttribute('fill')).toBe('#aa3300');
		expect(root.querySelector('img')).toBeNull();
		await press('Download');
		expect(qrPng).toHaveBeenCalledWith(qrShape(HOME), '#aa3300', null);
	});
});

describe('the logo in the middle', () => {
	it('is the building mark where the organization has none', () => {
		expect(mount({ logo: null }).find('img').getAttribute('src')).toContain('org-building');
	});

	it('is the building mark where the logo failed before the page was live', () => {
		settled = true;

		expect(mount().find('img').getAttribute('src')).toContain('org-building');
	});

	it('stays the organization’s where it loaded before the page was live', () => {
		settled = true;
		vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(400);

		expect(mount().find('img').getAttribute('src')).toBe(LOGO);
	});

	it('gives way to the building mark when it fails, and a new logo gets its own attempt', async () => {
		const { draw, find, press } = mount();
		expect(find('img').getAttribute('src')).toBe(LOGO);

		act(() => void find('img').dispatchEvent(new Event('error')));
		expect(find('img').getAttribute('src')).toContain('org-building');
		await press('Download');
		expect(vi.mocked(qrPng).mock.calls[0]?.[2]).toContain('org-building');

		draw({ logo: '/image/new' });
		expect(find('img').getAttribute('src')).toBe('/image/new');
	});
});
