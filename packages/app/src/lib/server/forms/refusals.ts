import type { OwningPage } from './queries';

// what a refused write says on both forms screens, the list and the editor.

/**
 * the refusal of a program this deployment no longer offers, keyed to the program box. the schema
 * can't state it, because what is offered is a table and the schema runs in a browser.
 */
export const NO_SUCH_PROGRAM = 'Choose an active program.';

/**
 * whose a page-owned row is and where it is changed, which is the not-found its address answers
 * with: the Home page and a campaign each on their own screen, a supporter campaign on none.
 */
export function ownedElsewhere(owner: OwningPage): string {
	switch (owner.type) {
		case 'donation_page':
			return 'This form belongs to your Home page. Edit it from Home page.';
		case 'campaign':
			return `This form belongs to the campaign “${owner.name}”. Edit it from Campaigns.`;
		case 'fundraiser':
			return `This form belongs to the supporter campaign “${owner.title}” and can’t be edited here.`;
	}
}

/**
 * the sentence a write answers with when the row is a page's donation settings. no screen draws a
 * press for one, so this answers a hand-built body or address.
 */
export function pageOwnedRefusal(owner: OwningPage): string {
	return `Nothing was changed. ${ownedElsewhere(owner)}`;
}
