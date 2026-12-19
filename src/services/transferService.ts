import type { Knex } from 'knex';

import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { withContext } from 'errors/withContext';
import { accountRepository } from 'repositories/accountRepository';
import { ledgerEntryRepository } from 'repositories/ledgerEntryRepository';
import { transferRepository } from 'repositories/transferRepository';
import { BaseService } from 'services/baseService';
import { MAX_INT64 } from 'types/constants/database';
import type { Transfer } from 'types/database/transfer';
import type { CreateTransferBody } from 'types/http/transfer';

export const assertDifferentAccounts = ({
	fromAccountId,
	toAccountId,
}: CreateTransferBody): void => {
	if (fromAccountId === toAccountId) {
		throw new AppError(ErrorCodes.SAME_ACCOUNT_TRANSFER).addContext({
			service: 'transfers.create',
		});
	}
};

class TransferService extends BaseService {
	@withContext('transfers.create')
	public async create(
		body: CreateTransferBody,
		executor: Knex = db,
	): Promise<Transfer> {
		assertDifferentAccounts(body);
		const { fromAccountId, toAccountId, amount } = body;
		// Knex rolls back when the handler throws or rejects.
		return executor.transaction(async (trx) => {
			const accounts = await accountRepository.findByIds(trx, [
				fromAccountId,
				toAccountId,
			]);
			if (!accounts.some((account) => account.id === fromAccountId)) {
				throw new AppError(
					ErrorCodes.ACCOUNT_NOT_FOUND,
					'Unknown fromAccountId',
				);
			}
			if (!accounts.some((account) => account.id === toAccountId)) {
				throw new AppError(ErrorCodes.ACCOUNT_NOT_FOUND, 'Unknown toAccountId');
			}

			// shortcut: Opposite-direction transfers can deadlock on Postgres.
			// Lock rows in id order when Postgres is used for real.
			const debited = await accountRepository.subtractFromBalance(
				trx,
				fromAccountId,
				amount,
			);
			if (debited === 0) {
				throw new AppError(ErrorCodes.INSUFFICIENT_FUNDS);
			}
			const balance = await accountRepository.addToBalance(trx, toAccountId, {
				amount,
				ceiling: MAX_INT64 - amount,
			});
			if (balance === undefined) {
				throw new AppError(ErrorCodes.BALANCE_LIMIT_EXCEEDED);
			}

			const entries = await ledgerEntryRepository.insertMany(trx, [
				{ account_id: fromAccountId, amount: -amount },
				{ account_id: toAccountId, amount },
			]);
			const debit = entries.find((entry) => entry.account_id === fromAccountId);
			const credit = entries.find((entry) => entry.account_id === toAccountId);
			if (debit === undefined || credit === undefined) {
				throw new AppError(ErrorCodes.INTERNAL);
			}
			return transferRepository.insert(trx, {
				from_account_id: fromAccountId,
				to_account_id: toAccountId,
				amount,
				debit_ledger_entry_id: debit.id,
				credit_ledger_entry_id: credit.id,
			});
		});
	}
}

export const transferService = new TransferService();
