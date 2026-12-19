import type { Knex } from 'knex';
import pg from 'pg';

// Trim each env var and treat a blank/whitespace value as unset, the same way
// env.ts does. config.ts runs on the knex CLI path, so it cannot import env.ts.
const clean = (value: string | undefined): string | undefined => {
	const trimmed = value?.trim();
	return trimmed === undefined || trimmed === '' ? undefined : trimmed;
};

const client = (clean(process.env.DB_CLIENT) ?? 'sqlite').toLowerCase();

const sqliteFile = clean(process.env.SQLITE_FILE) ?? ':memory:';

export const parseInt8 = (value: string): bigint => BigInt(value);

if (client === 'pg') {
	pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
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
				port: Number(clean(process.env.PGPORT) ?? 5432),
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
			// :memory: data lives in one connection; pin the pool to it (knex's SQLite default, made explicit)
			pool: {
				...(sqliteFile === ':memory:' ? { min: 1, max: 1 } : {}),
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
