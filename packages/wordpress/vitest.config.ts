import { resolve } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

const sharedExclude = [
	...configDefaults.exclude,
	'**/archive/**',
	'**/backup/**',
	'**/scratch/**',
	'**/results/**'
];

const setupFiles = [resolve(import.meta.dirname, '../../test-setup/scrub-env.ts')];

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		restoreMocks: true,
		unstubGlobals: true,
		unstubEnvs: true,
		projects: [
			{
				extends: true,
				test: {
					name: 'node',
					environment: 'node',
					setupFiles,
					include: ['src/**/*.{test,spec}.ts'],
					exclude: [...sharedExclude, 'src/**/*.dom.{test,spec}.ts']
				}
			},
			{
				extends: true,
				test: {
					name: 'dom',
					environment: 'happy-dom',
					environmentOptions: {
						happyDOM: {
							settings: {
								handleDisabledFileLoadingAsSuccess: true
							}
						}
					},
					setupFiles,
					include: ['src/**/*.dom.{test,spec}.ts'],
					exclude: sharedExclude
				}
			}
		]
	}
});
