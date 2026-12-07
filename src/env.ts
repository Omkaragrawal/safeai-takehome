import { z } from 'zod';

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
}

const defaultedKeys = [
	EnvKey.NODE_ENV,
	EnvKey.PORT,
	EnvKey.DB_CLIENT,
	EnvKey.PGHOST,
	EnvKey.PGPORT,
	EnvKey.SQLITE_FILE,
] as const;

const EnvSchema = z
	.object({
		[EnvKey.NODE_ENV]: z.string().trim().toLowerCase().default('development'),
		[EnvKey.PORT]: z.coerce.number().int().min(1).max(65535).default(3000),
		[EnvKey.DB_CLIENT]: z.string().trim().toLowerCase().default('sqlite'),
		[EnvKey.PG_URL]: z.string().trim().min(1).optional(),
		[EnvKey.PGHOST]: z.string().trim().default('localhost'),
		[EnvKey.PGPORT]: z.coerce.number().int().min(1).max(65535).default(5432),
		[EnvKey.PGUSER]: z.string().trim().min(1).optional(),
		[EnvKey.PGPASSWORD]: z.string().trim().min(1).optional(),
		[EnvKey.PGDATABASE]: z.string().trim().min(1).optional(),
		[EnvKey.SQLITE_FILE]: z.string().trim().default('./dev.sqlite3'),
	})
	.superRefine((value, ctx) => {
		if (value[EnvKey.DB_CLIENT] === 'sqlite' || value[EnvKey.PG_URL]) {
			return;
		}
		for (const key of [EnvKey.PGUSER, EnvKey.PGPASSWORD, EnvKey.PGDATABASE]) {
			if (!value[key]) {
				ctx.addIssue({
					code: 'custom',
					path: [key],
					message: 'required when DB_CLIENT=pg and PG_URL is not set',
				});
			}
		}
	});

export type Env = z.infer<typeof EnvSchema>;

const loadEnv = (): Env => {
	const result = EnvSchema.safeParse(process.env);
	if (!result.success) {
		const { formErrors, fieldErrors } = z.flattenError(result.error);
		const details = [
			...formErrors,
			...Object.entries(fieldErrors).map(
				([key, errs]) => `${key}: ${errs.join('; ')}`,
			),
		].join('\n  ');
		throw new Error(`Invalid environment configuration:\n  ${details}`);
	}

	const parsed = result.data;
	const defaulted = defaultedKeys
		.filter((key) => process.env[key] === undefined)
		.map((key) => `${key}=${String(parsed[key])}`);
	if (defaulted.length > 0) {
		console.warn(
			`[env] Using defaults for unset variables: ${defaulted.join(', ')}`,
		);
	}

	return parsed;
};

// Runs on import — validation happens before any importer's code executes.
export const env: Env = loadEnv();
export default env;
