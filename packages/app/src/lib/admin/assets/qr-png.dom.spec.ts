import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qrPng, qrShape } from './qr-png';

// what the downloaded PNG is made of. happy-dom draws no canvas and loads no image, so both are
// stood in for: the canvas records what it was asked to draw, in the order it was asked.

type Drawn = readonly unknown[];
let drawn: Drawn[];
let canvas: { width: number; height: number };

/** the logo as the browser would load it, or `null` for one that fails. */
let logoSize: readonly [width: number, height: number] | null;

class FakeImage {
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	naturalWidth = 0;
	naturalHeight = 0;
	set src(_: string) {
		if (logoSize !== null) [this.naturalWidth, this.naturalHeight] = logoSize;
		queueMicrotask(() => (logoSize === null ? this.onerror?.() : this.onload?.()));
	}
}

beforeEach(() => {
	drawn = [];
	logoSize = [400, 400];
	vi.stubGlobal('Image', FakeImage);
	vi.stubGlobal(
		'Path2D',
		class {
			path: string;
			constructor(path: string) {
				this.path = path;
			}
		}
	);
	let kept: string | null = null;
	const context = {
		fillStyle: '',
		save() {
			kept = this.fillStyle;
		},
		restore() {
			if (kept !== null) this.fillStyle = kept;
		},
		translate: (x: number, y: number) => drawn.push(['translate', x, y]),
		scale: (x: number) => drawn.push(['scale', x]),
		fillRect(...rect: number[]) {
			drawn.push(['rect', this.fillStyle, ...rect]);
		},
		fill({ path }: { path: string }) {
			drawn.push(['code', this.fillStyle, path]);
		},
		drawImage: (_: unknown, ...rect: number[]) => drawn.push(['logo', ...rect])
	};
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
	vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
		this: HTMLCanvasElement
	) {
		canvas = { width: this.width, height: this.height };
		return 'data:image/png;base64,';
	});
});

const SHAPE = { size: 32, path: 'M1,1h1v1h-1z' };

describe('the downloaded code', () => {
	it('is 608 square: 512 of code in the picked colour, with 48 of white around it', async () => {
		await qrPng(SHAPE, '#123456', null);

		expect(canvas).toEqual({ width: 608, height: 608 });
		expect(drawn).toEqual([
			['rect', '#ffffff', 0, 0, 608, 608],
			['translate', 48, 48],
			['scale', 16],
			['code', '#123456', SHAPE.path]
		]);
	});

	it('holds the logo at 96 on a white square in the middle, over the code', async () => {
		await qrPng(SHAPE, '#000000', '/image/logo');

		expect(drawn.slice(-2)).toEqual([
			['rect', '#ffffff', 252, 252, 104, 104],
			['logo', 256, 256, 96, 96]
		]);
	});

	it('keeps the shape of a logo that is not square', async () => {
		logoSize = [400, 200];

		await qrPng(SHAPE, '#000000', '/image/logo');

		expect(drawn.at(-1)).toEqual(['logo', 256, 280, 96, 48]);
	});

	it('is still made, whole, when the logo does not load', async () => {
		logoSize = null;

		expect(await qrPng(SHAPE, '#000000', '/image/gone')).toBe('data:image/png;base64,');
		expect(drawn.at(-1)?.[0]).toBe('code');
	});
});

/** the 7×7 pattern every QR code carries in three corners. */
const FINDER = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'];

/** a code's path read back as rows of dark (`#`) and light (`.`) squares. */
function squares({ size, path }: ReturnType<typeof qrShape>): string[] {
	const dark = new Set([...path.matchAll(/M(\d+,\d+)h1v1h-1z/g)].map(([, at]) => at));
	return Array.from({ length: size }, (_, y) =>
		Array.from({ length: size }, (_, x) => (dark.has(`${x},${y}`) ? '#' : '.')).join('')
	);
}

describe('the code’s own shape', () => {
	it('is a QR code the right way round, one light square in from its edge', () => {
		const rows = squares(qrShape('https://give.example'));
		const corner = (x: number, y: number) => rows.slice(y, y + 7).map((r) => r.slice(x, x + 7));

		expect(corner(1, 1)).toEqual(FINDER);
		expect(corner(23, 1)).toEqual(FINDER);
		expect(corner(1, 23)).toEqual(FINDER);
		// the square every code holds dark. this code with its rows and columns swapped has it light.
		expect(rows[22]?.[9]).toBe('#');
	});

	it('takes the highest error correction, which is what lets a logo cover its middle', () => {
		// a 20-character address fits version 2 (25 modules) at `M` and needs version 3 (29) at `H`;
		// the encoder's light margin is one more either side.
		expect(qrShape('https://give.example').size).toBe(31);
	});
});
