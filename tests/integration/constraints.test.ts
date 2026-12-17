import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { balanceOf } from '../helpers/http';
import { walletSnapshot } from '../helpers/quality';

const transfer = {
	id: BigInt(31),
	from_account_id: BigInt(1),
	to_account_id: BigInt(2),
	amount: BigInt(1),
	debit_ledger_entry_id: BigInt(12),
	credit_ledger_entry_id: BigInt(13),
};
const storedKey = {
	key: 'fixture',
	request_fingerprint: '[]',
	response_status: 201,
	response_content_type: 'application/json',
	response_body: '{}',
};

async function insertFixture(): Promise<void> {
	await db('accounts').insert([
		{ id: BigInt(1), name: 'A', balance: BigInt(6) },
		{ id: BigInt(2), name: 'B', balance: BigInt(1) },
	]);
	await db('ledger_entries').insert([
		{ id: BigInt(11), account_id: BigInt(1), amount: BigInt(6) },
		{ id: BigInt(12), account_id: BigInt(1), amount: BigInt(-1) },
		{ id: BigInt(13), account_id: BigInt(2), amount: BigInt(1) },
	]);
	await db('deposits').insert({
		id: BigInt(21),
		account_id: BigInt(1),
		amount: BigInt(6),
		ledger_entry_id: BigInt(11),
	});
	await db('transfers').insert(transfer);
}

describe('SQLite constraints', (): void => {
	const api = request(createApp());
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	async function expectRejected(sql: string, suffix: string): Promise<void> {
		const before = await walletSnapshot(db);
		const a = await balanceOf(api, '1');
		const b = await balanceOf(api, '2');
		await expect(db.raw(sql)).rejects.toMatchObject({
			code: `SQLITE_CONSTRAINT_${suffix}`,
		});
		expect(await balanceOf(api, '1')).toBe(a);
		expect(await balanceOf(api, '2')).toBe(b);
		expect(await walletSnapshot(db)).toEqual(before);
	}

	it('Q2-02 enables foreign keys on the app connection', async (): Promise<void> => {
		expect(await db.raw('PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);
	});

	it.each([
		"INSERT INTO accounts (id, name, balance) VALUES (3, 'C', -1)",
		'UPDATE accounts SET balance = -1 WHERE id = 1',
		'INSERT INTO ledger_entries (id, account_id, amount) VALUES (14, 1, 0)',
		'UPDATE deposits SET amount = 0 WHERE id = 21',
		'UPDATE deposits SET amount = -1 WHERE id = 21',
		'UPDATE transfers SET amount = 0 WHERE id = 31',
		'UPDATE transfers SET amount = -1 WHERE id = 31',
		'UPDATE transfers SET to_account_id = 1 WHERE id = 31',
		'UPDATE transfers SET debit_ledger_entry_id = 13 WHERE id = 31',
	])('Q2-03 enforces CHECK on %s', async (sql): Promise<void> => {
		await insertFixture();
		await expectRejected(sql, 'CHECK');
	});

	it.each([
		['UPDATE ledger_entries SET account_id = 99 WHERE id = 11', 'FOREIGNKEY'],
		['UPDATE deposits SET account_id = 99 WHERE id = 21', 'FOREIGNKEY'],
		['UPDATE deposits SET ledger_entry_id = 99 WHERE id = 21', 'FOREIGNKEY'],
		['UPDATE transfers SET from_account_id = 99 WHERE id = 31', 'FOREIGNKEY'],
		['UPDATE transfers SET to_account_id = 99 WHERE id = 31', 'FOREIGNKEY'],
		[
			'UPDATE transfers SET debit_ledger_entry_id = 99 WHERE id = 31',
			'FOREIGNKEY',
		],
		[
			'UPDATE transfers SET credit_ledger_entry_id = 99 WHERE id = 31',
			'FOREIGNKEY',
		],
		['DELETE FROM accounts WHERE id = 1', 'FOREIGNKEY'],
		[
			'INSERT INTO deposits (id, account_id, amount, ledger_entry_id) VALUES (22, 1, 6, 11)',
			'UNIQUE',
		],
		[
			'INSERT INTO transfers (id, from_account_id, to_account_id, amount, debit_ledger_entry_id, credit_ledger_entry_id) VALUES (32, 1, 2, 1, 11, 13)',
			'UNIQUE',
		],
		[
			"INSERT INTO idempotency_keys SELECT * FROM idempotency_keys WHERE key = 'fixture'",
			'PRIMARYKEY',
		],
		["INSERT INTO accounts (id, name) VALUES (1, 'Duplicate')", 'PRIMARYKEY'],
		['INSERT INTO accounts (id, name) VALUES (3, NULL)', 'NOTNULL'],
	])('Q2-04 enforces %s (%s)', async (sql, suffix): Promise<void> => {
		await insertFixture();
		if (sql.startsWith('INSERT INTO idempotency_keys')) {
			await db('idempotency_keys').insert(storedKey);
		}
		await expectRejected(sql, suffix);
	});
});
