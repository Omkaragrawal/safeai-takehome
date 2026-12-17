import request from 'supertest';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { balanceOf, createAccount, expectProblem } from '../helpers/http';
import { assertInvariant, countRows, MAX } from '../helpers/invariant';
import {
	expectQualityProblem,
	expectReplay,
	failOn,
	recordQueries,
	walletSnapshot,
	walletTables,
} from '../helpers/quality';

describe('SQLite transactions', (): void => {
	const api = request(createApp());
	const keyHeader = 'Idempotency-Key';
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterEach(assertInvariant);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	it.each([
		['create', false],
		['create', true],
		['deposit', false],
		['deposit', true],
		['transfer', false],
		['transfer', true],
	] as const)(
		'Q2-05 rolls back a failed %s (keyed: %s)',
		async (operation, keyed): Promise<void> => {
			const a =
				operation === 'create' ? undefined : (
					await createAccount(api, 'A', '100')
				);
			const b =
				operation === 'transfer' ?
					await createAccount(api, 'B', '0')
				:	undefined;
			const path =
				operation === 'create' ? '/accounts'
				: operation === 'deposit' ? `/accounts/${a}/deposits`
				: '/transfers';
			const body =
				operation === 'create' ? { name: 'A', startingBalance: '500' }
				: operation === 'deposit' ? { amount: '50' }
				: { fromAccountId: a, toAccountId: b, amount: '40' };
			const before = await walletSnapshot(db);
			const remove = await failOn(
				db,
				operation === 'transfer' ? 'transfers' : 'deposits',
			);
			const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
			try {
				const post = api.post(path).send(body);
				if (keyed) {
					post.set(keyHeader, 'mid-write');
				}
				const response = await post;
				expectQualityProblem(response, '000', path);
				expect(response.body).not.toHaveProperty('detail');
				expect(response.body).not.toHaveProperty('errors');
			} finally {
				log.mockRestore();
				await remove();
			}
			expect(await walletSnapshot(db)).toEqual(before);
			if (a !== undefined) {
				expect(await balanceOf(api, a)).toBe('100');
			}
			if (b !== undefined) {
				expect(await balanceOf(api, b)).toBe('0');
			}
		},
	);

	it('Q2-06 rolls back the transfer when its key insert fails', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', '0');
		const before = await walletSnapshot(db);
		const remove = await failOn(db, 'idempotency_keys');
		const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
		try {
			const response = await api
				.post('/transfers')
				.set(keyHeader, 'key-write')
				.send({ fromAccountId: a, toAccountId: b, amount: '40' });
			expectQualityProblem(response, '000', '/transfers');
		} finally {
			log.mockRestore();
			await remove();
		}
		expect(await balanceOf(api, a)).toBe('100');
		expect(await balanceOf(api, b)).toBe('0');
		expect(await walletSnapshot(db)).toEqual(before);
	});

	it('Q2-07 rolls back to the savepoint before storing the refusal', async (): Promise<void> => {
		const nearMax = (BigInt(MAX) - BigInt(7)).toString();
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', nearMax);
		const post = (): request.Test =>
			api
				.post('/transfers')
				.set(keyHeader, 'sp-1')
				.send({ fromAccountId: a, toAccountId: b, amount: '10' });
		const { result, queries } = await recordQueries(db, post);
		expectProblem(result, '008', '/transfers');
		expect(await balanceOf(api, a)).toBe('100');
		expect(await balanceOf(api, b)).toBe(nearMax);
		expect(await countRows('transfers')).toBe(BigInt(0));
		expect(await countRows('ledger_entries')).toBe(BigInt(2));
		expect(await countRows('deposits')).toBe(BigInt(2));
		expect(
			await db('idempotency_keys').select('key', 'response_status'),
		).toEqual([{ key: 'sp-1', response_status: 422 }]);

		const rollback = queries.findIndex((sql): boolean =>
			/^rollback to savepoint\b/i.test(sql),
		);
		const insert = queries.findIndex((sql): boolean =>
			/^insert into [`"]?idempotency_keys\b/i.test(sql),
		);
		const commit = queries.findIndex((sql): boolean => /^commit\b/i.test(sql));
		expect(rollback).toBeGreaterThanOrEqual(0);
		expect(insert).toBeGreaterThan(rollback);
		expect(commit).toBeGreaterThan(insert);
		expectReplay(await post(), result);
	});

	it('Q2-08 updates timestamps only for real account changes', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', '0');
		const old = '2000-01-01 00:00:00';
		for (const table of walletTables) {
			await db.raw('UPDATE ?? SET created_at = ?, updated_at = ?', [
				table,
				old,
				old,
			]);
		}
		const deposit = (): request.Test =>
			api
				.post(`/accounts/${a}/deposits`)
				.set(keyHeader, 'ts-1')
				.send({ amount: '5' });
		await deposit().expect(201);
		await api
			.post('/transfers')
			.send({ fromAccountId: a, toAccountId: b, amount: '10' })
			.expect(201);

		const timestamps = async (): Promise<
			{ created_at: string; updated_at: string }[][]
		> =>
			Promise.all(
				walletTables.map(
					(table): PromiseLike<{ created_at: string; updated_at: string }[]> =>
						db(table)
							.select<{ created_at: string; updated_at: string }[]>(
								'created_at',
								'updated_at',
							)
							.orderBy(table === 'idempotency_keys' ? 'key' : 'id'),
				),
			);
		const before = await timestamps();
		for (const row of before[0]) {
			expect(row.created_at).toBe(old);
			expect(row.updated_at > old).toBe(true);
		}
		for (const rows of before.slice(1)) {
			for (const row of rows) {
				expect(row.updated_at).toBe(row.created_at);
			}
		}
		expectProblem(
			await api
				.post('/transfers')
				.send({ fromAccountId: a, toAccountId: b, amount: '1000' }),
			'007',
			'/transfers',
		);
		expect(await timestamps()).toEqual(before);
		await deposit().expect(201);
		expect(await timestamps()).toEqual(before);
	});
});
