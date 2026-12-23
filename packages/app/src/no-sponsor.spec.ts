import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// the guard on "every gift here is made to the organisation this deployment serves".
//
// a site whose gifts are made to a fiscal sponsor is a fork of this repository, and what only it
// draws, mails or says is that fork's own: code here behind "where there is a sponsor" is code no
// self-hosted site runs, and each one still has to read it, test it and merge it. where such a fork
// needs a place to put something of its own, this repository gives it one that names no sponsor.
//
// a text scan of every package and of docs/, specs and previews included, for the word itself. a
// donor-advised fund's own sponsor is its "provider" here, so the word has no other use.

const ROOT = resolve(import.meta.dirname, '../../..');
const SELF = resolve(import.meta.filename);

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.json', '.md', '.sql'];
const GENERATED = new Set(['node_modules', 'dist', 'build', 'coverage', 'test-results']);

/** the donation form's sponsor row, older than this guard and still to be moved out. add nothing. */
const LEFT_OVER = [
	'packages/form/custom-elements.json',
	'packages/form/src/checkout.machine.spec.ts',
	'packages/form/src/checkout.machine.ts',
	'packages/form/src/config.spec.ts',
	'packages/form/src/config.ts',
	'packages/form/src/connect.spec.ts',
	'packages/form/src/connect.ts',
	'packages/form/src/element.dom.spec.ts',
	'packages/form/src/element.ts',
	'packages/form/src/fee.spec.ts',
	'packages/form/src/styles/parts.css',
	'packages/form/src/v1.ts',
	'packages/form/src/views.ts'
];

/** every text file under `dir` but this one, skipping dot directories and what a build writes. */
function textFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name.startsWith('.') || GENERATED.has(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) textFiles(path, out);
		else if (EXTENSIONS.some((e) => entry.name.endsWith(e)) && path !== SELF) out.push(path);
	}
	return out;
}

describe('no fiscal sponsor in this repository', () => {
	const files = ['packages', 'docs'].flatMap((dir) => textFiles(join(ROOT, dir)));
	const naming = files
		.filter((file) => /sponsor/i.test(`${relative(ROOT, file)}\n${readFileSync(file, 'utf8')}`))
		.map((file) => relative(ROOT, file))
		.sort();

	it('finds the packages and the docs to scan', () => {
		// an empty list would pass the assertion below vacuously, and a wrong `ROOT` is how.
		const names = files.map((file) => relative(ROOT, file));
		expect(names).toContain('packages/app/src/lib/donate/page.css');
		expect(names).toContain('packages/emails/src/templates/grant-requested.tsx');
		expect(names).toContain('packages/emails-preview/emails/grant-requested.tsx');
		expect(names).toContain('docs/configuration.md');
	});

	it('names one nowhere but in the form code still to be moved out', () => {
		const added = naming.filter((file) => !LEFT_OVER.includes(file));
		expect(
			added,
			`these files name a sponsor: ${added.join(', ')}. a gift here is made to the organisation itself. what only a sponsored site needs belongs in that site's own fork.`
		).toEqual([]);
	});

	it('lists no leftover that no longer names one', () => {
		expect(LEFT_OVER.filter((file) => !naming.includes(file))).toEqual([]);
	});
});
