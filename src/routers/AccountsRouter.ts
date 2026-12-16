import { Router } from 'express';

import { accountController } from 'controllers/accountController';
import { validateBody } from 'middleware/validate';
import { accountSchemas } from 'schemas/accountSchemas';

export const AccountsRouter = Router();

AccountsRouter.post(
	'/',
	validateBody(accountSchemas.create),
	accountController.create,
);
AccountsRouter.get('/:id', accountController.getById);
AccountsRouter.post(
	'/:id/deposits',
	validateBody(accountSchemas.deposit),
	accountController.deposit,
);
