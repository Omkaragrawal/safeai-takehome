import type { NextFunction, Request, Response } from 'express';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';

// The single response formatter. It decides nothing: every status, title and code
// comes from AppError.from, and undefined keys drop out of the JSON.
/* eslint-disable @typescript-eslint/max-params -- Express needs 4 args for an error handler */
export const errorHandler = (
	error: unknown,
	req: Request,
	res: Response,
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- unused but required for the arity
	_next: NextFunction,
): void => {
	const e = AppError.from(error);
	// Server faults carry a cause we log but never leak; client errors stay quiet.
	if (e.status >= 500) {
		console.error(e.code, e.cause ?? e);
	}
	res
		.status(e.status)
		.type('application/problem+json')
		.json({
			type: 'about:blank',
			title: e.title,
			status: e.status,
			detail: e.detail,
			instance: req.originalUrl,
			code: e.code,
			errors: e.errors,
		});
};
/* eslint-enable @typescript-eslint/max-params */

// No route matched: hand a 404 to the error handler so every reply shares one format.
export const notFoundHandler = (
	_req: Request,
	_res: Response,
	next: NextFunction,
): void => {
	next(new AppError(ErrorCodes.ROUTE_NOT_FOUND));
};
