import { afterEach, describe, expect, it, vi } from 'vitest';

// The app reads SQLITE_FILE through src/database/config.ts (not env.ts), so config.ts
// must treat a blank/whitespace value as unset the same way env.ts does.
describe('database config (sqlite)', () => {
	const original = process.env.SQLITE_FILE;

	afterEach(() => {
		if (original === undefined) {
			delete process.env.SQLITE_FILE;
		} else {
			process.env.SQLITE_FILE = original;
		}
		vi.resetModules();
	});

	it('T10-28 treats an all-whitespace SQLITE_FILE as unset and uses the in-memory db', async () => {
		process.env.SQLITE_FILE = '   ';
		vi.resetModules();
		const config = (await import('database/config')).default;
		expect(config).toMatchObject({
			client: 'better-sqlite3',
			connection: { filename: ':memory:' },
			pool: { min: 1, max: 1 },
		});
	});
});
