import { expect, it } from 'vitest';
import { ruleOf, sheet } from './sheet-rule.testing';

// a site at the foot of a donation form's record is the registry's soft small button, and the
// registry holds a button's label on one line (`white-space: nowrap` on `.ds-btn` in
// ../registry/styles/button-css.css). a site's address is one word with no break chance at its
// dots, so a long one runs past the card at 375. `.adm-record__site` in ./adm.css is the hook that
// breaks it, worn by every site press on packages/app/src/routes/_app.admin.forms._index.tsx, whose
// dom spec holds the presses to the class.

it('lets a site press break its label at any glyph rather than run past the card', () => {
	const site = ruleOf(sheet('adm.css'), '.adm-record__site');

	expect(site.get('white-space')).toBe('normal');
	expect(site.get('overflow-wrap')).toBe('anywhere');
});
