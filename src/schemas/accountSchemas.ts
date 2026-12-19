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
		name: z
			.string()
			.trim()
			.min(1)
			.max(100)
			.refine((name): boolean => name.isWellFormed(), 'Invalid Unicode')
			.refine((name): boolean => {
				for (const character of name) {
					const code = character.charCodeAt(0);
					if (code <= 0x1f || code === 0x7f) {
						return false;
					}
				}
				return true;
			}, 'Control characters are not allowed'),
		startingBalance: boundedDigits(/^(0|[1-9][0-9]*)$/).default(BigInt(0)),
	}),
	id: boundedDigits(/^[1-9][0-9]*$/),
	deposit: z.object({ amount: positiveAmountSchema }),
};
