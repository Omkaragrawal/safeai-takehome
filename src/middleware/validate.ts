import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { z } from 'zod';

// Validates and sanitizes req.body against a Zod schema: strips unknown keys,
// coerces types and applies defaults, then replaces req.body with the clean data.
// On failure responds 400 with a flattened error map. Works for a single object
// or an array of objects (z.array(...)).
export function validateBody(schema: z.ZodType): RequestHandler {
	return (req: Request, res: Response, next: NextFunction): void => {
		const result = schema.safeParse(req.body);
		if (!result.success) {
			res.status(400).json({ errors: z.flattenError(result.error) });
			return;
		}
		req.body = result.data;
		next();
	};
}
