import type { Account } from 'types/database/account';
import type { Deposit } from 'types/database/deposit';
import type { Transfer } from 'types/database/transfer';
import type { AccountResponse, DepositResponse } from 'types/http/account';
import type { TransferResponse } from 'types/http/transfer';

export const serializeAccount = ({
	id,
	name,
	balance,
}: Account): AccountResponse => ({
	id: id.toString(),
	name,
	balance: balance.toString(),
});

export const serializeTransfer = (transfer: Transfer): TransferResponse => ({
	id: transfer.id.toString(),
	fromAccountId: transfer.from_account_id.toString(),
	toAccountId: transfer.to_account_id.toString(),
	amount: transfer.amount.toString(),
});

export const serializeDeposit = (
	deposit: Deposit,
	balance: bigint,
): DepositResponse => ({
	id: deposit.id.toString(),
	accountId: deposit.account_id.toString(),
	amount: deposit.amount.toString(),
	balance: balance.toString(),
});
