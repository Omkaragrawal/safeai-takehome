import type { z } from 'zod';

import type { transferSchemas } from 'schemas/transferSchemas';

export type CreateTransferBody = z.infer<typeof transferSchemas.create>;

export type TransferResponse = {
	id: string;
	fromAccountId: string;
	toAccountId: string;
	amount: string;
};
