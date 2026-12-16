import type { NextFunction, Request, Response } from 'express';

import { AppError } from 'errors/AppError';
import { serializeAccount } from 'helpers/serializers';
import { accountSchemas } from 'schemas/accountSchemas';
import { accountService } from 'services/accountService';
import type {
	AccountResponse,
	CreateAccountBody,
	CreateDepositBody,
	DepositResponse,
} from 'types/http/account';

export const accountController = {
	async create(
		req: Request<Request['params'], AccountResponse, CreateAccountBody>,
		res: Response<AccountResponse>,
		next: NextFunction,
	): Promise<void> {
		try {
			const account = await accountService.create(req.body);
			res.status(201).json(serializeAccount(account));
		} catch (error) {
			next(AppError.from(error).addContext({ controller: 'accounts.create' }));
		}
	},
	async getById(
		req: Request<{ id: string }>,
		res: Response<AccountResponse>,
		next: NextFunction,
	): Promise<void> {
		try {
			const id = accountSchemas.id.parse(req.params.id);
			const account = await accountService.getById(id);
			res.status(200).json(serializeAccount(account));
		} catch (error) {
			next(AppError.from(error).addContext({ controller: 'accounts.getById' }));
		}
	},
	async deposit(
		req: Request<{ id: string }, DepositResponse, CreateDepositBody>,
		res: Response<DepositResponse>,
		next: NextFunction,
	): Promise<void> {
		try {
			const id = accountSchemas.id.parse(req.params.id);
			const { deposit, balance } = await accountService.deposit(
				id,
				req.body.amount,
			);
			res
				.status(201)
				.json({
					id: deposit.id.toString(),
					accountId: deposit.account_id.toString(),
					amount: deposit.amount.toString(),
					balance: balance.toString(),
				});
		} catch (error) {
			next(AppError.from(error).addContext({ controller: 'accounts.deposit' }));
		}
	},
};
