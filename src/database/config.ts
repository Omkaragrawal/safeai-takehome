import type { Knex } from 'knex';
import pg from 'pg';

const client = (process.env.DB_CLIENT ?? 'sqlite').toLowerCase();

if (client === 'pg') {
	pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
}

const shared = {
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
} satisfies Pick<Knex.Config, 'migrations' | 'seeds'>;

const config: Knex.Config =
	client === 'pg' ?
		{
			client: 'pg',
			connection: process.env.PG_URL ?? {
				host: process.env.PGHOST ?? 'localhost',
				port: Number(process.env.PGPORT ?? 5432),
				user: process.env.PGUSER,
				password: process.env.PGPASSWORD,
				database: process.env.PGDATABASE,
			},
			...shared,
		}
	:	{
			client: 'better-sqlite3',
			connection: { filename: process.env.SQLITE_FILE ?? './dev.sqlite3' },
			useNullAsDefault: true,
			...shared,
		};

export default config;
