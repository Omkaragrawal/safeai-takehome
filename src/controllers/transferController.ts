import type { NextFunction, Request, Response } from 'express';

import { AppError } from 'errors/AppError';
import { serializeTransfer } from 'helpers/serializers';
import { transferService } from 'services/transferService';
import type { CreateTransferBody, TransferResponse } from 'types/http/transfer';

export const transferController = {
	async create(
		req: Request<Request['params'], TransferResponse, CreateTransferBody>,
		res: Response<TransferResponse>,
		next: NextFunction,
	): Promise<void> {
		try {
			const transfer = await transferService.create(req.body);
			res.status(201).json(serializeTransfer(transfer));
		} catch (error) {
			next(AppError.from(error).addContext({ controller: 'transfers.create' }));
		}
	},
};
