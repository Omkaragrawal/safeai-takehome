import { Buffer, isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';

import request, { type Response } from 'supertest';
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

import { createApp } from 'app';
import { db } from 'database/index';
import { accountSchemas, positiveAmountSchema } from 'schemas/accountSchemas';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { balanceOf, createAccount } from '../helpers/http';
import { assertInvariant, countRows, MAX } from '../helpers/invariant';
import {
	expectReplay,
	failOn,
	rawRequest,
	recordQueries,
	walletSnapshot,
	walletTables,
} from '../helpers/quality';

const accounts = '/accounts';
const transfers = '/transfers';
const missing = '999999999999999999';
const json = '{"name":"A"}';
const statuses = {
	'000': [500, 'Internal Server Error'],
	'001': [404, 'Not Found'],
	'002': [400, 'Bad Request'],
	'003': [400, 'Bad Request'],
	'004': [413, 'Content Too Large'],
	'005': [404, 'Not Found'],
	'006': [400, 'Bad Request'],
	'007': [422, 'Unprocessable Content'],
	'008': [422, 'Unprocessable Content'],
	'009': [422, 'Unprocessable Content'],
	'010': [415, 'Unsupported Media Type'],
} as const;

function expectSecurityProblem(
	reply: Pick<
		Awaited<ReturnType<typeof rawRequest>>,
		'status' | 'headers' | 'body'
	>,
	suffix: keyof typeof statuses,
	path: string,
): void {
	const [status, title] = statuses[suffix];
	expect.soft(reply.status, path).toBe(status);
	expect
		.soft(reply.headers['content-type'], path)
		.toMatch(/^application\/problem\+json(?:\s*;|$)/i);
	expect
		.soft(reply.body, path)
		.toMatchObject({
			type: 'about:blank',
			title,
			status,
			instance: path,
			code: expect.stringMatching(
				new RegExp(`^WL-\\d{4}-\\d{4}-\\d{4}-${suffix}$`),
			) as unknown,
		});
}

const accountPath = (id: string): string => `/accounts/${id}`;
const deposits = (id: string): string => `${accountPath(id)}/deposits`;

describe('Wallet security', (): void => {
	const app = createApp();
	const api = request(app);
	const server = createServer(app);

	beforeAll(async (): Promise<void> => {
		await migrateOnce();
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
	});
	beforeEach(resetDatabase);
	afterEach((): void => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
	});
	afterAll(async (): Promise<void> => {
		try {
			if (server.listening) {
				await new Promise<void>((resolve, reject): void => {
					server.close((error): void => {
						if (error) {
							reject(error);
						} else {
							resolve();
						}
					});
				});
			}
		} finally {
			await db.destroy();
		}
	});

	async function forcedDeposit(id: string): Promise<Response> {
		const drop = await failOn(db, 'deposits');
		try {
			return await api.post(deposits(id)).send({ amount: '50' });
		} finally {
			await drop();
		}
	}

	it('Q5-01 sends Helmet headers on every kind of reply', async (): Promise<void> => {
		vi.spyOn(console, 'error').mockImplementation((): void => {});
		const create = (): PromiseLike<Response> =>
			api
				.post(accounts)
				.set('Idempotency-Key', 'helmet')
				.send({ name: 'A', startingBalance: '100' });
		const created = await create();
		const id = (created.body as { id: string }).id;
		const replies = [
			[201, created],
			[201, await create()],
			[200, await api.get(accountPath(id))],
			[400, await api.post(accounts).send({})],
			[404, await api.get('/missing')],
			[413, await api.post(accounts).send({ name: 'A'.repeat(102_401) })],
			[500, await forcedDeposit(id)],
		] as const;
		for (const [status, reply] of replies) {
			expect(reply.status).toBe(status);
			expect(reply.headers).toMatchObject({
				'content-security-policy': expect.stringContaining(
					"default-src 'self'",
				) as unknown,
				'cross-origin-opener-policy': 'same-origin',
				'cross-origin-resource-policy': 'same-origin',
				'referrer-policy': 'no-referrer',
				'strict-transport-security': expect.stringMatching(
					/(?:^|[;\s])max-age=31536000(?:;|$)/,
				) as unknown,
				'x-content-type-options': 'nosniff',
				'x-frame-options': 'SAMEORIGIN',
			});
			expect(reply.headers).not.toHaveProperty('x-powered-by');
		}
		await assertInvariant();
	});

	it('Q5-02 disables caching for wallet replies', async (): Promise<void> => {
		const id = await createAccount(api, 'A', '0');
		const path = accountPath(id);
		const deposit = (): PromiseLike<Response> =>
			api
				.post(deposits(id))
				.set('Idempotency-Key', 'cache')
				.send({ amount: '1' })
				.expect(201);
		const replies = [
			await api.get(path).expect(200),
			await deposit(),
			await deposit(),
			await api.get('/missing').expect(404),
		];
		const conditional = await api.get(path).set('If-None-Match', '*');
		for (const reply of [...replies, conditional]) {
			expect.soft(reply.headers['cache-control']).toBe('no-store');
			expect.soft(reply.headers).not.toHaveProperty('etag');
		}
		expect.soft(conditional.status).toBe(200);
		expect.soft(conditional.body).toEqual({ id, name: 'A', balance: '1' });
		await assertInvariant();
	});

	it('Q5-03 keeps internal errors out of response bodies', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', MAX);
		const transfer = (
			toAccountId: string,
			amount: string,
		): PromiseLike<Response> =>
			api.post(transfers).send({ fromAccountId: a, toAccountId, amount });
		await api
			.post(accounts)
			.set('Idempotency-Key', 'reuse')
			.send({ name: 'C' })
			.expect(201);
		const replies = [
			['002', await api.get('/accounts/bad')],
			['003', await api.post(accounts).type('json').send('{"name":')],
			['004', await api.post(accounts).send({ name: 'A'.repeat(102_401) })],
			['005', await api.get(accountPath(missing))],
			['006', await transfer(a, '1')],
			['007', await transfer(b, '101')],
			['008', await transfer(b, '1')],
			[
				'009',
				await api
					.post(accounts)
					.set('Idempotency-Key', 'reuse')
					.send({ name: 'D' }),
			],
			[
				'010',
				await api
					.post(accounts)
					.type('json')
					.set('Content-Encoding', 'compress')
					.send(json),
			],
			['001', await api.get('/missing')],
		] as const;
		const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
		const fault = await forcedDeposit(a);
		for (const [suffix, reply] of [...replies, ['000', fault] as const]) {
			expect(reply.status).toBe(statuses[suffix][0]);
			expect(reply.body).toHaveProperty(
				'code',
				expect.stringMatching(new RegExp(`-${suffix}$`)),
			);
			expect(reply.text).not.toMatch(
				/stack|cause|SELECT|INSERT|\/src\/|\/srv\/|\.ts:|SQLITE|injected/,
			);
		}
		const { code } = fault.body as { code: string };
		expect(fault.headers['content-type']).toMatch(
			/^application\/problem\+json(?:\s*;|$)/,
		);
		expect(code).toMatch(/^WL-\d{4}-\d{4}-\d{4}-000$/);
		expect(fault.body).toEqual({
			type: 'about:blank',
			title: 'Internal Server Error',
			status: 500,
			instance: deposits(a),
			code,
		});
		expect(log).toHaveBeenCalledExactlyOnceWith(
			code,
			expect.objectContaining({
				message: expect.stringContaining('injected: SELECT') as unknown,
			}),
		);
		await assertInvariant();
	});

	it('Q5-04 omits query strings from problems and their replays', async (): Promise<void> => {
		const query = '?qa=QA_QUERY';
		const invalid = await api.get('/accounts/bad' + query);
		const path = deposits(missing);
		const send = (): PromiseLike<Response> =>
			api
				.post(path + query)
				.set('Idempotency-Key', 'missing-query')
				.send({ amount: '1' });
		const original = await send();
		const replay = await send();
		expectSecurityProblem(invalid, '002', '/accounts/bad');
		expect
			.soft(JSON.stringify(invalid.headers) + invalid.text)
			.not.toContain('QA_QUERY');
		expectSecurityProblem(original, '005', path);
		expectSecurityProblem(replay, '005', path);
	});

	it('Q5-05 enforces the size limit for gzip, chunked and malformed bodies', async (): Promise<void> => {
		const oversized = '{"name":"' + 'A'.repeat(102_390) + '"}';
		const replies = [
			await rawRequest(server, accounts, {
				body: gzipSync(oversized),
				headers: { 'Content-Encoding': 'gzip' },
			}),
			await rawRequest(server, accounts, { json: oversized, chunked: true }),
			await rawRequest(server, accounts, {
				json: '{"name":"' + 'A'.repeat(200_000),
			}),
		];
		for (const reply of replies) {
			expectSecurityProblem(reply, '004', accounts);
		}
		expect(await countRows('accounts')).toBe(BigInt(0));
	});

	it('Q5-06 ignores prototype-pollution payloads', async (): Promise<void> => {
		const created = await rawRequest(server, accounts, {
			json: '{"name":"A","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted2":1}},"prototype":{"x":1}}',
		});
		expect(created.status).toBe(201);
		const { id } = created.body as { id: string };
		expect(Object.keys(created.body as object).sort()).toEqual([
			'balance',
			'id',
			'name',
		]);
		expect((await api.get(accountPath(id)).expect(200)).body).toEqual(
			created.body,
		);
		const b = await createAccount(api, 'B', '0');
		const before = await walletSnapshot(db);
		const attempts = [
			[accounts, '{"__proto__":{"name":"A"}}'],
			[deposits(id), '{"__proto__":{"amount":"100"}}'],
			[
				transfers,
				`{"fromAccountId":"${id}","toAccountId":"${b}","__proto__":{"amount":"1"}}`,
			],
		] as const;
		for (const [path, body] of attempts) {
			expectSecurityProblem(
				await rawRequest(server, path, { json: body }),
				'002',
				path,
			);
		}
		const plain = {} as {
			polluted?: unknown;
			polluted2?: unknown;
			x?: unknown;
		};
		expect(plain.polluted).toBeUndefined();
		expect(plain.polluted2).toBeUndefined();
		expect(plain.x).toBeUndefined();
		expect(await walletSnapshot(db)).toEqual(before);
		expect(await balanceOf(api, id)).toBe('0');
		expect(await balanceOf(api, b)).toBe('0');
	});

	it('Q5-07 treats SQL text as data', async (): Promise<void> => {
		const names = ["Robert'); DROP TABLE accounts;--", "' OR '1'='1"];
		const ids: string[] = [];
		for (const name of names) {
			const id = await createAccount(api, name, '0');
			ids.push(id);
			expect((await api.get(accountPath(id)).expect(200)).body).toMatchObject({
				name,
			});
		}
		const deposit = (): PromiseLike<Response> =>
			api
				.post(deposits(ids[0]))
				.set('Idempotency-Key', "';DROP/**/TABLE/**/idempotency_keys;--")
				.send({ amount: '1' })
				.expect(201);
		const original = await deposit();
		expectReplay(await deposit(), original);
		const badPath = '/accounts/1%20OR%201%3D1';
		expectSecurityProblem(await api.get(badPath), '002', badPath);
		expectSecurityProblem(
			await api
				.post(transfers)
				.send({ fromAccountId: '1 OR 1=1', toAccountId: ids[1], amount: '1' }),
			'002',
			transfers,
		);
		expect(await Promise.all(walletTables.map(countRows))).toEqual([
			BigInt(2),
			BigInt(1),
			BigInt(1),
			BigInt(0),
			BigInt(1),
		]);
		await assertInvariant();
	});

	it('Q5-08 rejects bodies with wrong or missing media types', async (): Promise<void> => {
		const replies = [
			await api.post(accounts).type('text/plain').send(json),
			await api.post(accounts).type('form').send('name=A'),
			await api.post(accounts).field('name', 'A'),
			await api.post(accounts).type('application/vnd.api+json').send(json),
			await rawRequest(server, accounts, { json, omitContentType: true }),
		];
		for (const reply of replies) {
			expectSecurityProblem(reply, '010', accounts);
		}
		expect(await countRows('accounts')).toBe(BigInt(0));
	});

	it('Q5-09 rejects unsupported charsets and encodings and malformed gzip quietly', async (): Promise<void> => {
		const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
		const probes = [
			['010', { 'Content-Type': 'application/json; charset=latin1' }],
			['010', { 'Content-Encoding': 'compress' }],
			['003', { 'Content-Encoding': 'gzip' }],
		] as const;
		for (const [suffix, headers] of probes) {
			expectSecurityProblem(
				await rawRequest(server, accounts, { json, headers }),
				suffix,
				accounts,
			);
		}
		expect(await countRows('accounts')).toBe(BigInt(0));
		expect(log).not.toHaveBeenCalled();
	});

	it('Q5-10 returns route problems for unknown routes and methods', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '5');
		const path = accountPath(a);
		const probes = [
			[accounts, await api.get(accounts)],
			[path, await api.delete(path)],
			[path, await api.put(path)],
			[path, await api.patch(path).send({ balance: '9' })],
			[path, await api.post(path)],
			[transfers, await api.get(transfers)],
			['/transfers/1', await api.get('/transfers/1')],
			[deposits(a), await api.get(deposits(a))],
			[path + '/ledger', await api.get(path + '/ledger')],
			[accounts, await rawRequest(server, accounts, { method: 'TRACE' })],
		] as const;
		for (const [instance, reply] of probes) {
			expectSecurityProblem(reply, '001', instance);
		}
		expect((await api.get(path).expect(200)).body).toEqual({
			id: a,
			name: 'A',
			balance: '5',
		});
		await assertInvariant();
	});

	it('Q5-11 handles raw path tricks and rejects non-ASCII ids', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '0');
		expectSecurityProblem(
			await rawRequest(server, '/accounts/%31'),
			'005',
			'/accounts/%31',
		);
		for (const segment of [
			'%2531',
			'1%2F2',
			'..%2F..%2Fpackage.json',
			'..',
			'%00',
			'%EF%BC%91',
			'%D9%A3',
			'1;drop',
			'%3Cscript%3E',
		]) {
			const path = accountPath(segment);
			expectSecurityProblem(await rawRequest(server, path), '002', path);
		}
		const upper = await rawRequest(server, `/ACCOUNTS/${a}`);
		expect(upper.status).toBe(200);
		const polluted = await rawRequest(
			server,
			`${accountPath(a)}?id=${missing}`,
		);
		expect(polluted.status).toBe(200);
		expect(polluted.body).toMatchObject({ id: a });
		expectSecurityProblem(
			await api
				.post(transfers)
				.send({ fromAccountId: '\uff11', toAccountId: a, amount: '1' }),
			'002',
			transfers,
		);
	});

	it('Q5-12 maps malformed percent escapes to quiet validation problems', async (): Promise<void> => {
		const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
		const before = await walletSnapshot(db);
		const probes = [
			['/accounts/%ZZ', await rawRequest(server, '/accounts/%ZZ')],
			['/accounts/%', await rawRequest(server, '/accounts/%')],
			[
				'/accounts/%E0%A4%A/deposits',
				await rawRequest(server, '/accounts/%E0%A4%A/deposits', {
					json: '{"amount":"1"}',
				}),
			],
		] as const;
		for (const [path, reply] of probes) {
			expectSecurityProblem(reply, '002', path);
			expect(reply.body).not.toHaveProperty('detail');
			expect(reply.body).not.toHaveProperty('errors');
		}
		expect(await walletSnapshot(db)).toEqual(before);
		expect(log).not.toHaveBeenCalled();
	});

	it('Q5-13 rejects or safely handles header tricks', async (): Promise<void> => {
		const before = await walletSnapshot(db);
		const repeated = await rawRequest(server, accounts, {
			json,
			headerLines: ['Idempotency-Key', 'k', 'Idempotency-Key', 'k'],
		});
		expectSecurityProblem(repeated, '002', accounts);
		expect(await walletSnapshot(db)).toEqual(before);

		const a = await createAccount(api, 'A', '0');
		const b = await createAccount(api, 'B', '0');
		const probe = 'hdr-probe-123';
		const attempts = [
			[201, api.post(accounts).send({ name: 'C' })],
			[404, api.post(deposits(missing)).send({ amount: '1' })],
			[
				422,
				api
					.post(transfers)
					.send({ fromAccountId: a, toAccountId: b, amount: '1' }),
			],
		] as const;
		for (const [status, attempt] of attempts) {
			const reply = await attempt.set('Idempotency-Key', probe).expect(status);
			expect(JSON.stringify(reply.headers) + reply.text).not.toContain(probe);
			// Give the next request a fresh key so it reaches the intended outcome.
			await db('idempotency_keys').where({ key: probe }).del();
		}
		const key = 'qa%0D%0AX-QA:yes';
		const encoded = await api
			.post(accounts)
			.set('Idempotency-Key', key)
			.send({ name: 'A' })
			.expect(201);
		expect(encoded.headers).not.toHaveProperty('x-qa');
		expect(await db('idempotency_keys').where({ key }).first('key')).toEqual({
			key,
		});

		await expect(
			rawRequest(server, accounts, {
				json,
				headers: { 'Idempotency-Key': 'k\r\nX-QA: yes' },
			}),
		).rejects.toMatchObject({ code: 'ERR_INVALID_CHAR' });
		const control = await api
			.post(accounts)
			.send({ name: 'Alice\r\nSet-Cookie: evil=1' });
		expectSecurityProblem(control, '002', accounts);
		expect(control.headers).not.toHaveProperty('set-cookie');
		const read = await api
			.get(accountPath(a))
			.set('X-HTTP-Method-Override', 'DELETE')
			.expect(200);
		expect(read.body).toEqual({ id: a, name: 'A', balance: '0' });
		await api
			.post(accounts)
			.set('X-HTTP-Method-Override', 'DELETE')
			.send({ name: 'A' })
			.expect(201);
	});

	it('Q5-14 strips client-assigned fields from wallet writes', async (): Promise<void> => {
		const created = await api
			.post(accounts)
			.send({
				name: 'A',
				id: '1',
				balance: '999',
				startingBalance: '5',
				created_at: '2000-01-01',
			})
			.expect(201);
		const { id: a, balance } = created.body as { id: string; balance: string };
		expect(a).toMatch(/^[0-9]{18}$/);
		expect(a).not.toBe('1');
		expect(balance).toBe('5');
		const b = await createAccount(api, 'B', '1');
		const deposited = await api
			.post(deposits(a))
			.send({ amount: '10', id: '42', accountId: b, balance: '9999999' })
			.expect(201);
		expect(deposited.body).toMatchObject({ accountId: a, balance: '15' });
		expect(await balanceOf(api, b)).toBe('1');
		const transferred = await api
			.post(transfers)
			.send({
				fromAccountId: b,
				toAccountId: a,
				amount: '1',
				id: '42',
				debitLedgerEntryId: '1',
			})
			.expect(201);
		const { id: transferId } = transferred.body as { id: string };
		expect(transferId).toMatch(/^[1-9][0-9]*$/);
		expect(transferId).not.toBe('42');
		await assertInvariant();
	});

	it('Q5-15 finishes oversized adversarial inputs within budget', async (): Promise<void> => {
		const a = await createAccount(api, 'A', '0');
		const digits = '9'.repeat(99_000);
		const invalid = '1' + '0'.repeat(50_000) + 'a';
		const nested =
			'{"name":"A","x":' + '['.repeat(50_000) + ']'.repeat(50_000) + '}';
		const start = performance.now();
		const { result: refused, dataStatements } = await recordQueries(
			db,
			async (): Promise<
				{ path: string; reply: Awaited<ReturnType<typeof rawRequest>> }[]
			> => [
				{
					path: deposits(a),
					reply: await rawRequest(server, deposits(a), {
						json: JSON.stringify({ amount: digits + 'x' }),
					}),
				},
				{
					path: accounts,
					reply: await rawRequest(server, accounts, {
						json: JSON.stringify({ name: 'A'.repeat(99_000) }),
					}),
				},
				{
					path: transfers,
					reply: await rawRequest(server, transfers, {
						json: JSON.stringify({
							fromAccountId: digits,
							toAccountId: a,
							amount: '1',
						}),
					}),
				},
				{
					path: accounts,
					reply: await rawRequest(server, accounts, {
						json,
						headers: { 'Idempotency-Key': '!'.repeat(8_000) + ' ' },
					}),
				},
			],
		);
		const deep = await rawRequest(server, accounts, { json: nested });
		const unitStart = performance.now();
		const id = accountSchemas.id.safeParse(invalid);
		const amount = positiveAmountSchema.safeParse(invalid);
		const end = performance.now();
		expect.soft(end - start).toBeLessThan(1_000);
		expect.soft(end - unitStart).toBeLessThan(1_000);
		for (const { path, reply } of refused) {
			expectSecurityProblem(reply, '002', path);
			expect(Buffer.byteLength(reply.text)).toBeLessThan(2_048);
		}
		expect(dataStatements).toEqual([]);
		expect(deep.status).toBe(201);
		expect(deep.body).toMatchObject({ name: 'A' });
		expect(Buffer.byteLength(deep.text)).toBeLessThan(2_048);
		expect(id.success).toBe(false);
		expect(amount.success).toBe(false);
		await api.get(accountPath(a)).expect(200);
	});

	it('Q5-16 enables CORS only for listed origins', async (): Promise<void> => {
		const allowed = 'https://app.example.test';
		const evil = 'https://evil.example';
		for (const originList of [undefined, allowed]) {
			vi.stubEnv('CORS_ORIGINS', originList);
			vi.resetModules();
			const { db: freshDb } = await import('database/index');
			try {
				const { createApp: freshApp } = await import('app');
				await freshDb.migrate.latest();
				const freshApi = request(freshApp());
				const a = await createAccount(freshApi, 'A', '0');
				for (const origin of originList === undefined ?
					[evil]
				:	[allowed, evil]) {
					const read = await freshApi.get(accountPath(a)).set('Origin', origin);
					const preflight = await freshApi
						.options(transfers)
						.set({
							'Origin': origin,
							'Access-Control-Request-Method': 'POST',
							'Access-Control-Request-Headers': 'content-type,idempotency-key',
						});
					for (const reply of [read, preflight]) {
						if (originList === undefined) {
							expect
								.soft(
									Object.keys(reply.headers).filter((name): boolean =>
										name.startsWith('access-control-'),
									),
								)
								.toEqual([]);
						} else if (origin === allowed) {
							expect
								.soft(reply.get('Access-Control-Allow-Origin'))
								.toBe(allowed);
							expect.soft(reply.get('Vary')?.split(/,\s*/)).toContain('Origin');
							expect
								.soft(reply.get('Access-Control-Allow-Credentials'))
								.toBeUndefined();
						} else {
							expect
								.soft(reply.get('Access-Control-Allow-Origin'))
								.toBeUndefined();
						}
					}
					if (origin === allowed) {
						expect
							.soft(
								preflight.get('Access-Control-Allow-Methods')?.split(/,\s*/),
							)
							.toEqual(['GET', 'POST']);
						expect
							.soft(
								preflight.get('Access-Control-Allow-Headers')?.split(/,\s*/),
							)
							.toEqual(['Content-Type', 'Idempotency-Key']);
					}
				}
			} finally {
				try {
					await freshDb.destroy();
				} finally {
					vi.unstubAllEnvs();
					vi.resetModules();
				}
			}
		}
	});

	it('Q5-17 pins registry dependencies with SHA-512 integrity', (): void => {
		const manifest = JSON.parse(
			readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
		) as {
			dependencies: Record<string, string>;
			devDependencies: Record<string, string>;
		};
		const lock = JSON.parse(
			readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'),
		) as {
			lockfileVersion: number;
			packages: Record<string, { resolved?: string; integrity?: string }>;
		};
		expect(lock.lockfileVersion).toBeGreaterThanOrEqual(3);
		for (const [path, pkg] of Object.entries(lock.packages)) {
			if (pkg.resolved !== undefined) {
				expect
					.soft(pkg.resolved.startsWith('https://registry.npmjs.org/'), path)
					.toBe(true);
				expect.soft(pkg.integrity?.startsWith('sha512-'), path).toBe(true);
			}
		}
		for (const section of [manifest.dependencies, manifest.devDependencies]) {
			for (const [name, spec] of Object.entries(section)) {
				expect(/^(?:git\+|http:|file:)|\*/i.test(spec), name).toBe(false);
			}
		}
	});

	it('Q5-18 keeps secrets out of tracked files and wallet logs', async (): Promise<void> => {
		const root = new URL('../../', import.meta.url);
		const tracked = execFileSync('git', ['ls-files', '-z'], {
			cwd: root,
			encoding: 'utf8',
		})
			.split('\0')
			.filter(Boolean);
		expect(
			tracked.filter((path): boolean =>
				/(?:^|\/)\.env(?!\.example$)[^/]*$|\.(?:sqlite3|pem|key)$/i.test(path),
			),
		).toEqual([]);
		const findings: ReturnType<typeof scanSecrets> = [];
		for (const path of tracked) {
			// Explicit test fixtures and specification examples live in tests/ and docs/.
			if (/^(?:tests|docs)\//.test(path)) {
				continue;
			}
			const file = readFileSync(
				new URL(path.split('/').map(encodeURIComponent).join('/'), root),
			);
			if (isUtf8(file) && !file.includes(0)) {
				findings.push(...scanSecrets(path, file.toString('utf8')));
			}
		}
		expect(findings).toEqual([]);
		expect(
			scanSecrets('synthetic.txt', 'fixture\napi_key = "abcdefgh"'),
		).toEqual([
			{ rule: 'credential assignment', path: 'synthetic.txt', line: 2 },
		]);
		const ignore = readFileSync(new URL('.gitignore', root), 'utf8').split(
			/\r?\n/,
		);
		expect(ignore).toEqual(expect.arrayContaining(['.env', '*.sqlite3']));

		const a = await createAccount(api, 'A', '1');
		const b = await createAccount(api, 'B', '0');
		const key = 'q5-log-probe';
		const payload = { fromAccountId: a, toAccountId: b, amount: '1' };
		vi.stubEnv('PG_URL', 'postgres://u:supersecret@h/d');
		const output: string[] = [];
		const capture = (chunk: unknown): boolean => {
			if (typeof chunk === 'string' || Buffer.isBuffer(chunk)) {
				output.push(chunk.toString());
			}
			return true;
		};
		const stdout = vi
			.spyOn(process.stdout, 'write')
			.mockImplementation(capture);
		const stderr = vi
			.spyOn(process.stderr, 'write')
			.mockImplementation(capture);
		try {
			await api
				.post(transfers)
				.set('Idempotency-Key', key)
				.send(payload)
				.expect(201);
		} finally {
			stdout.mockRestore();
			stderr.mockRestore();
			vi.unstubAllEnvs();
		}
		expect(
			/^POST \/transfers 201 \d+(?:\.\d+)?ms\n$/.test(output.join('')),
		).toBe(true);
		await assertInvariant();
	});
});

function scanSecrets(
	path: string,
	text: string,
): { rule: string; path: string; line: number }[] {
	const rules = [
		['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
		['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
		['Postgres credentials', /\bpostgres(?:ql)?:\/\/[^:/@\s]+:[^@/\s]+@/i],
		[
			'credential assignment',
			/(?:^|[^\w])(?:["']?(?:api_key|secret|password)["']?)\s*[:=]\s*(?:"[^"\r\n]{8,}"|'[^'\r\n]{8,}')/i,
		],
	] as const;
	return text
		.split(/\r?\n/)
		.flatMap((value, index): { rule: string; path: string; line: number }[] =>
			rules
				.filter(([, pattern]): boolean => pattern.test(value))
				.map(([rule]): { rule: string; path: string; line: number } => ({
					rule,
					path,
					line: index + 1,
				})),
		);
}
