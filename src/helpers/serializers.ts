import type { Account } from 'types/database/account';
import type { AccountResponse } from 'types/http/account';

export const serializeAccount = ({
	id,
	name,
	balance,
}: Account): AccountResponse => ({
	id: id.toString(),
	name,
	balance: balance.toString(),
});
