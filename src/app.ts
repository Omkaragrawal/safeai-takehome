import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import responseTime from 'response-time';

import { env } from 'env';
import { errorHandler, notFoundHandler } from 'middleware/errorHandler';
import { noStore } from 'middleware/noStore';
import { requireJson } from 'middleware/requireJson';
import { AccountsRouter } from 'routers/AccountsRouter';
import { TransfersRouter } from 'routers/TransfersRouter';

// Builds the Express app: security, compression, timing and logging, JSON parsing,
// then the shared 404 and problem+json error handlers.
export const createApp = (): Express => {
	const app = express();
	app.disable('etag');
	app.use(noStore);
	app.use(helmet());
	app.use(compression());
	app.use(responseTime({ digits: 3, suffix: true }));
	app.use(morgan(':method :url :status :res[x-response-time]'));
	if (env.CORS_ORIGINS?.length) {
		app.use(
			cors({
				origin: env.CORS_ORIGINS,
				methods: ['GET', 'POST'],
				allowedHeaders: ['Content-Type', 'Idempotency-Key'],
			}),
		);
	}
	app.use(requireJson);
	app.use(express.json());
	app.use('/accounts', AccountsRouter);
	app.use('/transfers', TransfersRouter);
	app.use(notFoundHandler);
	app.use(errorHandler);
	return app;
};
