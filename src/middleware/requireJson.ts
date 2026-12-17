import type { NextFunction, Request, Response } from 'express';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';

export const requireJson = (
	req: Request,
	_res: Response,
	next: NextFunction,
): void => {
	const hasBody =
		Number(req.get('Content-Length')) > 0 ||
		req.get('Transfer-Encoding') !== undefined;
	if (hasBody && !req.is('application/json')) {
		next(new AppError(ErrorCodes.UNSUPPORTED_MEDIA_TYPE));
		return;
	}
	next();
};
