import type { NextFunction, Request, Response } from 'express';

import { sendCreated } from 'controllers/idempotentCreate';
import { AppError } from 'errors/AppError';
import { serializeAccount, serializeDeposit } from 'helpers/serializers';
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
			const { name, startingBalance } = req.body;
			await sendCreated(req, res, {
				fingerprintFields: ['/accounts', name, startingBalance.toString()],
				context: { controller: 'accounts.create' },
				execute: async (executor): Promise<AccountResponse> =>
					serializeAccount(await accountService.create(req.body, executor)),
			});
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
			const { amount } = req.body;
			await sendCreated(req, res, {
				fingerprintFields: [
					'/accounts/:id/deposits',
					id.toString(),
					amount.toString(),
				],
				context: { controller: 'accounts.deposit' },
				execute: async (executor): Promise<DepositResponse> => {
					const { deposit, balance } = await accountService.deposit(
						id,
						amount,
						executor,
					);
					return serializeDeposit(deposit, balance);
				},
			});
		} catch (error) {
			next(AppError.from(error).addContext({ controller: 'accounts.deposit' }));
		}
	},
};
