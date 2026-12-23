import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { useLandedToast } from '$lib/admin/landed-toast';
import { toasts, withToasts } from '$lib/admin/toasts.testing';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Screen({ reading, text }: { reading: unknown; text: string | null }) {
	useLandedToast(reading, text);
	return null;
}

/** a mounted screen, drawn again with whatever the case hands it. */
function drawn(): (reading: unknown, text: string | null) => void {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted: Root = createRoot(root);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return (reading, text) =>
		act(() => mounted.render(withToasts(<Screen reading={reading} text={text} />)));
}

it('says a landing once, however often the screen is drawn over the same reading', async () => {
	const draw = drawn();
	const reading = { saved: 'details' };

	draw(reading, 'Saved');
	expect(await toasts()).toEqual(['Saved']);
	draw(reading, 'Saved');
	expect(await toasts()).toEqual(['Saved']);
});

it('says the next landing of the same words, which is another reading', async () => {
	const draw = drawn();

	draw({ saved: 'details' }, 'Saved');
	draw({ saved: 'details' }, 'Saved');
	expect(await toasts()).toEqual(['Saved', 'Saved']);
});

it('waits for the words of a reading that has none yet, and says nothing where it never has', async () => {
	const draw = drawn();
	const reading = { revoked: true };

	draw(reading, null);
	expect(await toasts()).toEqual([]);
	draw(reading, 'Connection revoked');
	expect(await toasts()).toEqual(['Connection revoked']);
});
