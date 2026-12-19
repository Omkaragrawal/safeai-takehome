import { Router } from 'express';

import { transferController } from 'controllers/transferController';
import { validateBody } from 'middleware/validate';
import { transferSchemas } from 'schemas/transferSchemas';

export const TransfersRouter = Router();

TransfersRouter.post(
	'/',
	validateBody(transferSchemas.create),
	transferController.create,
);
