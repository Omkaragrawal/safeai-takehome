import { expect } from 'vitest';

import { db } from 'database/index';

type LedgerEntry = { id: bigint; accountId: bigint; amount: bigint };
type Deposit = LedgerEntry & { ledgerEntryId: bigint };

export const MAX = '9223372036854775807';

export async function countRows(table: string): Promise<bigint> {
	const [row] = await db(table).select<{ count: string }[]>(
		db.raw('CAST(COUNT(*) AS TEXT) AS count'),
	);
	return BigInt(row.count);
}

export async function ledgerEntriesFor(
	accountId: bigint,
): Promise<LedgerEntry[]> {
	const rows = await db('ledger_entries')
		.where('account_id', accountId.toString())
		.select<{ id: string; account_id: string; amount: string }[]>(
			db.raw('CAST(id AS TEXT) AS id'),
			db.raw('CAST(account_id AS TEXT) AS account_id'),
			db.raw('CAST(amount AS TEXT) AS amount'),
		);
	return rows.map((row) => ({
		id: BigInt(row.id),
		accountId: BigInt(row.account_id),
		amount: BigInt(row.amount),
	}));
}

export async function depositsFor(accountId: bigint): Promise<Deposit[]> {
	const rows = await db('deposits')
		.where('account_id', accountId.toString())
		.select<
			{
				id: string;
				account_id: string;
				amount: string;
				ledger_entry_id: string;
			}[]
		>(
			db.raw('CAST(id AS TEXT) AS id'),
			db.raw('CAST(account_id AS TEXT) AS account_id'),
			db.raw('CAST(amount AS TEXT) AS amount'),
			db.raw('CAST(ledger_entry_id AS TEXT) AS ledger_entry_id'),
		);
	return rows.map((row) => ({
		id: BigInt(row.id),
		accountId: BigInt(row.account_id),
		amount: BigInt(row.amount),
		ledgerEntryId: BigInt(row.ledger_entry_id),
	}));
}

export async function assertInvariant(): Promise<void> {
	const accounts = await db('accounts').select<
		{ id: string; balance: string }[]
	>(
		db.raw('CAST(id AS TEXT) AS id'),
		db.raw('CAST(balance AS TEXT) AS balance'),
	);
	const zero = BigInt(0);
	let totalBalance = zero;
	for (const account of accounts) {
		const balance = BigInt(account.balance);
		const entries = await ledgerEntriesFor(BigInt(account.id));
		const ledgerTotal = entries.reduce(
			(sum, entry) => sum + entry.amount,
			zero,
		);
		expect(balance, `ledger total for account ${account.id}`).toBe(ledgerTotal);
		expect(balance).toBeGreaterThanOrEqual(zero);
		expect(balance).toBeLessThanOrEqual(BigInt(MAX));
		totalBalance += balance;
	}
	const deposits = await db('deposits').select<{ amount: string }[]>(
		db.raw('CAST(amount AS TEXT) AS amount'),
	);
	const totalDeposits = deposits.reduce(
		(sum, row) => sum + BigInt(row.amount),
		zero,
	);
	expect(totalBalance).toBe(totalDeposits);
}
