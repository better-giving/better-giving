import { spawnSync } from 'node:child_process';
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { buildPluginZip } from '../scripts/build-zip.mjs';

const BUILD_SCRIPT = resolve(import.meta.dirname, '../scripts/build-zip.mjs');

interface ZipEntry {
	name: string;
	method: number;
	dosTime: number;
	dosDate: number;
	content: Buffer;
}

/** parses a standard PKZIP archive buffer and validates every entry's CRC32 checksum. */
function readZip(buffer: Buffer): ZipEntry[] {
	let eocdOffset = -1;
	for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
		if (buffer.readUInt32LE(i) === 0x06054b50) {
			eocdOffset = i;
			break;
		}
	}
	if (eocdOffset === -1) {
		throw new Error('ZIP end-of-central-directory signature not found');
	}

	const entryCount = buffer.readUInt16LE(eocdOffset + 10);
	const centralOffset = buffer.readUInt32LE(eocdOffset + 16);
	const entries: ZipEntry[] = [];
	let cursor = centralOffset;

	for (let i = 0; i < entryCount; i += 1) {
		if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
			throw new Error(`Invalid central directory header at ${cursor}`);
		}
		const method = buffer.readUInt16LE(cursor + 10);
		const dosTime = buffer.readUInt16LE(cursor + 12);
		const dosDate = buffer.readUInt16LE(cursor + 14);
		const expectedCrc = buffer.readUInt32LE(cursor + 16);
		const compressedSize = buffer.readUInt32LE(cursor + 20);
		const uncompressedSize = buffer.readUInt32LE(cursor + 24);
		const nameLength = buffer.readUInt16LE(cursor + 28);
		const extraLength = buffer.readUInt16LE(cursor + 30);
		const commentLength = buffer.readUInt16LE(cursor + 32);
		const localOffset = buffer.readUInt32LE(cursor + 42);
		const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
		expect(buffer.readUInt32LE(cursor + 38) >>> 16).toBe(0o100644);
		cursor += 46 + nameLength + extraLength + commentLength;

		if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
			throw new Error(`Invalid local file header at ${localOffset}`);
		}
		const localNameLen = buffer.readUInt16LE(localOffset + 26);
		const localExtraLen = buffer.readUInt16LE(localOffset + 28);
		expect(
			buffer.subarray(localOffset + 30, localOffset + 30 + localNameLen).toString('utf8')
		).toBe(name);
		expect(buffer.readUInt16LE(localOffset + 8)).toBe(method);
		expect(buffer.readUInt16LE(localOffset + 10)).toBe(dosTime);
		expect(buffer.readUInt16LE(localOffset + 12)).toBe(dosDate);
		expect(buffer.readUInt32LE(localOffset + 14)).toBe(expectedCrc);
		expect(buffer.readUInt32LE(localOffset + 18)).toBe(compressedSize);
		expect(buffer.readUInt32LE(localOffset + 22)).toBe(uncompressedSize);
		const dataStart = localOffset + 30 + localNameLen + localExtraLen;
		const compressed = buffer.subarray(dataStart, dataStart + compressedSize);

		const content = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed);
		if (content.length !== uncompressedSize) {
			throw new Error(
				`Size mismatch for ${name}: expected ${uncompressedSize}, got ${content.length}`
			);
		}
		if (crc32(content) >>> 0 !== expectedCrc) {
			throw new Error(`CRC32 mismatch for ${name}`);
		}

		entries.push({ name, method, dosTime, dosDate, content });
	}

	return entries;
}

const PLUGIN_SRC = resolve(import.meta.dirname, '../plugin');
const FIXED_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), 'bg-wp-zip-'));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe('buildPluginZip', () => {
	it('packages a valid, repeatable WordPress plugin archive with required plugin files only', () => {
		const dir = makeTempDir();
		const firstOut = join(dir, 'first.zip');
		const secondOut = join(dir, 'second.zip');

		buildPluginZip({ outFile: firstOut });
		buildPluginZip({ outFile: secondOut });

		const firstBuf = readFileSync(firstOut);
		const secondBuf = readFileSync(secondOut);
		expect(firstBuf.equals(secondBuf)).toBe(true);

		const entries = readZip(firstBuf);
		const names = entries.map((entry) => entry.name);
		expect(names).toEqual([
			'better-giving-donation-form/better-giving-donation-form.php',
			'better-giving-donation-form/blocks/donation-form/block.json',
			'better-giving-donation-form/blocks/donation-form/editor.asset.php',
			'better-giving-donation-form/blocks/donation-form/editor.css',
			'better-giving-donation-form/blocks/donation-form/editor.js',
			'better-giving-donation-form/includes/class-api-client.php',
			'better-giving-donation-form/includes/class-renderer.php',
			'better-giving-donation-form/includes/class-rest.php',
			'better-giving-donation-form/includes/class-settings.php',
			'better-giving-donation-form/readme.txt',
			'better-giving-donation-form/uninstall.php'
		]);

		for (const entry of entries) {
			expect(entry.dosTime).toBe(0);
			expect(entry.dosDate).toBe(FIXED_DOS_DATE);
			const relPath = entry.name.replace(/^better-giving-donation-form\//, '');
			expect(entry.content.equals(readFileSync(join(PLUGIN_SRC, relPath)))).toBe(true);
		}
		expect(entries.some((entry) => entry.method === 8)).toBe(true);
	});

	it('excludes dotfiles and uses STORE when deflate would not shrink an entry', () => {
		const dir = makeTempDir();
		const copyDir = join(dir, 'plugin');
		cpSync(PLUGIN_SRC, copyDir, { recursive: true });
		writeFileSync(join(copyDir, '.DS_Store'), 'junk');
		writeFileSync(join(copyDir, 'tiny.txt'), 'ok');

		const outFile = join(dir, 'plugin.zip');
		buildPluginZip({ pluginDir: copyDir, outFile });
		const entries = readZip(readFileSync(outFile));

		expect(entries.some((entry) => entry.name.includes('.DS_Store'))).toBe(false);
		const tiny = entries.find((entry) => entry.name === 'better-giving-donation-form/tiny.txt');
		expect(tiny?.method).toBe(0);
		expect(tiny?.content.toString('utf8')).toBe('ok');
	});

	it('refuses to package symbolic links', () => {
		const dir = makeTempDir();
		const copyDir = join(dir, 'plugin');
		cpSync(PLUGIN_SRC, copyDir, { recursive: true });
		symlinkSync(join(copyDir, 'readme.txt'), join(copyDir, 'linked.txt'));

		expect(() =>
			buildPluginZip({
				pluginDir: copyDir,
				outFile: join(dir, 'symlink.zip')
			})
		).toThrow(/symbolic link/i);
	});

	it('builds the default ZIP from another directory and reports missing files without a new ZIP', () => {
		const root = makeTempDir();
		const scripts = join(root, 'scripts');
		mkdirSync(scripts);
		const script = join(scripts, 'build-zip.mjs');
		cpSync(BUILD_SCRIPT, script);
		const plugin = join(root, 'plugin');
		cpSync(PLUGIN_SRC, plugin, { recursive: true });
		const zip = join(root, 'dist', 'better-giving-donation-form.zip');
		const run = () => spawnSync(process.execPath, [script], { cwd: scripts, encoding: 'utf8' });
		const built = run();
		expect(built.status).toBe(0);
		expect(built.stdout).toContain(zip);
		const before = readFileSync(zip);
		expect(readZip(before).length).toBeGreaterThan(0);

		rmSync(join(plugin, 'better-giving-donation-form.php'));
		const broken = run();
		expect(broken.status).toBe(1);
		expect(broken.stderr).toContain('better-giving-donation-form.php');
		expect(readFileSync(zip).equals(before)).toBe(true);
	});

	it('prints usage on --help and exits with code 2 on unexpected CLI arguments', () => {
		const help = spawnSync(process.execPath, [BUILD_SCRIPT, '--help'], { encoding: 'utf8' });
		expect(help.status).toBe(0);
		expect(help.stdout).toContain('Usage: node scripts/build-zip.mjs');

		const bad = spawnSync(process.execPath, [BUILD_SCRIPT, '--unknown'], { encoding: 'utf8' });
		expect(bad.status).toBe(2);
		expect(bad.stderr).toContain('Unexpected arguments');
	});

	it('refuses to package when required plugin files are missing', () => {
		const dir = makeTempDir();
		writeFileSync(join(dir, 'readme.txt'), 'stub');

		expect(() =>
			buildPluginZip({
				pluginDir: dir,
				outFile: join(dir, 'broken.zip')
			})
		).toThrow(/missing required files/i);
	});
});
