import type { OwningPage } from './queries';

// what a refused write says on both forms screens, the list and the editor.

/**
 * the refusal of a program this deployment no longer offers, keyed to the program box. the schema
 * can't state it, because what is offered is a table and the schema runs in a browser.
 */
export const NO_SUCH_PROGRAM = 'Choose an active program.';

/**
 * the page that owns a page-owned row and where it is changed: the Home page by the word screens
 * call it and a campaign by its own name, each in its editor; a supporter campaign by its
 * title, and nowhere on the dashboard.
 */
export function ownedWhere(owner: OwningPage): string {
	switch (owner.type) {
		case 'donation_page':
			return 'belong to the Home page and are edited in its editor rather than under /admin/forms';
		case 'campaign':
			return `belong to the campaign “${owner.name}” and are edited in its editor rather than under /admin/forms`;
		case 'fundraiser':
			return `belong to the supporter campaign “${owner.title}” and cannot be edited from the dashboard`;
	}
}

/**
 * the sentence a write answers with when the row is a page's donation settings. no screen draws a
 * press for one, so this answers a hand-built body or address.
 */
export function pageOwnedRefusal(owner: OwningPage): string {
	return `Nothing was changed: these donation settings ${ownedWhere(owner)}.`;
}
