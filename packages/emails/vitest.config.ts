import { resolve } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

// one pool, node. a template here is never mounted — it is rendered to a string by react-dom's
// server renderer (`@react-email/render`'s `render()`, called from src/render.ts), and a spec
// asserts against the string that comes back. nothing under this package needs a document, so
// there is no dom pool the way packages/operator carries one.
export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// a spy, stubbed global or stubbed env one test installs is restored before the next runs
		restoreMocks: true,
		unstubGlobals: true,
		unstubEnvs: true,
		setupFiles: [resolve(import.meta.dirname, '../../test-setup/scrub-env.ts')],
		environment: 'node',
		include: ['src/**/*.{test,spec}.{ts,tsx}'],
		exclude: [
			...configDefaults.exclude,
			'**/archive/**',
			'**/backup/**',
			'**/scratch/**',
			'**/results/**'
		]
	}
});
