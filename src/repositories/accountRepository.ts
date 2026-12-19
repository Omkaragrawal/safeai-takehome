import type { Knex } from 'knex';

import { withContext } from 'errors/withContext';
import {
	assignBigintColumns,
	BaseRepository,
} from 'repositories/baseRepository';
import type {
	Account,
	AccountInsert,
	AccountUpdate,
} from 'types/database/account';

class AccountRepository extends BaseRepository<
	Account,
	AccountInsert,
	AccountUpdate
> {
	protected override readonly table = 'accounts';

	protected override readonly bigintColumns = ['id', 'balance'] as const;

	protected override readonly codes = {
		insert: 'accounts.insert',
		insertMany: 'accounts.insertMany',
		findById: 'accounts.findById',
		findByIds: 'accounts.findByIds',
	} as const;

	@withContext('accounts.lockByIds')
	public async lockByIds(
		trx: Knex.Transaction,
		ids: readonly bigint[],
	): Promise<Account[]> {
		const rows = await trx(this.table)
			.whereIn(
				'id',
				ids.map((id) => id.toString()),
			)
			.orderBy('id')
			.forUpdate()
			.select<Record<string, unknown>[]>(this.selectColumns(trx));
		return rows.map((row) =>
			assignBigintColumns<Account>(row, this.bigintColumns),
		);
	}

	@withContext('accounts.addToBalance')
	public async addToBalance(
		executor: Knex.Transaction,
		id: bigint,
		{ amount, ceiling }: { amount: bigint; ceiling: bigint },
	): Promise<bigint | undefined> {
		const rows = await executor(this.table)
			.whereRaw('id = ? AND balance <= ?', [id.toString(), ceiling.toString()])
			.update(
				this.stampUpdate(executor, {
					balance: executor.raw('balance + ?', [amount.toString()]),
				}),
			)
			.returning<{ balance_text: string }[]>(
				executor.raw('CAST(balance AS TEXT) AS balance_text'),
			);
		const row = rows.at(0);
		return row === undefined ? undefined : BigInt(row.balance_text);
	}

	@withContext('accounts.subtractFromBalance')
	public async subtractFromBalance(
		executor: Knex.Transaction,
		id: bigint,
		amount: bigint,
	): Promise<number> {
		return executor(this.table)
			.whereRaw('id = ? AND balance >= ?', [id.toString(), amount.toString()])
			.update(
				this.stampUpdate(executor, {
					balance: executor.raw('balance - ?', [amount.toString()]),
				}),
			);
	}
}

export const accountRepository = new AccountRepository();
