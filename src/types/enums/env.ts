// Keys of every environment variable the app reads. Values equal their names so
// the env Zod schema and process.env lookups can key off the enum.
// Enum caveat: import only on the app (tsx) path — never from the knex CLI path
// (knexfile.ts, config.ts, migrations, seeds), which rejects enums.
export enum EnvKey {
	NODE_ENV = 'NODE_ENV',
	PORT = 'PORT',
	DB_CLIENT = 'DB_CLIENT',
	PG_URL = 'PG_URL',
	PGHOST = 'PGHOST',
	PGPORT = 'PGPORT',
	PGUSER = 'PGUSER',
	PGPASSWORD = 'PGPASSWORD',
	PGDATABASE = 'PGDATABASE',
	SQLITE_FILE = 'SQLITE_FILE',
	CORS_ORIGINS = 'CORS_ORIGINS',
}
