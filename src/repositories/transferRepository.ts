import { BaseRepository } from 'repositories/baseRepository';
import type { Transfer, TransferInsert } from 'types/database/transfer';

class TransferRepository extends BaseRepository<Transfer, TransferInsert> {
	protected override readonly table = 'transfers';

	protected override readonly bigintColumns = [
		'id',
		'from_account_id',
		'to_account_id',
		'amount',
		'debit_ledger_entry_id',
		'credit_ledger_entry_id',
	] as const;

	protected override readonly codes = {
		insert: 'transfers.insert',
		insertMany: 'transfers.insertMany',
		findById: 'transfers.findById',
	} as const;
}

export const transferRepository = new TransferRepository();
