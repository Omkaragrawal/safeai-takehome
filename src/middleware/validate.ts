import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { z } from 'zod';

// Validates req.body against a Zod schema, then replaces it with the clean data.
// On failure passes the ZodError to next() so the error handler owns the response.
export function validateBody(schema: z.ZodType): RequestHandler {
	return (req: Request, _res: Response, next: NextFunction): void => {
		const result = schema.safeParse(req.body);
		if (!result.success) {
			next(result.error);
			return;
		}
		req.body = result.data;
		next();
	};
}
