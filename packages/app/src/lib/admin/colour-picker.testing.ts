import { act } from 'react';

/** opens the picker under `root` and hands back its panel. */
export async function openPicker(root: HTMLElement): Promise<HTMLElement> {
	const control = root.querySelector<HTMLButtonElement>('.adm-colour button');
	if (control === null) throw new Error('the screen drew no color picker');
	if (control.getAttribute('aria-expanded') !== 'true') await act(async () => control.click());
	const panel = document.getElementById(control.getAttribute('aria-controls') ?? '');
	if (panel === null || panel.hidden) throw new Error('the color picker did not open');
	return panel;
}

/** picks a colour in the picker under `root`: opens it, puts the hex in its box and presses Enter. */
export async function pickColour(root: HTMLElement, hex: string): Promise<void> {
	const box = (await openPicker(root)).querySelector<HTMLInputElement>('[aria-label="Hex code"]');
	if (box === null) throw new Error('the color picker drew no hex box');
	await act(async () => {
		box.value = hex;
		box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
	});
}

/** what the picker under `root` reads as: a hex, or the words for a colour it stands on. */
export function colourShown(root: HTMLElement): string | null | undefined {
	return root.querySelector('.adm-colour button')?.textContent;
}
