import type { NextFunction, Request, Response } from 'express';

import { AppError } from 'errors/AppError';
import { accountSchemas } from 'schemas/accountSchemas';
import { accountService } from 'services/accountService';
import type { Account } from 'types/database/account';
import type { AccountResponse, CreateAccountBody } from 'types/http/account';

const serializeAccount = ({ id, name, balance }: Account): AccountResponse => ({
	id: id.toString(),
	name,
	balance: balance.toString(),
});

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
};
