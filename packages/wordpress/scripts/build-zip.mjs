import {
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const PLUGIN_SLUG = 'better-giving-donation-form';

const REQUIRED_FILES = [
	'better-giving-donation-form.php',
	'readme.txt',
	'uninstall.php',
	'includes/class-settings.php',
	'includes/class-api-client.php',
	'includes/class-rest.php',
	'includes/class-renderer.php',
	'blocks/donation-form/block.json',
	'blocks/donation-form/editor.asset.php',
	'blocks/donation-form/editor.css',
	'blocks/donation-form/editor.js'
];

// fixed DOS timestamp (2026-01-01 00:00:00) so repeated builds emit identical archives.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/**
 * collects all non-hidden files under `rootDir` in locale-independent code-point order.
 *
 * @param {string} rootDir
 * @param {string} [currentDir]
 * @returns {string[]}
 */
function collectFiles(rootDir, currentDir = rootDir) {
	const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
		a.name < b.name ? -1 : a.name > b.name ? 1 : 0
	);
	/** @type {string[]} */
	const files = [];
	for (const entry of entries) {
		if (entry.name.startsWith('.')) continue;
		const fullPath = join(currentDir, entry.name);
		if (entry.isSymbolicLink()) {
			throw new Error(`Refusing to package symbolic link: ${fullPath}`);
		}
		if (entry.isDirectory()) {
			files.push(...collectFiles(rootDir, fullPath));
		} else if (entry.isFile()) {
			const rel = relative(rootDir, fullPath).split('\\').join('/');
			files.push(rel);
		}
	}
	return files;
}

/**
 * encodes an array of `{ name, data }` entries into a standard PKZIP archive buffer.
 *
 * @param {Array<{ name: string, data: Buffer }>} entries
 * @returns {Buffer}
 */
function encodeZip(entries) {
	/** @type {Buffer[]} */
	const localParts = [];
	/** @type {Buffer[]} */
	const centralParts = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = Buffer.from(entry.name, 'utf8');
		const rawData = entry.data;
		const deflated = deflateRawSync(rawData);
		const useDeflate = deflated.length < rawData.length;
		const method = useDeflate ? 8 : 0;
		const body = useDeflate ? deflated : rawData;
		const checksum = crc32(rawData) >>> 0;

		const localHeader = Buffer.alloc(30);
		localHeader.writeUInt32LE(0x04034b50, 0);
		localHeader.writeUInt16LE(20, 4);
		localHeader.writeUInt16LE(0x0800, 6);
		localHeader.writeUInt16LE(method, 8);
		localHeader.writeUInt16LE(DOS_TIME, 10);
		localHeader.writeUInt16LE(DOS_DATE, 12);
		localHeader.writeUInt32LE(checksum, 14);
		localHeader.writeUInt32LE(body.length, 18);
		localHeader.writeUInt32LE(rawData.length, 22);
		localHeader.writeUInt16LE(nameBytes.length, 26);
		localHeader.writeUInt16LE(0, 28);

		localParts.push(localHeader, nameBytes, body);

		const centralHeader = Buffer.alloc(46);
		centralHeader.writeUInt32LE(0x02014b50, 0);
		centralHeader.writeUInt16LE((3 << 8) | 20, 4);
		centralHeader.writeUInt16LE(20, 6);
		centralHeader.writeUInt16LE(0x0800, 8);
		centralHeader.writeUInt16LE(method, 10);
		centralHeader.writeUInt16LE(DOS_TIME, 12);
		centralHeader.writeUInt16LE(DOS_DATE, 14);
		centralHeader.writeUInt32LE(checksum, 16);
		centralHeader.writeUInt32LE(body.length, 20);
		centralHeader.writeUInt32LE(rawData.length, 24);
		centralHeader.writeUInt16LE(nameBytes.length, 28);
		centralHeader.writeUInt16LE(0, 30);
		centralHeader.writeUInt16LE(0, 32);
		centralHeader.writeUInt16LE(0, 34);
		centralHeader.writeUInt16LE(0, 36);
		centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
		centralHeader.writeUInt32LE(offset, 42);

		centralParts.push(centralHeader, nameBytes);
		offset += localHeader.length + nameBytes.length + body.length;
	}

	const centralDir = Buffer.concat(centralParts);
	const endRecord = Buffer.alloc(22);
	endRecord.writeUInt32LE(0x06054b50, 0);
	endRecord.writeUInt16LE(0, 4);
	endRecord.writeUInt16LE(0, 6);
	endRecord.writeUInt16LE(entries.length, 8);
	endRecord.writeUInt16LE(entries.length, 10);
	endRecord.writeUInt32LE(centralDir.length, 12);
	endRecord.writeUInt32LE(offset, 16);
	endRecord.writeUInt16LE(0, 20);

	return Buffer.concat([...localParts, centralDir, endRecord]);
}

/**
 * packages the WordPress plugin directory into an installable ZIP archive.
 *
 * @param {{ pluginDir?: string, outFile?: string }} [options]
 * @returns {{ outFile: string, files: string[], size: number }}
 */
export function buildPluginZip(options = {}) {
	const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const pluginDir = resolve(options.pluginDir ?? join(packageRoot, 'plugin'));
	const outFile = resolve(options.outFile ?? join(packageRoot, 'dist', `${PLUGIN_SLUG}.zip`));

	const relFiles = collectFiles(pluginDir);
	const missing = REQUIRED_FILES.filter((file) => !relFiles.includes(file));
	if (missing.length > 0) {
		throw new Error(`Plugin source is missing required files: ${missing.join(', ')}`);
	}

	const entries = relFiles.map((relPath) => {
		const fullPath = join(pluginDir, relPath);
		const stat = statSync(fullPath);
		if (!stat.isFile()) {
			throw new Error(`Expected regular file at ${fullPath}`);
		}
		return {
			name: posix.join(PLUGIN_SLUG, relPath),
			data: readFileSync(fullPath)
		};
	});

	const zipBuffer = encodeZip(entries);
	mkdirSync(dirname(outFile), { recursive: true });
	writeFileSync(outFile, zipBuffer);

	return {
		outFile,
		files: entries.map((entry) => entry.name),
		size: zipBuffer.length
	};
}

/**
 * runs the CLI entry point when invoked directly.
 *
 * @param {string[]} argv
 */
function runCli(argv) {
	if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
		console.log('Usage: node scripts/build-zip.mjs');
		return;
	}
	if (argv.length > 0) {
		console.error(`Unexpected arguments: ${argv.join(' ')}\nUsage: node scripts/build-zip.mjs`);
		process.exitCode = 2;
		return;
	}
	try {
		const result = buildPluginZip();
		console.log(`Built ${result.outFile} (${result.files.length} files, ${result.size} bytes)`);
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exitCode = 1;
	}
}

function isDirectRun() {
	if (!process.argv[1]) return false;
	try {
		return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return false;
	}
}

if (isDirectRun()) {
	runCli(process.argv.slice(2));
}
