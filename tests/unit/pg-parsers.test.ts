import pg from 'pg';
import { expect, it, vi } from 'vitest';

it('Q1-13 preserves exact INT8 bigints and NUMERIC text', async (): Promise<void> => {
	const { INT8, NUMERIC } = pg.types.builtins;
	const originalInt8 = pg.types.getTypeParser(INT8) as (
		value: string,
	) => unknown;
	const originalNumeric = pg.types.getTypeParser(NUMERIC) as (
		value: string,
	) => unknown;
	try {
		vi.stubEnv('DB_CLIENT', 'pg');
		vi.stubEnv('PG_URL', 'postgres://h/d');
		vi.stubEnv('PGPORT', undefined);
		vi.resetModules();
		const { parseInt8 } = await import('database/config');
		const registeredInt8 = pg.types.getTypeParser(INT8) as (
			value: string,
		) => unknown;
		for (const value of ['9223372036854775807', '-9223372036854775808']) {
			expect(registeredInt8(value)).toBe(BigInt(value));
			expect(parseInt8(value)).toBe(BigInt(value));
		}
		const registeredNumeric = pg.types.getTypeParser(NUMERIC) as (
			value: string,
		) => unknown;
		expect(registeredNumeric('9007199254740993')).toBe('9007199254740993');
	} finally {
		pg.types.setTypeParser(INT8, originalInt8);
		pg.types.setTypeParser(NUMERIC, originalNumeric);
		vi.unstubAllEnvs();
		vi.resetModules();
	}
}, 30_000);
