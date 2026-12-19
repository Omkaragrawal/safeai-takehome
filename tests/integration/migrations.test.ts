import { it, expect } from 'vitest';

import { withFileWallet } from '../helpers/fileWallet';
import { createAccount, expectProblem } from '../helpers/http';
import { walletTables } from '../helpers/quality';

it('Q2-01 rolls all migrations down and back up on disk', async (): Promise<void> => {
	await withFileWallet(async (boot): Promise<void> => {
		const { api, db, invariant } = await boot();
		const fromAccountId = await createAccount(api, 'A', '500');
		const toAccountId = await createAccount(api, 'B', '0');
		const key = 'migration-transfer';
		await api
			.post('/transfers')
			.set('Idempotency-Key', key)
			.send({ fromAccountId, toAccountId, amount: '100' })
			.expect(201);
		await invariant.assertInvariant();

		expect(await db.raw('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);
		await db.migrate.rollback(undefined, true);
		const tables = await db('sqlite_master')
			.where('type', 'table')
			.whereRaw("name NOT GLOB 'sqlite_*'")
			.orderBy('name')
			.pluck('name');
		expect(tables).toEqual(['knex_migrations', 'knex_migrations_lock']);

		await db.migrate.latest();
		for (const table of walletTables) {
			expect(await db.schema.hasTable(table), table).toBe(true);
			expect(await invariant.countRows(table), table).toBe(BigInt(0));
		}
		const [done, pending] = (await db.migrate.list()) as [unknown[], unknown[]];
		expect(done).toHaveLength(3);
		expect(pending).toHaveLength(0);

		const path = `/accounts/${fromAccountId}`;
		expectProblem(await api.get(path), '005', path);
		await api
			.post('/accounts')
			.set('Idempotency-Key', key)
			.send({ name: 'New', startingBalance: '50' })
			.expect(201);
		for (const table of [
			'accounts',
			'deposits',
			'ledger_entries',
			'idempotency_keys',
		]) {
			expect(await invariant.countRows(table), table).toBe(BigInt(1));
		}
		await invariant.assertInvariant();
	});
});
