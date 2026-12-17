import { z } from 'zod';

import { EnvKey } from 'types/enums/env';

const defaultedKeys = [
	EnvKey.NODE_ENV,
	EnvKey.PORT,
	EnvKey.DB_CLIENT,
	EnvKey.PGHOST,
	EnvKey.PGPORT,
] as const;

// A blank/whitespace env var counts as unset: drop those entries (plain objects
// only; arrays and non-objects pass through so z.object still rejects them, e.g.
// []) so each key's default or `.optional()` applies instead of an empty string.
export const EnvSchema = z.preprocess(
	(input) => {
		if (typeof input !== 'object' || input === null || Array.isArray(input)) {
			return input;
		}
		return Object.fromEntries(
			Object.entries(input as Record<string, unknown>).filter(
				([, value]) => typeof value !== 'string' || value.trim() !== '',
			),
		);
	},
	z
		.object({
			[EnvKey.NODE_ENV]: z.string().trim().toLowerCase().default('development'),
			[EnvKey.PORT]: z.coerce.number().int().min(0).max(65535).default(3000),
			[EnvKey.DB_CLIENT]: z
				.string()
				.trim()
				.toLowerCase()
				.pipe(z.enum(['sqlite', 'pg']))
				.default('sqlite'),
			[EnvKey.PG_URL]: z.string().trim().min(1).optional(),
			[EnvKey.PGHOST]: z.string().trim().default('localhost'),
			[EnvKey.PGPORT]: z.coerce.number().int().min(1).max(65535).default(5432),
			[EnvKey.PGUSER]: z.string().trim().min(1).optional(),
			[EnvKey.PGPASSWORD]: z.string().trim().min(1).optional(),
			[EnvKey.PGDATABASE]: z.string().trim().min(1).optional(),
			[EnvKey.SQLITE_FILE]: z.string().trim().optional(),
			[EnvKey.CORS_ORIGINS]: z
				.string()
				.transform((value) =>
					value
						.split(',')
						.map((origin) => origin.trim())
						.filter(Boolean),
				)
				.optional(),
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
		}),
);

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
	// A default was applied where the raw var was unset: undefined or blank.
	const defaulted = defaultedKeys
		.filter((key) => !process.env[key]?.trim())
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
