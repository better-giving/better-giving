import { encode } from 'uqr';

// one address's QR code: the path the screen draws it with, and the PNG a download holds.

/** a code as one path in a square of `size` units, its light margin included. */
export type QrShape = { readonly size: number; readonly path: string };

/** error correction `H`, the highest, because the logo covers the middle of the code. */
export function qrShape(address: string): QrShape {
	const { data, size } = encode(address, { ecc: 'H' });
	const path = data
		.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x},${y}h1v1h-1z` : '')))
		.join('');
	return { size, path };
}

const CODE = 512;
const MARGIN = 48;
const SIDE = CODE + MARGIN * 2;
const LOGO = 96;
const LOGO_MARGIN = 4;

/** the image at `src`, or null where it does not load. */
function loaded(src: string): Promise<HTMLImageElement | null> {
	return new Promise((resolve) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => resolve(null);
		image.src = src;
	});
}

/**
 * the PNG as a `data:` address: `shape` in `color` on white, with the image at `logo` on a white
 * square in its middle. a logo that does not load is left out. `logo` is an address on this site,
 * since a canvas holding another origin's image cannot be read back.
 */
export async function qrPng(shape: QrShape, color: string, logo: string | null): Promise<string> {
	const image = logo === null ? null : await loaded(logo);
	const canvas = document.createElement('canvas');
	canvas.width = SIDE;
	canvas.height = SIDE;
	const context = canvas.getContext('2d');
	if (context === null) throw new Error('this browser draws no canvas');

	context.fillStyle = '#ffffff';
	context.fillRect(0, 0, SIDE, SIDE);

	context.save();
	context.translate(MARGIN, MARGIN);
	context.scale(CODE / shape.size, CODE / shape.size);
	context.fillStyle = color;
	context.fill(new Path2D(shape.path));
	context.restore();

	if (image !== null) {
		const ground = LOGO + LOGO_MARGIN * 2;
		context.fillRect((SIDE - ground) / 2, (SIDE - ground) / 2, ground, ground);
		// the whole logo in its square, as `object-fit: contain` draws it on the screen.
		const scale = LOGO / Math.max(image.naturalWidth, image.naturalHeight);
		const width = image.naturalWidth * scale;
		const height = image.naturalHeight * scale;
		context.drawImage(image, (SIDE - width) / 2, (SIDE - height) / 2, width, height);
	}
	return canvas.toDataURL('image/png');
}
