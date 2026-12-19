import type { Account } from 'types/database/account';
import type { Deposit } from 'types/database/deposit';
import type { AccountResponse, DepositResponse } from 'types/http/account';

export const serializeAccount = ({
	id,
	name,
	balance,
}: Account): AccountResponse => ({
	id: id.toString(),
	name,
	balance: balance.toString(),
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
