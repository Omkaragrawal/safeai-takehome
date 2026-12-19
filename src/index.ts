import { env } from 'env';

import { promisify } from 'node:util';

import { createApp } from 'app';
import { db } from 'database/index';

// env is imported first, so the environment is validated before anything starts.
// Every boot migrates and seeds (the seed is idempotent), then serves.
await db.migrate.latest();
await db.seed.run();

const server = createApp().listen(env.PORT);

server.once('listening', (): void => {
	const address = server.address();
	if (address && typeof address === 'object') {
		console.warn(`[server] listening on port ${address.port}`);
	}
});

let shuttingDown = false;

const shutdown = (signal: NodeJS.Signals): void => {
	if (shuttingDown) {
		console.error(`[server] received ${signal} during shutdown`);
		process.exit(1);
	}
	shuttingDown = true;

	void promisify(server.close)
		.call(server)
		.then(async (): Promise<void> => {
			await db.destroy();
			process.exit(0);
		})
		.catch((error: unknown): void => {
			console.error('[server] shutdown failed', error);
			process.exit(1);
		});
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
