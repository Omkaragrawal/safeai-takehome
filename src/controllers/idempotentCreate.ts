import type { Request, Response } from 'express';
import type { Knex } from 'knex';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { problemContentType, serializeProblem } from 'errors/serializeProblem';
import { readIdempotencyKey } from 'middleware/idempotencyKey';
import { idempotencyService } from 'services/idempotencyService';
import type { StoredResponse } from 'types/database/idempotencyKey';
import type { ErrorContext } from 'types/errors/appError';

export async function sendCreated(
	req: Request,
	res: Response,
	{
		fingerprintFields,
		context,
		execute,
	}: {
		fingerprintFields: readonly string[];
		context: ErrorContext;
		execute: (executor?: Knex) => Promise<object>;
	},
): Promise<void> {
	const key = readIdempotencyKey(req);
	if (key === undefined) {
		res.status(201).json(await execute());
		return;
	}

	const response = await idempotencyService.run(
		key,
		JSON.stringify(fingerprintFields),
		async (trx): Promise<StoredResponse> => {
			let body: object;
			try {
				body = await execute(trx);
			} catch (error) {
				const e = AppError.from(error).addContext(context);
				if (
					e.errorCode !== ErrorCodes.ACCOUNT_NOT_FOUND &&
					e.errorCode !== ErrorCodes.INSUFFICIENT_FUNDS &&
					e.errorCode !== ErrorCodes.BALANCE_LIMIT_EXCEEDED
				) {
					throw e;
				}
				return {
					response_status: e.status,
					response_content_type: `${problemContentType}; charset=utf-8`,
					response_body: JSON.stringify(serializeProblem(e, req.originalUrl)),
				};
			}
			return {
				response_status: 201,
				response_content_type: 'application/json; charset=utf-8',
				response_body: JSON.stringify(body),
			};
		},
	);
	res
		.status(response.response_status)
		.set('Content-Type', response.response_content_type)
		.send(response.response_body);
}
