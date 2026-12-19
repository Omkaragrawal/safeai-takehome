import type { Knex } from 'knex';

import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { withContext } from 'errors/withContext';
import { accountRepository } from 'repositories/accountRepository';
import { depositRepository } from 'repositories/depositRepository';
import { ledgerEntryRepository } from 'repositories/ledgerEntryRepository';
import { BaseService } from 'services/baseService';
import { MAX_INT64 } from 'types/constants/database';
import type { Account } from 'types/database/account';
import type { Deposit } from 'types/database/deposit';
import type { CreateAccountBody } from 'types/http/account';

class AccountService extends BaseService {
	@withContext('accounts.create')
	public create(
		{ name, startingBalance }: CreateAccountBody,
		executor: Knex = db,
	): Promise<Account> {
		// Knex rolls back when the handler throws or rejects. An explicit
		// rollback would attempt a second rollback.
		return executor.transaction(async (trx): Promise<Account> => {
			const account = await accountRepository.insert(trx, {
				name,
				balance: startingBalance,
			});
			if (startingBalance > BigInt(0)) {
				await this.recordDeposit(trx, account.id, startingBalance);
			}
			return account;
		});
	}

	@withContext('accounts.getById')
	public async getById(id: bigint, executor: Knex = db): Promise<Account> {
		const account = await accountRepository.findById(executor, id);
		if (account === undefined) {
			throw new AppError(ErrorCodes.ACCOUNT_NOT_FOUND);
		}
		return account;
	}

	@withContext('accounts.deposit')
	public deposit(
		id: bigint,
		amount: bigint,
		executor: Knex = db,
	): Promise<{ deposit: Deposit; balance: bigint }> {
		// Knex rolls back when the handler throws or rejects. An explicit
		// rollback would attempt a second rollback.
		return executor.transaction(async (trx) => {
			const account = await accountRepository.findById(trx, id);
			if (account === undefined) {
				throw new AppError(ErrorCodes.ACCOUNT_NOT_FOUND);
			}
			const ceiling = MAX_INT64 - amount;
			const balance = await accountRepository.addToBalance(trx, id, {
				amount,
				ceiling,
			});
			if (balance === undefined) {
				throw new AppError(ErrorCodes.BALANCE_LIMIT_EXCEEDED);
			}
			const deposit = await this.recordDeposit(trx, id, amount);
			return { deposit, balance };
		});
	}

	private async recordDeposit(
		trx: Knex.Transaction,
		accountId: bigint,
		amount: bigint,
	): Promise<Deposit> {
		const deposit = { account_id: accountId, amount };
		const entry = await ledgerEntryRepository.insert(trx, deposit);
		return depositRepository.insert(trx, {
			...deposit,
			ledger_entry_id: entry.id,
		});
	}
}

export const accountService = new AccountService();
