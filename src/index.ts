import { env } from 'env';

import { createApp } from 'app';
import { db } from 'database/index';

// env is imported first, so the environment is validated before anything starts.
// Every boot migrates and seeds (the seed is idempotent), then serves.
await db.migrate.latest();
await db.seed.run();

createApp().listen(env.PORT, () => {
	console.warn(`[server] listening on port ${env.PORT}`);
});
