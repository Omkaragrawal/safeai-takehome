import { Buffer } from 'node:buffer';
import { request, type IncomingHttpHeaders, type Server } from 'node:http';

import type { Knex } from 'knex';
import type { Response } from 'supertest';
import { expect } from 'vitest';

import { expectProblem } from './http';

export const walletTables = [
	'accounts',
	'ledger_entries',
	'deposits',
	'transfers',
	'idempotency_keys',
] as const;

export async function failOn(
	db: Knex,
	table: (typeof walletTables)[number],
): Promise<() => Promise<void>> {
	const trigger = `q_fail_${table}`;
	await db.raw(
		`CREATE TRIGGER ?? BEFORE INSERT ON ?? BEGIN
			SELECT RAISE(ABORT, 'injected: SELECT * FROM accounts at /srv/app/src/x.ts');
		END;`,
		[trigger, table],
	);
	return async (): Promise<void> => {
		await db.raw('DROP TRIGGER IF EXISTS ??', [trigger]);
	};
}

export function isDataStatement(sql: string): boolean {
	return !/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(sql);
}

export async function recordQueries<T>(
	db: Knex,
	execute: () => PromiseLike<T>,
): Promise<{ result: T; queries: string[]; dataStatements: string[] }> {
	const queries: string[] = [];
	const record = ({ sql }: { sql: string }): void => {
		queries.push(sql);
	};
	db.on('query', record);
	try {
		const result = await execute();
		return { result, queries, dataStatements: queries.filter(isDataStatement) };
	} finally {
		db.removeListener('query', record);
	}
}

export async function recordQueriesWithBindings<T>(
	db: Knex,
	execute: () => PromiseLike<T>,
): Promise<
	Awaited<ReturnType<typeof recordQueries<T>>> & {
		statements: { sql: string; bindings: Knex.RawBinding[] }[];
	}
> {
	const statements: { sql: string; bindings: Knex.RawBinding[] }[] = [];
	const record = ({
		sql,
		bindings = [],
	}: {
		sql: string;
		bindings?: Knex.RawBinding[];
	}): void => {
		statements.push({ sql, bindings: [...bindings] });
	};
	db.on('query', record);
	try {
		return { ...(await recordQueries(db, execute)), statements };
	} finally {
		db.removeListener('query', record);
	}
}

export function expectQualityProblem(
	response: Response,
	suffix: Parameters<typeof expectProblem>[1] | '000' | '003' | '006',
	path: string,
): void {
	if (suffix !== '000' && suffix !== '003' && suffix !== '006') {
		expectProblem(response, suffix, path);
		return;
	}

	const status = suffix === '000' ? 500 : 400;
	expect(response.status).toBe(status);
	expect(response.headers['content-type']).toMatch(
		/^application\/problem\+json(?:\s*;|$)/i,
	);
	expect(response.body).toMatchObject({
		type: 'about:blank',
		title: suffix === '000' ? 'Internal Server Error' : 'Bad Request',
		status,
		instance: path,
	});
	expect((response.body as { code: string }).code).toMatch(
		new RegExp(`^WL-\\d{4}-\\d{4}-\\d{4}-${suffix}$`),
	);
}

export function expectReplay(replay: Response, original: Response): void {
	expect(replay.status).toBe(original.status);
	expect(replay.headers['content-type']).toBe(original.headers['content-type']);
	expect(replay.text).toBe(original.text);
}

export async function walletSnapshot(db: Knex): Promise<unknown[]> {
	return Promise.all(
		walletTables.map(async (table): Promise<unknown> => {
			const columns = await db(table).columnInfo();
			return db(table)
				.select(
					Object.keys(columns).map((column): Knex.Raw =>
						db.raw('CAST(?? AS TEXT) AS ??', [column, column]),
					),
				)
				.orderBy(table === 'idempotency_keys' ? 'key' : 'id');
		}),
	);
}

export async function rawRequest(
	server: Server,
	path: string,
	options?: {
		json?: string;
		headers?: Record<string, string>;
		method?: string;
		body?: Buffer;
		chunked?: boolean;
		omitContentType?: boolean;
		headerLines?: string[];
	},
): Promise<{
	status: number | undefined;
	headers: IncomingHttpHeaders;
	body: unknown;
	text: string;
}> {
	const address = server.address();
	if (address === null || typeof address === 'string') {
		throw new Error('Expected a listening HTTP server on a TCP port');
	}
	const body = options?.body ?? options?.json;
	const headers = {
		...(body === undefined || options?.omitContentType ?
			{}
		:	{ 'Content-Type': 'application/json' }),
		...(options?.chunked ? { 'Transfer-Encoding': 'chunked' } : {}),
		...(body === undefined || options?.chunked ?
			{}
		:	{ 'Content-Length': Buffer.byteLength(body) }),
		...options?.headers,
	};
	return new Promise((resolve, reject): void => {
		const req = request(
			{
				hostname: '127.0.0.1',
				port: address.port,
				path,
				method: options?.method ?? (options === undefined ? 'GET' : 'POST'),
				headers:
					options?.headerLines === undefined ?
						headers
					:	[
							'Host',
							`127.0.0.1:${address.port}`,
							...Object.entries(headers).flatMap(([name, value]): string[] => [
								name,
								String(value),
							]),
							...options.headerLines,
						],
			},
			(res): void => {
				let text = '';
				res.setEncoding('utf8');
				res.on('data', (chunk: string): void => {
					text += chunk;
				});
				res.on('error', reject);
				res.on('end', (): void => {
					try {
						const body: unknown = JSON.parse(text);
						resolve({
							status: res.statusCode,
							headers: res.headers,
							body,
							text,
						});
					} catch (error) {
						reject(error);
					}
				});
			},
		);
		req.on('error', reject);
		req.end(body);
	});
}
