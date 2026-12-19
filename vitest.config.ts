import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

const srcDir = resolve('src');

// Mirror tsconfig `paths: { '*': ['./src/*'] }` for Vitest without catching npm
// packages: one alias per root `src` entry, matched only at a path boundary
// (`^name(?=/|$)`). Root `.ts` files register without their extension, so tests
// import 'env', never 'env.ts' (an alias with `.ts` would break tsc — TS2877).
// Exported so tests can assert against the real alias array (not a re-declared
// copy); it is the exact array wired into `resolve.alias` below.
export const alias = readdirSync(srcDir, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() || entry.name.endsWith('.ts'))
	.map((entry) => {
		const name =
			entry.isDirectory() ? entry.name : entry.name.replace(/\.ts$/, '');
		const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return {
			find: new RegExp(`^${escaped}(?=/|$)`),
			replacement: resolve(srcDir, entry.name),
		};
	});

export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts'],
		// File-backed SQLite boots can take longer under parallel load.
		testTimeout: 30_000,
		// A blank SQLITE_FILE means in-memory; a shell SQLITE_FILE must never reach
		// tests, because test setup deletes rows.
		env: { DB_CLIENT: 'sqlite', NODE_ENV: 'test', SQLITE_FILE: '' },
	},
	resolve: { alias },
});
