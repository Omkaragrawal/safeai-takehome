import type { Knex } from 'knex';

import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { withContext } from 'errors/withContext';
import { accountRepository } from 'repositories/accountRepository';
import { depositRepository } from 'repositories/depositRepository';
import { ledgerEntryRepository } from 'repositories/ledgerEntryRepository';
import { BaseService } from 'services/baseService';
import type { Account } from 'types/database/account';
import type { CreateAccountBody } from 'types/http/account';

class AccountService extends BaseService {
	@withContext('accounts.create')
	public create(
		{ name, startingBalance }: CreateAccountBody,
		executor: Knex = db,
	): Promise<Account> {
		return executor.transaction(async (trx): Promise<Account> => {
			const account = await accountRepository.insert(trx, {
				name,
				balance: startingBalance,
			});
			if (startingBalance > BigInt(0)) {
				const deposit = { account_id: account.id, amount: startingBalance };
				const entry = await ledgerEntryRepository.insert(trx, deposit);
				await depositRepository.insert(trx, {
					...deposit,
					ledger_entry_id: entry.id,
				});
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
}

export const accountService = new AccountService();
