import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Knex } from 'knex';
import request from 'supertest';
import { vi } from 'vitest';

type FileWallet = {
	api: ReturnType<typeof request>;
	db: Knex;
	invariant: typeof import('./invariant');
};

export async function withFileWallet(
	run: (boot: () => Promise<FileWallet>) => Promise<void>,
): Promise<void> {
	const directory = await mkdtemp(join(tmpdir(), 'wallet-quality-'));
	let connection: Knex | undefined;
	try {
		vi.stubEnv('SQLITE_FILE', join(directory, 'wallet.sqlite3'));
		await run(async (): Promise<FileWallet> => {
			await connection?.destroy();
			vi.resetModules();
			const { db } = await import('database/index');
			connection = db;
			const { createApp } = await import('app');
			const invariant = await import('./invariant');
			await db.migrate.latest();
			return { api: request(createApp()), db, invariant };
		});
	} finally {
		try {
			await connection?.destroy();
		} finally {
			vi.unstubAllEnvs();
			vi.resetModules();
			await rm(directory, { recursive: true, force: true });
		}
	}
}
