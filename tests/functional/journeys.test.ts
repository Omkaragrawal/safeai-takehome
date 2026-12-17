import request from 'supertest';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
} from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { balanceOf, createAccount, expectProblem } from '../helpers/http';
import {
	assertInvariant,
	countRows,
	depositsFor,
	ledgerEntriesFor,
	MAX,
} from '../helpers/invariant';
import {
	expectQualityProblem,
	expectReplay,
	walletSnapshot,
} from '../helpers/quality';

describe('Wallet journeys', (): void => {
	const api = request(createApp());
	const header = 'Idempotency-Key';
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterEach(assertInvariant);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	function transfer(
		[fromAccountId, toAccountId]: [string, string],
		amount: string,
		key?: string,
	): request.Test {
		const post = api
			.post('/transfers')
			.send({ fromAccountId, toAccountId, amount });
		return key === undefined ? post : post.set(header, key);
	}

	function deposit(id: string, amount: string): request.Test {
		return api.post(`/accounts/${id}/deposits`).send({ amount });
	}

	it('Q3-01 opens, funds, pays, retries, reads and audits', async (): Promise<void> => {
		const openA = (): request.Test =>
			api
				.post('/accounts')
				.set(header, 'open-a')
				.send({ name: '  Asha  ', startingBalance: '1000' });
		const opened = await openA().expect(201);
		const a = (opened.body as { id: string }).id;
		const ravi = await api
			.post('/accounts')
			.set(header, 'open-r')
			.send({ name: 'Ravi' })
			.expect(201);
		const r = (ravi.body as { id: string }).id;
		await deposit(r, '500').set(header, 'fund-r').expect(201);
		const payment = await transfer([a, r], '350', 'pay-1').expect(201);
		expectReplay(
			await api
				.post('/transfers')
				.set(header, 'pay-1')
				.send({ amount: '350', toAccountId: r, fromAccountId: a }),
			payment,
		);
		await transfer([r, a], '50', 'back-1').expect(201);
		expectReplay(await openA(), opened);
		expect(await balanceOf(api, a)).toBe('700');
		expect(await balanceOf(api, r)).toBe('800');

		const aEntries = await ledgerEntriesFor(BigInt(a));
		const rEntries = await ledgerEntriesFor(BigInt(r));
		expect(aEntries.map((entry): bigint => entry.amount).sort()).toEqual([
			BigInt(-350),
			BigInt(1000),
			BigInt(50),
		]);
		expect(rEntries.map((entry): bigint => entry.amount).sort()).toEqual([
			BigInt(-50),
			BigInt(350),
			BigInt(500),
		]);
		const entries = new Map(
			[...aEntries, ...rEntries].map((entry): [bigint, typeof entry] => [
				entry.id,
				entry,
			]),
		);
		const deposits = [
			...(await depositsFor(BigInt(a))),
			...(await depositsFor(BigInt(r))),
		];
		for (const row of deposits) {
			expect(entries.get(row.ledgerEntryId)).toMatchObject({
				accountId: row.accountId,
				amount: row.amount,
			});
		}
		const transfers = await db('transfers').select<Record<string, string>[]>(
			[
				'from_account_id',
				'to_account_id',
				'amount',
				'debit_ledger_entry_id',
				'credit_ledger_entry_id',
			].map((column): ReturnType<typeof db.raw> =>
				db.raw('CAST(?? AS TEXT) AS ??', [column, column]),
			),
		);
		for (const row of transfers) {
			expect(entries.get(BigInt(row.debit_ledger_entry_id))).toMatchObject({
				accountId: BigInt(row.from_account_id),
				amount: -BigInt(row.amount),
			});
			expect(entries.get(BigInt(row.credit_ledger_entry_id))).toMatchObject({
				accountId: BigInt(row.to_account_id),
				amount: BigInt(row.amount),
			});
		}
		expect(await countRows('deposits')).toBe(BigInt(2));
		expect(transfers).toHaveLength(2);
		expect(await countRows('idempotency_keys')).toBe(BigInt(5));
	});

	it('Q3-02 replays the refusal after funding and pays with a fresh key', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', '0');
		const refusal = await transfer([a, b], '250', 'try-1');
		expectProblem(refusal, '007', '/transfers');
		const funded = await deposit(a, '200').expect(201);
		expect(funded.body).toMatchObject({ balance: '300' });
		expectReplay(await transfer([a, b], '250', 'try-1'), refusal);
		await transfer([a, b], '250', 'try-2').expect(201);
		expect(await balanceOf(api, a)).toBe('50');
		expect(await balanceOf(api, b)).toBe('250');
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('Q3-03 reuses a key after both unstored 400s', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '500');
		const b = await createAccount(api, 'B', '100');
		expectQualityProblem(
			await transfer([a, a], '100', 'fix-1'),
			'006',
			'/transfers',
		);
		expectProblem(await transfer([a, b], '0', 'fix-1'), '002', '/transfers');
		const paid = await transfer([a, b], '100', 'fix-1').expect(201);
		expectReplay(await transfer([a, b], '100', 'fix-1'), paid);
		expect(await balanceOf(api, a)).toBe('400');
		expect(await balanceOf(api, b)).toBe('200');
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('Q3-04 preserves exact bigint values at both edges', async (): Promise<void> => {
		const a = await createAccount(api, 'A', MAX);
		const b = await createAccount(api, 'B', '0');
		await transfer([a, b], MAX).expect(201);
		expect(await balanceOf(api, a)).toBe('0');
		expect(await balanceOf(api, b)).toBe(MAX);
		expect((await deposit(a, '1').expect(201)).body).toMatchObject({
			balance: '1',
		});
		const before = await walletSnapshot(db);
		expectProblem(await transfer([b, a], MAX), '008', '/transfers');
		expect(await balanceOf(api, a)).toBe('1');
		expect(await balanceOf(api, b)).toBe(MAX);
		expect(await walletSnapshot(db)).toEqual(before);
		await transfer([b, a], (BigInt(MAX) - BigInt(1)).toString()).expect(201);
		expect(await balanceOf(api, a)).toBe(MAX);
		expect(await balanceOf(api, b)).toBe('1');
		expectProblem(await deposit(a, '1'), '008', `/accounts/${a}/deposits`);
		expect((await deposit(b, '1').expect(201)).body).toMatchObject({
			balance: '2',
		});
		expect(
			BigInt(await balanceOf(api, a)) + BigInt(await balanceOf(api, b)),
		).toBe(BigInt(MAX) + BigInt(2));
		await assertInvariant();

		const w = await createAccount(api, 'W', '9007199254740993');
		const e = await createAccount(api, 'E', '0');
		const r = await createAccount(api, 'R', '0');
		expect((await deposit(w, '7').expect(201)).body).toMatchObject({
			balance: '9007199254741000',
		});
		await transfer([w, e], '9007199254740995').expect(201);
		await transfer([e, r], '9007199254740994').expect(201);
		expect(await balanceOf(api, w)).toBe('5');
		expect(await balanceOf(api, e)).toBe('1');
		expect(await balanceOf(api, r)).toBe('9007199254740994');
	});

	it('Q3-07 uses the decoded account id for a deposit replay', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '0');
		const original = await deposit(a, '4').set(header, 'enc').expect(201);
		const encoded = `%3${a[0]}${a.slice(1)}`;
		expectReplay(await deposit(encoded, '4').set(header, 'enc'), original);
		expect(await balanceOf(api, a)).toBe('4');
		expect(await countRows('deposits')).toBe(BigInt(1));
		expect(await countRows('idempotency_keys')).toBe(BigInt(1));
	});
});
