import { resolve } from 'node:path';
export default {
  resolve: { alias: { '$lib': resolve(import.meta.dirname, 'src/lib') } },
  test: { pool: process.env.VITEST_POOL || undefined, maxWorkers: process.env.VITEST_WORKERS || undefined, expect: { requireAssertions: true }, restoreMocks: true, unstubGlobals: true, environment: 'node', include: ['src/**/*.db.spec.ts'] }
};
