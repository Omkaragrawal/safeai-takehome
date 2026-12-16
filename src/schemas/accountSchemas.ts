import { z } from 'zod';

import { MAX_INT64 } from 'types/constants/database';

const boundedDigits = (pattern: RegExp): z.ZodType<bigint, string> =>
	z
		.string()
		.max(19)
		.regex(pattern)
		.transform(BigInt)
		.pipe(z.bigint().max(MAX_INT64));

export const positiveAmountSchema = boundedDigits(/^[1-9][0-9]*$/);

export const accountSchemas = {
	create: z.object({
		name: z.string().trim().min(1).max(100),
		startingBalance: boundedDigits(/^(0|[1-9][0-9]*)$/).default(BigInt(0)),
	}),
	id: boundedDigits(/^[1-9][0-9]*$/),
	deposit: z.object({ amount: positiveAmountSchema }),
};
