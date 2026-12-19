import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach((): void => {
	vi.stubEnv('NODE_ENV', 'test');
	vi.stubEnv('PORT', '3000');
	vi.stubEnv('DB_CLIENT', 'sqlite');
	vi.stubEnv('PGHOST', 'localhost');
	vi.stubEnv('PGPORT', '5432');
	vi.stubEnv('PG_URL', undefined);
	vi.resetModules();
});

afterEach((): void => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.resetModules();
});

it('Q1-14 validates PORT and Postgres env options at their boundaries', async (): Promise<void> => {
	const { EnvSchema } = await import('env');
	expect
		.soft(EnvSchema.safeParse({ PORT: '0' }))
		.toMatchObject({ success: true, data: { PORT: 0 } });
	expect(EnvSchema.parse({ PORT: '65535' }).PORT).toBe(65535);
	expect(EnvSchema.safeParse({ PORT: '-1' }).success).toBe(false);
	expect(EnvSchema.safeParse({ PORT: '65536' }).success).toBe(false);
	expect(EnvSchema.parse({ NODE_ENV: ' Production ' }).NODE_ENV).toBe(
		'production',
	);

	const url = { DB_CLIENT: 'PG', PG_URL: 'postgres://h/d' };
	expect(EnvSchema.safeParse(url).success).toBe(true);
	const credentials = { DB_CLIENT: 'pg', PGUSER: 'u', PGPASSWORD: 'p' };
	expect(EnvSchema.parse({ ...credentials, PGDATABASE: 'd' })).toMatchObject({
		PGHOST: 'localhost',
		PGPORT: 5432,
	});
	expect(EnvSchema.safeParse(credentials).error?.issues[0]?.path).toEqual([
		'PGDATABASE',
	]);
	expect(
		EnvSchema.safeParse({ ...url, DB_CLIENT: 'pg', PGPORT: '1' }).success,
	).toBe(true);
	expect(
		EnvSchema.safeParse({ ...url, DB_CLIENT: 'pg', PGPORT: '65536' }).success,
	).toBe(false);
});

it('Q1-15 keeps secrets out of env diagnostics', async (): Promise<void> => {
	const { EnvSchema } = await import('env');
	const invalid = {
		DB_CLIENT: 'pg',
		PG_URL: 'postgres://u:supersecret@h/d',
		PGPASSWORD: 'top-secret-42',
		PORT: 'x',
	};
	const secrets = /supersecret|top-secret-42/;
	const result = EnvSchema.safeParse(invalid);
	if (result.success) {
		throw new Error('Expected the invalid port to produce issues');
	}
	expect(JSON.stringify(result.error.issues)).not.toMatch(secrets);

	for (const [key, value] of Object.entries(invalid)) {
		vi.stubEnv(key, value);
	}
	vi.resetModules();
	const invalidImport = import('env');
	await expect(invalidImport).rejects.toThrow('PORT');
	await expect(invalidImport).rejects.not.toThrow(secrets);

	vi.stubEnv('DB_CLIENT', 'sqlite');
	vi.stubEnv('PG_URL', undefined);
	vi.stubEnv('PORT', '');
	const warn = vi.spyOn(console, 'warn').mockImplementation((): void => {});
	vi.resetModules();
	await import('env');
	const warning = warn.mock.calls.flat().join(' ');
	expect(warning.match(/\b[A-Z][A-Z_]+\b/g)).toEqual(['PORT']);
	expect(warning).not.toMatch(secrets);
});
