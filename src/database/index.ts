import knex, { type Knex } from 'knex';

import config from 'database/config';

// Single shared connection pool for the app. Import as: import { db } from 'database/index'.
export const db: Knex = knex(config);

export default db;
