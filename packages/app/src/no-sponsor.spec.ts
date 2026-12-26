import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
const SELF = 'packages/app/src/no-sponsor.spec.ts';

const TEXT = /\.(?:[jt]sx?|mjs|css|html|json|md|sql|ya?ml|svg)$/;

/**
 * the donation form's sponsor row, older than this guard and still to be moved out, as how many
 * lines of each file name one. a number here only goes down.
 */
const LEFT_OVER: Readonly<Record<string, number>> = {
	'packages/form/custom-elements.json': 4,
	'packages/form/src/checkout.machine.spec.ts': 14,
	'packages/form/src/checkout.machine.ts': 3,
	'packages/form/src/config.spec.ts': 49,
	'packages/form/src/config.ts': 23,
	'packages/form/src/connect.spec.ts': 10,
	'packages/form/src/connect.ts': 7,
	'packages/form/src/element.dom.spec.ts': 80,
	'packages/form/src/element.ts': 2,
	'packages/form/src/fee.spec.ts': 1,
	'packages/form/src/styles/parts.css': 5,
	'packages/form/src/v1.ts': 24,
	'packages/form/src/views.ts': 20
};

/**
 * every text file git holds or would add under packages/ and docs/ but this one. git does the
 * listing so that what a build writes, which .gitignore names, is not read.
 */
function textFiles(): string[] {
	const listed = execFileSync(
		'git',
		['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'packages', 'docs'],
		{ cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
	);
	return [...new Set(listed.split('\0'))].filter(
		(file) => TEXT.test(file) && file !== SELF && existsSync(resolve(ROOT, file))
	);
}

/** how many lines of `file` name a sponsor, its own path counting as one. */
function namings(file: string): number {
	return [file, ...readFileSync(resolve(ROOT, file), 'utf8').split('\n')].filter((line) =>
		/sponsor/i.test(line)
	).length;
}

describe('no fiscal sponsor in this repository', () => {
	const files = textFiles();

	it('finds the packages and the docs to scan', () => {
		// an empty list would pass the assertion below vacuously, and a wrong `ROOT` is how.
		expect(files).toContain('packages/app/src/lib/donate/page.css');
		expect(files).toContain('packages/emails/src/templates/grant-requested.tsx');
		expect(files).toContain('packages/emails-preview/emails/grant-requested.tsx');
		expect(files).toContain('docs/configuration.md');
	});

	it('names one nowhere but in the form code still to be moved out', () => {
		const naming = Object.fromEntries(
			files.map((file) => [file, namings(file)] as const).filter(([, lines]) => lines > 0)
		);
		expect(
			naming,
			"a gift here is made to the organisation itself: what only a sponsored site needs belongs in that site's own fork. where a leftover line was taken out, lower its file's number."
		).toEqual(LEFT_OVER);
	});
});
