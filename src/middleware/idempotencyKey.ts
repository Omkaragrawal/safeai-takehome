import type { NextFunction, Request, Response } from 'express';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';

export const readIdempotencyKey = (req: Request): string | undefined =>
	req.get('Idempotency-Key');

export const validateIdempotencyKey = (
	req: Request,
	_res: Response,
	next: NextFunction,
): void => {
	const key = readIdempotencyKey(req);
	if (
		key !== undefined &&
		(key.length === 0 || key.length > 255 || /[^!-~]/.test(key))
	) {
		next(new AppError(ErrorCodes.VALIDATION_FAILED, 'Invalid Idempotency-Key'));
		return;
	}
	next();
};
