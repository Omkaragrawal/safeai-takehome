import { Router } from 'express';

import { transferController } from 'controllers/transferController';
import { validateIdempotencyKey } from 'middleware/idempotencyKey';
import { validateBody } from 'middleware/validate';
import { transferSchemas } from 'schemas/transferSchemas';

export const TransfersRouter = Router();

TransfersRouter.post(
	'/',
	validateIdempotencyKey,
	validateBody(transferSchemas.create),
	transferController.create,
);
