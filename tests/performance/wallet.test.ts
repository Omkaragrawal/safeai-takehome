import { performance } from 'node:perf_hooks';

import request, { type Test } from 'supertest';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { createAccount, expectProblem } from '../helpers/http';
import { assertInvariant, MAX } from '../helpers/invariant';
import { isDataStatement, recordQueriesWithBindings } from '../helpers/quality';

const unknownId = '999999999999999999';
const keyHeader = 'Idempotency-Key';
const deposits = (id: string): string => `/accounts/${id}/deposits`;

async function seedKeys(count: number): Promise<void> {
	const rows = Array.from({ length: count }, (_, index): object => ({
		key: `seed-${index}`,
		request_fingerprint: `seed-${index}`,
		response_status: 201,
		response_content_type: 'application/json',
		response_body: '{}',
	}));
	await db.batchInsert('idempotency_keys', rows, 500);
}

describe('Wallet performance', (): void => {
	let api: ReturnType<typeof request>;
	beforeAll(async (): Promise<void> => {
		vi.stubEnv('CORS_ORIGINS', undefined);
		try {
			const { createApp } = await import('app');
			api = request(createApp());
		} finally {
			vi.unstubAllEnvs();
		}
		await migrateOnce();
	});
	beforeEach(resetDatabase);
	afterEach(assertInvariant);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	function post(path: string, body: object, key?: string): Test {
		const req = api.post(path).send(body);
		if (key !== undefined) {
			req.set(keyHeader, key);
		}
		return req;
	}

	async function check(
		req: Test,
		budget: number,
		{
			expected,
			noTransactions = false,
		}: {
			expected?: number | Parameters<typeof expectProblem>[1];
			noTransactions?: boolean;
		},
	): ReturnType<typeof recordQueriesWithBindings<Awaited<Test>>> {
		const recorded = await recordQueriesWithBindings(db, (): Test => req);
		const { result, queries, dataStatements } = recorded;
		const path = req.url.replace(/^https?:\/\/[^/]+/, '');
		const trace = `${req.method} ${path}\n${queries.join('\n')}`;
		expect.soft(dataStatements, trace).toHaveLength(budget);
		if (noTransactions) {
			const transactions = queries.filter(
				(sql): boolean => !isDataStatement(sql),
			);
			expect.soft(transactions, trace).toHaveLength(0);
		}
		if (typeof expected === 'number') {
			expect(result.status, trace).toBe(expected);
		} else if (typeof expected === 'string') {
			expectProblem(result, expected, path);
		}
		return recorded;
	}

	async function reads(measure = check): Promise<void> {
		const id = await createAccount(api, 'A', '0');
		await measure(api.get(`/accounts/${id}`), 1, {
			expected: 200,
			noTransactions: true,
		});
		await measure(api.get(`/accounts/${unknownId}`), 1, {
			expected: '005',
			noTransactions: true,
		});
		await measure(api.get('/accounts/abc'), 0, {
			expected: '002',
			noTransactions: true,
		});
	}

	async function creates(measure = check): Promise<void> {
		const empty = { name: 'A' };
		const funded = { name: 'A', startingBalance: '5' };
		await measure(post('/accounts', empty), 1, { expected: 201 });
		await measure(post('/accounts', funded), 3, { expected: 201 });
		await measure(post('/accounts', empty, 'create-empty'), 3, {
			expected: 201,
		});
		await measure(post('/accounts', funded, 'create-funded'), 5, {
			expected: 201,
		});
	}

	async function depositCases(measure = check): Promise<void> {
		const a = await createAccount(api, 'A', '0');
		const full = await createAccount(api, 'A', MAX);
		const body = { amount: '1' };
		await measure(post(deposits(a), body), 4, { expected: 201 });
		await measure(post(deposits(a), body, 'deposit'), 6, { expected: 201 });
		await measure(post(deposits(unknownId), body), 1, { expected: '005' });
		await measure(post(deposits(full), body), 2, { expected: '008' });
	}

	async function transfers(measure = check): Promise<void> {
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', '0');
		const empty = await createAccount(api, 'A', '0');
		const full = await createAccount(api, 'B', MAX);
		const body = { fromAccountId: a, toAccountId: b, amount: '1' };
		for (const [key, budget] of [
			[undefined, 5],
			['transfer', 7],
		] as const) {
			const { dataStatements } = await measure(
				post('/transfers', body, key),
				budget,
				{ expected: 201 },
			);
			const accountReads = dataStatements.filter((sql): boolean =>
				/^select\b.*\bfrom [`"]?accounts\b/i.test(sql),
			);
			const ledgerInserts = dataStatements.filter((sql): boolean =>
				/^insert into [`"]?ledger_entries\b/i.test(sql),
			);
			expect
				.soft(accountReads)
				.toEqual([
					expect.stringMatching(
						/\bwhere\s+[`"]?id[`"]?\s+in\s*\(\?\s*,\s*\?\)/i,
					),
				]);
			expect.soft(ledgerInserts).toHaveLength(1);
		}
		await measure(post('/transfers', { ...body, fromAccountId: empty }), 2, {
			expected: '007',
		});
		await measure(
			post('/transfers', { ...body, fromAccountId: unknownId }),
			1,
			{ expected: '005' },
		);
		await measure(post('/transfers', { ...body, toAccountId: unknownId }), 1, {
			expected: '005',
		});
		const source = await createAccount(api, 'A', '100');
		await measure(
			post('/transfers', { ...body, fromAccountId: source, toAccountId: full }),
			3,
			{ expected: '008' },
		);
	}

	async function replays(measure = check): Promise<void> {
		const a = await createAccount(api, 'A', '10');
		const b = await createAccount(api, 'B', '0');
		const transfer = { fromAccountId: a, toAccountId: b, amount: '1' };
		const cases = [
			['/accounts', { name: 'A' }, 'replay-create', 201],
			[deposits(a), { amount: '1' }, 'replay-deposit', 201],
			['/transfers', transfer, 'replay-transfer', 201],
			[deposits(unknownId), { amount: '1' }, 'replay-missing', 404],
			[
				'/transfers',
				{ ...transfer, amount: '100' },
				'replay-insufficient',
				422,
			],
		] as const;
		for (const [path, body, key, status] of cases) {
			await post(path, body, key).expect(status);
		}
		const mismatch = [
			'/accounts',
			{ name: 'B' },
			'replay-create',
			'009',
		] as const;
		for (const [path, body, key, status] of [...cases, mismatch]) {
			const { dataStatements, queries } = await measure(
				post(path, body, key),
				1,
				{ expected: status },
			);
			expect
				.soft(dataStatements)
				.toEqual([
					expect.stringMatching(/^select\b.*\bfrom [`"]?idempotency_keys\b/i),
				]);
			expect
				.soft(queries.join('\n'))
				.not.toMatch(/\b(accounts|ledger_entries|deposits|transfers)\b/i);
		}
	}

	it('Q7-01 reads meet each statement budget without a transaction', (): Promise<void> =>
		reads());
	it('Q7-02 account creation meets each statement budget', (): Promise<void> =>
		creates());
	it('Q7-03 deposits meet each statement budget', (): Promise<void> =>
		depositCases());
	it('Q7-04 transfers meet each statement budget', (): Promise<void> =>
		transfers());
	it('Q7-05 replays and a mismatch only read the key table', (): Promise<void> =>
		replays());

	it('Q7-06 rejected requests never reach the database', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '0');
		await check(post('/accounts', {}), 0, { noTransactions: true });
		await check(post(deposits('abc'), { amount: '1' }), 0, {
			noTransactions: true,
		});
		await check(
			post('/transfers', { fromAccountId: a, toAccountId: a, amount: '1' }),
			0,
			{ noTransactions: true },
		);
		await check(api.get('/nope'), 0, { noTransactions: true });
		await check(
			post('/accounts', { name: 'A'.repeat(103_000) }, 'oversized'),
			0,
			{ expected: 413, noTransactions: true },
		);
		await check(
			api.post('/accounts').type('text/plain').send('{"name":"A"}'),
			0,
			{ expected: 415, noTransactions: true },
		);
		const preflight = api
			.options('/transfers')
			.set('Origin', 'https://example.test')
			.set('Access-Control-Request-Method', 'POST')
			.set('Access-Control-Request-Headers', 'content-type,idempotency-key');
		await check(preflight, 0, { noTransactions: true });
	});

	it('Q7-07 statement counts and indexed plans hold with populated tables', async (): Promise<void> => {
		const ids = Array.from({ length: 5_000 }, (_, index): bigint =>
			BigInt(index + 1),
		);
		const one = BigInt(1);
		const accounts = ids.map((id): object => ({
			id,
			name: 'Seed',
			balance: one,
		}));
		const entries = ids.map((id): object => ({
			id,
			account_id: id,
			amount: one,
		}));
		const deposits = ids.map((id): object => ({
			id,
			account_id: id,
			ledger_entry_id: id,
			amount: one,
		}));
		await db.batchInsert('accounts', accounts, 500);
		await db.batchInsert('ledger_entries', entries, 500);
		await db.batchInsert('deposits', deposits, 500);
		await seedKeys(1_000);

		const statements: Awaited<ReturnType<typeof check>>['statements'] = [];
		const measure: typeof check = async (...args): ReturnType<typeof check> => {
			const recorded = await check(...args);
			statements.push(...recorded.statements);
			return recorded;
		};
		for (const run of [reads, creates, depositCases, transfers, replays]) {
			await run(measure);
		}
		for (const { sql, bindings } of statements) {
			if (!/^(SELECT|UPDATE)\b/i.test(sql)) {
				continue;
			}
			const plan = await db.raw<{ detail: string }[]>(
				`EXPLAIN QUERY PLAN ${sql}`,
				bindings,
			);
			for (const { detail } of plan) {
				expect.soft(detail, sql).toMatch(/^SEARCH\b/i);
			}
		}
	}, 120_000);

	it('Q7-08 each endpoint has a median latency of at most 20 ms', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '1');
		const b = await createAccount(api, 'B', '1');
		const replay = (): Test =>
			post('/accounts', { name: 'Replay' }, 'latency-replay');
		await replay().expect(201);
		await seedKeys(999);
		const endpoints = [
			{
				name: 'GET account',
				status: 200,
				send: (): Test => api.get(`/accounts/${a}`),
			},
			{
				name: 'Create',
				status: 201,
				send: (): Test => post('/accounts', { name: 'Latency' }),
			},
			{
				name: 'Deposit',
				status: 201,
				send: (): Test => post(deposits(a), { amount: '1' }),
			},
			{
				name: 'Transfer',
				status: 201,
				send: (index: number): Test => {
					const [fromAccountId, toAccountId] =
						index % 2 === 0 ? [a, b] : [b, a];
					return post('/transfers', {
						fromAccountId,
						toAccountId,
						amount: '1',
					});
				},
			},
			{ name: 'Keyed replay', status: 201, send: replay },
		];
		for (let warmup = 0; warmup < 4; warmup += 1) {
			for (const { send, status } of endpoints) {
				await send(warmup).expect(status);
			}
		}
		for (const { name, send, status } of endpoints) {
			const samples: number[] = [];
			for (let index = 0; index < 200; index += 1) {
				const req = send(index);
				const start = performance.now();
				const response = await req;
				samples.push(performance.now() - start);
				expect(response.status, name).toBe(status);
			}
			samples.sort((left, right): number => left - right);
			expect
				.soft((samples[99] + samples[100]) / 2, name)
				.toBeLessThanOrEqual(20);
		}
	}, 120_000);
});
