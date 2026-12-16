import pg from 'pg';
import { expect, it, vi } from 'vitest';

function loadConfig(): Promise<typeof import('database/config')> {
	vi.resetModules();
	return import('database/config');
}

it('Q1-12 builds SQLite and Postgres configuration from normalized env', async (): Promise<void> => {
	const parser = vi
		.spyOn(pg.types, 'setTypeParser')
		.mockImplementation((): void => {});
	try {
		vi.stubEnv('DB_CLIENT', undefined);
		vi.stubEnv('NODE_ENV', 'test');
		vi.stubEnv('SQLITE_FILE', undefined);
		const { default: sqlite } = await loadConfig();
		expect(sqlite).toMatchObject({
			client: 'better-sqlite3',
			useNullAsDefault: true,
			pool: { min: 1, max: 1 },
			compileSqlOnError: false,
		});
		const conn = { pragma: vi.fn<(statement: string) => void>() };
		const done = vi.fn();
		const afterCreate = sqlite.pool?.afterCreate as
			((connection: typeof conn, callback: typeof done) => void) | undefined;
		if (afterCreate === undefined) {
			throw new Error('Missing SQLite afterCreate hook');
		}
		afterCreate(conn, done);
		expect(conn.pragma).toHaveBeenCalledWith('foreign_keys = ON');
		expect(done).toHaveBeenCalledWith(null, conn);
		const failure = new Error('pragma failed');
		conn.pragma.mockImplementation((): never => {
			throw failure;
		});
		afterCreate(conn, done);
		expect(done).toHaveBeenLastCalledWith(failure, conn);

		vi.stubEnv('NODE_ENV', ' TEST ');
		expect
			.soft((await loadConfig()).default.connection)
			.toMatchObject({ filename: ':memory:' });

		vi.stubEnv('DB_CLIENT', 'mysql');
		const unknownClient = await loadConfig().catch(
			(error: unknown): unknown => error,
		);
		expect
			.soft(unknownClient)
			.toMatchObject({
				message: expect.stringContaining('DB_CLIENT') as unknown,
			});

		vi.stubEnv('DB_CLIENT', ' PG ');
		vi.stubEnv('PG_URL', ' postgres://u:p@h:5432/d ');
		vi.stubEnv('PGPORT', undefined);
		expect((await loadConfig()).default).toMatchObject({
			client: 'pg',
			connection: 'postgres://u:p@h:5432/d',
		});

		vi.stubEnv('DB_CLIENT', 'pg');
		vi.stubEnv('PG_URL', ' ');
		vi.stubEnv('PGHOST', ' pg.internal ');
		vi.stubEnv('PGPORT', '5433');
		vi.stubEnv('PGUSER', 'u');
		vi.stubEnv('PGPASSWORD', 'p');
		vi.stubEnv('PGDATABASE', 'w');
		expect((await loadConfig()).default.connection).toStrictEqual({
			host: 'pg.internal',
			port: 5433,
			user: 'u',
			password: 'p',
			database: 'w',
		});
		vi.stubEnv('PGHOST', '');
		vi.stubEnv('PGPORT', '');
		expect((await loadConfig()).default.connection).toMatchObject({
			host: 'localhost',
			port: 5432,
		});

		vi.stubEnv('PGPORT', 'not-a-port');
		const invalidPort = await loadConfig().catch(
			(error: unknown): unknown => error,
		);
		expect
			.soft(invalidPort)
			.toMatchObject({ message: expect.stringContaining('PGPORT') as unknown });
	} finally {
		parser.mockRestore();
		vi.unstubAllEnvs();
		vi.resetModules();
	}
}, 30_000);
