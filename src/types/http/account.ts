import type { z } from 'zod';

import type { accountSchemas } from 'schemas/accountSchemas';

export type CreateAccountBody = z.infer<typeof accountSchemas.create>;

export type AccountResponse = { id: string; name: string; balance: string };

export type CreateDepositBody = z.infer<typeof accountSchemas.deposit>;

export type DepositResponse = {
	id: string;
	accountId: string;
	amount: string;
	balance: string;
};
