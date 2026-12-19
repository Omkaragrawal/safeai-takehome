import { BaseRepository } from 'repositories/baseRepository';
import type {
	Deposit,
	DepositInsert,
	DepositUpdate,
} from 'types/database/deposit';

class DepositRepository extends BaseRepository<
	Deposit,
	DepositInsert,
	DepositUpdate
> {
	protected override readonly table = 'deposits';

	protected override readonly bigintColumns = [
		'id',
		'account_id',
		'amount',
		'ledger_entry_id',
	] as const;

	protected override readonly codes = {
		insert: 'deposits.insert',
		insertMany: 'deposits.insertMany',
		findById: 'deposits.findById',
		findByIds: 'deposits.findByIds',
	} as const;
}

export const depositRepository = new DepositRepository();
