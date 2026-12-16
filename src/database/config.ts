import type { Knex } from 'knex';
import pg from 'pg';

// Trim each env var and treat a blank/whitespace value as unset, the same way
// env.ts does. config.ts runs on the knex CLI path, so it cannot import env.ts.
const clean = (value: string | undefined): string | undefined => {
	const trimmed = value?.trim();
	return trimmed === undefined || trimmed === '' ? undefined : trimmed;
};

const client = (clean(process.env.DB_CLIENT) ?? 'sqlite').toLowerCase();
if (client !== 'sqlite' && client !== 'pg') {
	throw new Error('DB_CLIENT must be sqlite or pg');
}

const nodeEnv = clean(process.env.NODE_ENV)?.toLowerCase();
const sqliteFile =
	clean(process.env.SQLITE_FILE) ??
	(nodeEnv === 'test' ? ':memory:' : './wallet.sqlite3');
const pgPort = Number(clean(process.env.PGPORT) ?? 5432);

export const parseInt8 = (value: string): bigint => BigInt(value);

if (client === 'pg') {
	if (!Number.isInteger(pgPort) || pgPort < 1 || pgPort > 65535) {
		throw new Error('PGPORT must be an integer between 1 and 65535');
	}
	pg.types.setTypeParser(pg.types.builtins.INT8, parseInt8);
}

const shared = {
	// knex interpolates a failed query's bindings into the error message and throws
	// on a bigint binding (str.replace is not a function), hiding the real DB error.
	compileSqlOnError: false,
	migrations: {
		directory: 'src/database/migrations',
		extension: 'ts',
		loadExtensions: ['.ts'],
	},
	seeds: {
		directory: 'src/database/seeds',
		extension: 'ts',
		loadExtensions: ['.ts'],
	},
} satisfies Pick<Knex.Config, 'migrations' | 'seeds' | 'compileSqlOnError'>;

const config: Knex.Config =
	client === 'pg' ?
		{
			client: 'pg',
			connection: clean(process.env.PG_URL) ?? {
				host: clean(process.env.PGHOST) ?? 'localhost',
				port: pgPort,
				user: clean(process.env.PGUSER),
				password: clean(process.env.PGPASSWORD),
				database: clean(process.env.PGDATABASE),
			},
			...shared,
		}
	:	{
			client: 'better-sqlite3',
			connection: { filename: sqliteFile },
			useNullAsDefault: true,
			// Idempotency relies on one SQLite connection queueing transactions.
			pool: {
				min: 1,
				max: 1,
				afterCreate: (
					connection: { pragma: (statement: string) => unknown },
					done: (error: unknown, connection: unknown) => void,
				): void => {
					try {
						connection.pragma('foreign_keys = ON');
					} catch (error) {
						done(error, connection);
						return;
					}
					done(null, connection);
				},
			},
			...shared,
		};

export default config;
