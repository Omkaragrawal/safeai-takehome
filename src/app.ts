import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import responseTime from 'response-time';

import { errorHandler, notFoundHandler } from 'middleware/errorHandler';
import { AccountsRouter } from 'routers/AccountsRouter';
import { TransfersRouter } from 'routers/TransfersRouter';

// Builds the Express app: security, compression, timing and logging, JSON parsing,
// then the shared 404 and problem+json error handlers.
export const createApp = (): Express => {
	const app = express();
	app.use(helmet());
	app.use(compression());
	app.use(responseTime({ digits: 3, suffix: true }));
	app.use(morgan(':method :url :status :res[x-response-time]'));
	app.use(cors());
	app.use(express.json());
	app.use('/accounts', AccountsRouter);
	app.use('/transfers', TransfersRouter);
	app.use(notFoundHandler);
	app.use(errorHandler);
	return app;
};
