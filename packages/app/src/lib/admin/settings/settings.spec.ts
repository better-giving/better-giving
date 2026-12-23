import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// what ./settings.css states where a phone would show it wrong: no test pool lays /admin out, so
// the rule is read as text.

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'settings.css'), 'utf8');

/** the declarations of the first rule for `selector`, the phone's, which the wider ones follow. */
function phone(selector: string): string {
	const from = css.indexOf(`\t${selector} {`);
	if (from === -1) throw new Error(`no rule for ${selector}`);
	return css.slice(from, css.indexOf('}', from));
}

it('holds a lone checkbox’s label at the touch floor and lets it grow over its sentence', () => {
	expect(phone('.adm-optin')).toContain('min-block-size: var(--admin-touch-min);');
	// a margin that takes room back assumes one line, and a second one lands on the sentence.
	expect(phone('.adm-optin')).not.toContain('margin');
});

it('stands a form’s two presses under each other', () => {
	expect(phone('.adm-saverow')).toContain('flex-direction: column;');
});
