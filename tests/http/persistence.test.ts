import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Knex } from 'knex';
import request, { type Response } from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { balanceOf, createAccount, expectProblem } from '../helpers/http';

describe('SQLite persistence', (): void => {
	const transfersPath = '/transfers';
	const keyHeader = 'Idempotency-Key';
	const moneyTables = [
		'accounts',
		'deposits',
		'ledger_entries',
		'transfers',
	] as const;
	let directory: string | undefined;
	let connection: Knex | undefined;

	beforeEach(async (): Promise<void> => {
		directory = await mkdtemp(join(tmpdir(), 'wallet-persistence-'));
		vi.stubEnv('SQLITE_FILE', join(directory, 'wallet.sqlite3'));
	});

	async function close(): Promise<void> {
		await connection?.destroy();
		connection = undefined;
	}

	afterEach(async (): Promise<void> => {
		try {
			await close();
		} finally {
			vi.unstubAllEnvs();
			vi.resetModules();
			if (directory !== undefined) {
				await rm(directory, { recursive: true, force: true });
				directory = undefined;
			}
		}
	});

	async function boot(): Promise<{
		api: ReturnType<typeof request>;
		db: Knex;
		invariant: typeof import('../helpers/invariant');
	}> {
		await close();
		vi.resetModules();
		const { db } = await import('database/index');
		connection = db;
		const { createApp } = await import('app');
		const invariant = await import('../helpers/invariant');
		await db.migrate.latest();
		return { api: request(createApp()), db, invariant };
	}

	async function populate(
		api: ReturnType<typeof request>,
		key?: string,
	): Promise<{
		body: { fromAccountId: string; toAccountId: string; amount: string };
		original: Response;
	}> {
		const fromAccountId = await createAccount(api, 'A', '500');
		const toAccountId = await createAccount(api, 'B', '0');
		await api
			.post(`/accounts/${fromAccountId}/deposits`)
			.send({ amount: '200' })
			.expect(201);
		const body = { fromAccountId, toAccountId, amount: '150' };
		const transfer = api.post(transfersPath).send(body);
		if (key !== undefined) {
			transfer.set(keyHeader, key);
		}
		return { body, original: await transfer.expect(201) };
	}

	it('W6-01 accounts and balances survive a restart', async (): Promise<void> => {
		const first = await boot();
		const { body } = await populate(first.api);
		const restarted = await boot();
		expect(await balanceOf(restarted.api, body.fromAccountId)).toBe('550');
		expect(await balanceOf(restarted.api, body.toAccountId)).toBe('150');
		await restarted.invariant.assertInvariant();
	});

	it('W6-02 the stored transfer reply survives a restart', async (): Promise<void> => {
		const key = 'w6-02';
		const first = await boot();
		const { body, original } = await populate(first.api, key);
		const { api, invariant } = await boot();
		const replay = await api
			.post(transfersPath)
			.set(keyHeader, key)
			.send(body)
			.expect(201);
		expect(replay.text).toBe(original.text);
		expect(await invariant.countRows('transfers')).toBe(BigInt(1));
		await invariant.assertInvariant();
	});

	it('W6-03 a stored refusal survives a restart and later funding', async (): Promise<void> => {
		const key = 'w6-03';
		const first = await boot();
		const fromAccountId = await createAccount(first.api, 'A', '100');
		const toAccountId = await createAccount(first.api, 'B', '0');
		const body = { fromAccountId, toAccountId, amount: '500' };
		const refusal = await first.api
			.post(transfersPath)
			.set(keyHeader, key)
			.send(body);
		expectProblem(refusal, '007', transfersPath);
		const { api, invariant } = await boot();
		await api
			.post(`/accounts/${fromAccountId}/deposits`)
			.send({ amount: '500' })
			.expect(201);
		const replay = await api.post(transfersPath).set(keyHeader, key).send(body);
		expectProblem(replay, '007', transfersPath);
		expect(await balanceOf(api, fromAccountId)).toBe('600');
		expect(await balanceOf(api, toAccountId)).toBe('0');
		expect(await invariant.countRows('transfers')).toBe(BigInt(0));
		await invariant.assertInvariant();
	});

	it('W6-04 refused requests leave no money records after a restart', async (): Promise<void> => {
		const first = await boot();
		const fromAccountId = await createAccount(first.api, 'A', '100');
		const toAccountId = await createAccount(first.api, 'B', '0');
		const refusal = await first.api
			.post(transfersPath)
			.send({ fromAccountId, toAccountId, amount: '500' });
		expectProblem(refusal, '007', transfersPath);
		const depositsPath = `/accounts/${fromAccountId}/deposits`;
		const invalid = await first.api.post(depositsPath).send({ amount: '0' });
		expectProblem(invalid, '002', depositsPath);
		const missingPath = '/accounts/999999999999999999/deposits';
		const missing = await first.api.post(missingPath).send({ amount: '10' });
		expectProblem(missing, '005', missingPath);

		const { api, invariant } = await boot();
		expect(await balanceOf(api, fromAccountId)).toBe('100');
		expect(await balanceOf(api, toAccountId)).toBe('0');
		expect(await invariant.countRows('accounts')).toBe(BigInt(2));
		expect(await invariant.countRows('deposits')).toBe(BigInt(1));
		expect(await invariant.countRows('ledger_entries')).toBe(BigInt(1));
		expect(await invariant.countRows('transfers')).toBe(BigInt(0));
		await invariant.assertInvariant();
	});

	it('W6-05 migrations preserve data on a second boot', async (): Promise<void> => {
		const snapshot = (db: Knex): Promise<unknown[]> =>
			Promise.all(
				moneyTables.map((table) => db(table).select('*').orderBy('id')),
			);
		const first = await boot();
		await populate(first.api);
		const before = await snapshot(first.db);
		const restarted = await boot();
		expect(await snapshot(restarted.db)).toEqual(before);
		await restarted.invariant.assertInvariant();
	});
});
