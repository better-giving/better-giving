import { resolve } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		restoreMocks: true,
		unstubGlobals: true,
		unstubEnvs: true,
		setupFiles: [resolve(import.meta.dirname, '../../test-setup/scrub-env.ts')],
		environment: 'node',
		include: ['src/**/*.{test,spec}.ts'],
		exclude: [
			...configDefaults.exclude,
			'**/archive/**',
			'**/backup/**',
			'**/scratch/**',
			'**/results/**'
		]
	}
});
