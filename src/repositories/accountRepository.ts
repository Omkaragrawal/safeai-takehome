import { BaseRepository } from 'repositories/baseRepository';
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
	} as const;
}

export const accountRepository = new AccountRepository();
