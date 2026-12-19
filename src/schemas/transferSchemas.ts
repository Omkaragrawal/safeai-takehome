import { z } from 'zod';

import { accountSchemas, positiveAmountSchema } from 'schemas/accountSchemas';

export const transferSchemas = {
	create: z.object({
		fromAccountId: accountSchemas.id,
		toAccountId: accountSchemas.id,
		amount: positiveAmountSchema,
	}),
};
