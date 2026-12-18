import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StartRefused, startServer } from './start.ts';

// the production half of the server, over a stand-in for build/server/index.js: what is under test
// is the order shutdown takes the doorbell, the deferred work and the database in, and a real
// build is a vite build no test run orders ahead of itself. the stand-in exports the three names
// ./start.ts reads from the bundle, and ../src/server/app.spec.ts holds the real entry to them.

interface DoorbellProbe {
	readonly run: Promise<void>;
	readonly stop: () => void;
}

declare global {
	var doorbellProbe: DoorbellProbe | undefined;
}

const BUNDLE = `
export function startRefusal(env) {
	return env.ADMIN_PASSWORD === 'refuse me' ? 'the stand-in refuses this env' : null;
}
export function createApp(runtime) {
	return async () => new Response(runtime.wired ? 'wired' : 'raw');
}
export function createBackground(runtime) {
	return {
		runtime: { ...runtime, wired: true },
		background: {
			start: async () => runtime.deferred.waitUntil(globalThis.doorbellProbe.run),
			stop: globalThis.doorbellProbe.stop
		}
	};
}
`;

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'better-giving-start-'));
	mkdirSync(join(root, 'build/server'), { recursive: true });
	mkdirSync(join(root, 'build/client'));
	writeFileSync(join(root, 'build/server/index.js'), BUNDLE);
});

afterEach(() => {
	globalThis.doorbellProbe = undefined;
	rmSync(root, { recursive: true, force: true });
});

describe('shutdown', () => {
	it('stops the doorbell, then waits for a run in flight before closing the database', async () => {
		const order: string[] = [];
		let finish: () => void = () => {};
		const run = new Promise<void>((resolve) => {
			finish = resolve;
		}).then(() => {
			order.push('run ended');
		});
		globalThis.doorbellProbe = { run, stop: () => order.push('doorbell stopped') };
		const client = createClient({ url: ':memory:' });
		const close = client.close.bind(client);
		vi.spyOn(client, 'close').mockImplementation(() => {
			order.push('database closed');
			close();
		});

		const started = await startServer({
			root,
			mode: 'production',
			port: 0,
			host: '127.0.0.1',
			staticDir: join(root, 'build/client'),
			client,
			source: {}
		});
		const stopping = started.shutdown();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(order).toEqual(['doorbell stopped']);

		finish();
		await stopping;
		expect(order).toEqual(['doorbell stopped', 'run ended', 'database closed']);
	});
});

describe('the app', () => {
	it('is built over the runtime the background work wired, not the raw one', async () => {
		globalThis.doorbellProbe = { run: Promise.resolve(), stop: () => {} };
		const client = createClient({ url: ':memory:' });
		const started = await startServer({
			root,
			mode: 'production',
			port: 0,
			host: '127.0.0.1',
			staticDir: join(root, 'build/client'),
			client,
			source: {}
		});

		const answer = await (await fetch(`${started.url}/anything`)).text();
		await started.shutdown();

		expect(answer).toBe('wired');
	});
});

describe('a bundle that refuses the env', () => {
	it('rejects with its refusal before the server listens', async () => {
		const listen = vi.spyOn(Server.prototype, 'listen');
		const client = createClient({ url: ':memory:' });

		const starting = startServer({
			root,
			mode: 'production',
			port: 0,
			host: '127.0.0.1',
			staticDir: join(root, 'build/client'),
			client,
			source: { ADMIN_PASSWORD: 'refuse me' }
		});

		await expect(starting).rejects.toThrow(new StartRefused('the stand-in refuses this env'));
		await expect(starting).rejects.toBeInstanceOf(StartRefused);
		expect(listen).not.toHaveBeenCalled();
		client.close();
	});
});

// static/ stands in for build/client/: vite copies the public directory (../vite.config.ts) into it
// whole, dot directories included.
const STATIC_DIR = resolve(import.meta.dirname, '../static');

/** the path apple's servers fetch the domain association file from (../static/_headers). */
const APPLE_PAY_FILE = '/.well-known/apple-developer-merchantid-domain-association';

// sha256 of the file as downloaded from
// https://stripe.com/files/apple-pay/apple-developer-merchantid-domain-association (9094 bytes, no
// trailing newline). it changes only when stripe reissues the file; a committed copy an editor or a
// line-ending rewrite altered fails it.
const APPLE_PAY_FILE_SHA256 = '2de7b483319c713bf649352f7f158f1fedbda92f546bebfe576ae0a2d2c526c6';

describe('the apple pay domain association file', () => {
	it('is served at its well-known path as plain text, with no redirect', async () => {
		globalThis.doorbellProbe = { run: Promise.resolve(), stop: () => {} };
		const client = createClient({ url: ':memory:' });
		const started = await startServer({
			root,
			mode: 'production',
			port: 0,
			host: '127.0.0.1',
			staticDir: STATIC_DIR,
			client,
			source: {}
		});

		const response = await fetch(`${started.url}${APPLE_PAY_FILE}`, { redirect: 'manual' });
		const body = Buffer.from(await response.arrayBuffer());
		await started.shutdown();

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
		expect(createHash('sha256').update(body).digest('hex')).toBe(APPLE_PAY_FILE_SHA256);
	});
});
