import type { NextFunction, Request, Response } from 'express';

import { sendCreated } from 'controllers/idempotentCreate';
import { AppError } from 'errors/AppError';
import { serializeTransfer } from 'helpers/serializers';
import {
	assertDifferentAccounts,
	transferService,
} from 'services/transferService';
import type { CreateTransferBody, TransferResponse } from 'types/http/transfer';

export const transferController = {
	async create(
		req: Request<Request['params'], TransferResponse, CreateTransferBody>,
		res: Response<TransferResponse>,
		next: NextFunction,
	): Promise<void> {
		try {
			const { fromAccountId, toAccountId, amount } = req.body;
			assertDifferentAccounts(req.body);
			await sendCreated(req, res, {
				fingerprintFields: [
					'/transfers',
					fromAccountId.toString(),
					toAccountId.toString(),
					amount.toString(),
				],
				context: { controller: 'transfers.create' },
				execute: async (executor): Promise<TransferResponse> => {
					const transfer = await transferService.create(req.body, executor);
					return serializeTransfer(transfer);
				},
			});
		} catch (error) {
			next(AppError.from(error).addContext({ controller: 'transfers.create' }));
		}
	},
};
