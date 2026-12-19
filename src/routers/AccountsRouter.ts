import { Router } from 'express';

import { accountController } from 'controllers/accountController';
import { validateIdempotencyKey } from 'middleware/idempotencyKey';
import { validateBody } from 'middleware/validate';
import { accountSchemas } from 'schemas/accountSchemas';

export const AccountsRouter = Router();

AccountsRouter.post(
	'/',
	validateIdempotencyKey,
	validateBody(accountSchemas.create),
	accountController.create,
);
AccountsRouter.get('/:id', accountController.getById);
AccountsRouter.post(
	'/:id/deposits',
	validateIdempotencyKey,
	validateBody(accountSchemas.deposit),
	accountController.deposit,
);
