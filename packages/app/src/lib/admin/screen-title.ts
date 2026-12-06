import { APP_NAME } from '$lib/app-name';

/**
 * what a browser tab says a staff screen is: the screen's own name and nothing else.
 *
 * no organisation or software name follows it, and no character is ever written between two facts:
 * a title that joined the two with a dot, a dash, a slash or a pipe would be the same dot-joined
 * text the screens themselves avoid. the browser already shows the deployment's name in the
 * identity band beside the tab, and a screen word alone is what the history and the tab strip need
 * ('Gifts').
 *
 * `matches` stays in the signature because every screen's `meta` hands it over; a title that read
 * none of them has nothing to do with it, and removing it would touch every screen.
 */
export function screenTitle(screen: string, _matches?: readonly unknown[]): string {
	return screen;
}

export { APP_NAME };
