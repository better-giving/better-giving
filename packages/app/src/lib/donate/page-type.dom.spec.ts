import { stripComments } from '@better-giving/operator/styles/raw-values';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// the hosted page computes the self-hosted faces.
//
// /donate and a campaign link this sheet after the form's. what the gift form element computes in
// its shadow root, and that it requests none of these files, is
// packages/form/src/embed-faces.browser.spec.ts.

const require = createRequire(import.meta.url);
const formStyles = dirname(require.resolve('@better-giving/form/styles/tokens.css'));
const tokens = readFileSync(join(formStyles, 'tokens.css'), 'utf8');
const parts = readFileSync(join(formStyles, 'parts.css'), 'utf8');
const page = readFileSync(join(import.meta.dirname, 'page.css'), 'utf8');
// the face roles ./page.css reads, from packages/operator/src/styles/fonts.css: its `:root` block
// alone, without the `@layer` around it or the `@font-face` blocks beside it, so what this computes
// is the stacks and not happy-dom's reading of a layer. why the layered block outranks the
// registry's is that sheet's header, and ./page.spec.ts holds it `!important`.
const faces = readFileSync(require.resolve('@better-giving/operator/styles/fonts.css'), 'utf8');
const roles = /:root\s*\{[^}]*\}/.exec(stripComments(faces))?.[0];
if (roles === undefined) throw new Error('fonts.css declares no :root block of face roles');

function adopt(root: HTMLElement | ShadowRoot, css: string): void {
	const style = document.createElement('style');
	style.textContent = css;
	root.appendChild(style);
}

function face(node: Element): string {
	return getComputedStyle(node).fontFamily;
}

describe('the hosted page is set in Red Hat', () => {
	afterEach(() => {
		document.head.replaceChildren();
		document.body.replaceChildren();
	});

	it('computes Red Hat on the page', () => {
		adopt(document.head, tokens);
		adopt(document.head, parts);
		adopt(document.head, roles);
		adopt(document.head, page);

		const hosted = document.createElement('div');
		hosted.className = 'page';
		hosted.setAttribute('data-donate-root', '');
		hosted.innerHTML = `
			<div class="page-ground">
				<p id="prose">A gift keeps the doors open.</p>
				<h1 class="page-title" id="title">Northside pantry</h1>
				<h2 class="page-heading" id="heading">What your gift does</h2>
				<p class="page-goal-raised" id="goal">$1,200</p>
			</div>`;
		document.body.appendChild(hosted);

		expect(face(document.getElementById('prose') as Element)).toMatch(/^["']Red Hat Text["']/);
		expect(face(document.getElementById('title') as Element)).toMatch(/^["']Red Hat Display["']/);
		expect(face(document.getElementById('heading') as Element)).toMatch(/^["']Red Hat Display["']/);
		expect(face(document.getElementById('goal') as Element)).toMatch(/^["']Red Hat Display["']/);
	});
});
