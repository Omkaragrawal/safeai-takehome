import { Buffer } from 'node:buffer';
import type { Server } from 'node:http';

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { balanceOf, createAccount, expectProblem } from '../helpers/http';
import { assertInvariant, countRows, MAX } from '../helpers/invariant';
import { rawRequest, walletSnapshot } from '../helpers/quality';

const accounts = '/accounts';
const transfers = '/transfers';
const L18 = '999999999999999999';
const L19 = '1000000000000000000';
const L20 = '10000000000000000000';
const M1 = '9223372036854775806';
const N19 = '9999999999999999999';
const longDigits = '1'.repeat(1000);

const rawProblems = {
	'002': [400, 'Bad Request'],
	'004': [413, 'Content Too Large'],
	'005': [404, 'Not Found'],
} as const;

function expectRawProblem(
	response: Awaited<ReturnType<typeof rawRequest>>,
	suffix: keyof typeof rawProblems,
	instance: string,
): void {
	const [status, title] = rawProblems[suffix];
	expect(response.status).toBe(status);
	expect(response.headers['content-type']).toMatch(
		/^application\/problem\+json(?:\s*;|$)/i,
	);
	expect(response.body).toMatchObject({
		type: 'about:blank',
		title,
		status,
		instance,
	});
	expect((response.body as { code: string }).code).toMatch(
		new RegExp('^WL-\\d{4}-\\d{4}-\\d{4}-' + suffix + '$'),
	);
}

async function insertAccount(id: string): Promise<void> {
	await db.raw('INSERT INTO accounts (id, name, balance) VALUES (?, ?, 0)', [
		id,
		'Boundary',
	]);
}

describe('Boundary values', (): void => {
	const app = createApp();
	const api = request(app);
	let server: Server;

	beforeAll(async (): Promise<void> => {
		server = app.listen(0);
		await migrateOnce();
	});
	beforeEach(resetDatabase);
	afterAll(async (): Promise<void> => {
		try {
			await new Promise<void>((resolve, reject): void => {
				server.close((error): void => {
					if (error) {
						reject(error);
					} else {
						resolve();
					}
				});
			});
		} finally {
			await db.destroy();
		}
	});

	async function readWallet(ids: string[]): Promise<unknown[]> {
		const balances = await Promise.all(
			ids.map((id): Promise<string> => balanceOf(api, id)),
		);
		return [balances, await walletSnapshot(db)];
	}

	async function expectNameEcho(name: string, trimmed: string): Promise<void> {
		const response = await api.post(accounts).send({ name }).expect(201);
		expect(response.body).toHaveProperty('name', trimmed);
		const { id } = response.body as { id: string };
		const fetched = await api.get(accounts + '/' + id).expect(200);
		expect(fetched.body).toHaveProperty('name', trimmed);
	}

	it.each([
		['x', 'x'],
		['  x  ', 'x'],
		['a'.repeat(99), 'a'.repeat(99)],
		[' ' + '\u00e9'.repeat(99) + ' ', '\u00e9'.repeat(99)],
		[' ' + '\u00e9'.repeat(100) + ' ', '\u00e9'.repeat(100)],
		[' ' + '\u00e9'.repeat(101) + ' ', undefined],
		['  ' + 'a'.repeat(101) + '  ', undefined],
	] as const)(
		'Q4-01 name length around the limits %#',
		async (name, trimmed): Promise<void> => {
			if (trimmed !== undefined) {
				await expectNameEcho(name, trimmed);
				return;
			}
			const response = await api.post(accounts).send({ name });
			expectProblem(response, '002', accounts);
			expect(response.body).toHaveProperty('errors.fieldErrors.name');
			expect(await countRows('accounts')).toBe(BigInt(0));
		},
	);

	it.each([
		['\u0915'.repeat(100), true],
		['\ud83d\ude00'.repeat(50), true],
		['\ud83d\ude00'.repeat(51), true],
		['\ud83d\ude00'.repeat(100), true],
		['\ud83d\ude00'.repeat(101), false],
		['e\u0301'.repeat(50), true],
		['e\u0301'.repeat(51), false],
	] as const)(
		'Q4-02 name length counts code points %#',
		async (name, valid): Promise<void> => {
			if (valid) {
				await expectNameEcho(name, name);
			} else {
				expectProblem(await api.post(accounts).send({ name }), '002', accounts);
			}
		},
	);

	it.each([
		[JSON.stringify({ name: '\u00A0A\u3000' }), 'A'],
		[JSON.stringify({ name: '\u2003\u2003' }), undefined],
		[JSON.stringify({ name: 'A\u0000B' }), undefined],
		[JSON.stringify({ name: 'A\u001BB' }), undefined],
		[JSON.stringify({ name: 'A\u007FB' }), undefined],
		['{"name":"\\uD800"}', undefined],
	] as const)(
		'Q4-03 characters in names %#',
		async (json, name): Promise<void> => {
			const response = await rawRequest(server, accounts, { json });
			if (name !== undefined) {
				expect(response.status).toBe(201);
				expect(response.body).toHaveProperty('name', name);
			} else {
				expectRawProblem(response, '002', accounts);
				expect(await countRows('accounts')).toBe(BigInt(0));
			}
		},
	);

	it.each(['startingBalance', 'deposit', 'transfer'] as const)(
		'Q4-04 digit widths for %s',
		async (operation): Promise<void> => {
			const valid = ['2', L18, L19, M1];
			if (operation !== 'startingBalance') {
				valid.push(MAX);
			}
			for (const amount of [...valid, N19, L20, '0' + MAX, longDigits]) {
				const ids: string[] = [];
				let path = accounts;
				let body: object = { name: 'A', startingBalance: amount };
				if (operation === 'deposit') {
					const id = await createAccount(api, 'A', '0');
					ids.push(id);
					path = accounts + '/' + id + '/deposits';
					body = { amount };
				} else if (operation === 'transfer') {
					const fromAccountId = await createAccount(api, 'A', MAX);
					const toAccountId = await createAccount(api, 'B', '0');
					ids.push(fromAccountId, toAccountId);
					path = transfers;
					body = { amount, fromAccountId, toAccountId };
				}

				if (!valid.includes(amount)) {
					const before = await readWallet(ids);
					const response = await api.post(path).send(body);
					expectProblem(response, '002', path);
					const field = operation === 'startingBalance' ? operation : 'amount';
					expect(response.body).toHaveProperty('errors.fieldErrors.' + field);
					expect(await readWallet(ids)).toEqual(before);
				} else {
					const response = await api.post(path).send(body).expect(201);
					const field = operation === 'startingBalance' ? 'balance' : 'amount';
					expect(response.body).toHaveProperty(field, amount);
					if (operation === 'transfer') {
						expect(await balanceOf(api, ids[0])).toBe(
							(BigInt(MAX) - BigInt(amount)).toString(),
						);
						expect(await balanceOf(api, ids[1])).toBe(amount);
					}
					await assertInvariant();
				}
				await resetDatabase();
			}
		},
	);

	it.each([
		['0', undefined, undefined],
		['1', undefined, '008'],
		[MAX, '0', undefined],
		[M1, '0', '007'],
		[MAX, '1', '008'],
	] as const)(
		'Q4-05 MAX as an amount %#',
		async (source, destination, suffix): Promise<void> => {
			const fromAccountId = await createAccount(api, 'A', source);
			const toAccountId =
				destination === undefined ? undefined : (
					await createAccount(api, 'B', destination)
				);
			const ids =
				toAccountId === undefined ?
					[fromAccountId]
				:	[fromAccountId, toAccountId];
			const before = await readWallet(ids);
			const path =
				toAccountId === undefined ?
					accounts + '/' + fromAccountId + '/deposits'
				:	transfers;
			const body =
				toAccountId === undefined ?
					{ amount: MAX }
				:	{ fromAccountId, toAccountId, amount: MAX };
			const response = await api.post(path).send(body);

			if (suffix !== undefined) {
				expectProblem(response, suffix, path);
				expect(await readWallet(ids)).toEqual(before);
			} else {
				expect(response.status).toBe(201);
				if (toAccountId === undefined) {
					expect(response.body).toHaveProperty('balance', MAX);
				} else {
					expect(await balanceOf(api, fromAccountId)).toBe('0');
					expect(await balanceOf(api, toAccountId)).toBe(MAX);
				}
			}
			await assertInvariant();
		},
	);

	it('Q4-06 drains one paisa at a time', async (): Promise<void> => {
		const fromAccountId = await createAccount(api, 'A', '100');
		const toAccountId = await createAccount(api, 'B', '0');
		const ids = { fromAccountId, toAccountId };
		for (const [amount, balance] of [
			['99', '1'],
			['1', '0'],
		]) {
			await api
				.post(transfers)
				.send({ ...ids, amount })
				.expect(201);
			expect(await balanceOf(api, fromAccountId)).toBe(balance);
		}
		expectProblem(
			await api.post(transfers).send({ ...ids, amount: '1' }),
			'007',
			transfers,
		);
		await assertInvariant();
	});

	it('Q4-07 path id boundaries', async (): Promise<void> => {
		for (const [ids, suffix] of [
			[['1', '42', M1, MAX], '005'],
			[[N19, L20, longDigits, '%2B1', '%201', '1%20', '1%0A'], '002'],
		] as const) {
			for (const id of ids) {
				const path = accounts + '/' + id;
				const deposit = path + '/deposits';
				expectRawProblem(await rawRequest(server, path), suffix, path);
				expectRawProblem(
					await rawRequest(server, deposit, { json: '{"amount":"1"}' }),
					suffix,
					deposit,
				);
			}
		}

		for (const id of [L19, MAX]) {
			await insertAccount(id);
			const path = accounts + '/' + id;
			const fetched = await api.get(path).expect(200);
			expect(fetched.body).toHaveProperty('id', id);
			const deposit = await api
				.post(path + '/deposits')
				.send({ amount: '1' })
				.expect(201);
			expect(deposit.body).toHaveProperty('accountId', id);
		}

		const path = accounts + '/' + L19;
		const fetched = await api.get(path).expect(200);
		const trailingGet = await api.get(path + '/').expect(200);
		expect(trailingGet.body).toEqual(fetched.body);
		const deposit = await api
			.post(path + '/deposits/')
			.send({ amount: '1' })
			.expect(201);
		expect(deposit.body).toHaveProperty('accountId', L19);
		await assertInvariant();
	});

	it.each(['fromAccountId', 'toAccountId'] as const)(
		'Q4-08 body id boundaries for %s',
		async (field): Promise<void> => {
			const a = await createAccount(api, 'A', '100');
			await insertAccount(MAX);
			const other = field === 'fromAccountId' ? 'toAccountId' : 'fromAccountId';
			for (const id of ['1', M1, N19, L20, '+1', '1 ', longDigits]) {
				const response = await api
					.post(transfers)
					.send({ [field]: id, [other]: a, amount: '1' });
				if (id === '1' || id === M1) {
					expectProblem(response, '005', transfers);
					expect(response.body).toHaveProperty(
						'detail',
						expect.stringContaining(field),
					);
				} else {
					expectProblem(response, '002', transfers);
					expect(response.body).toHaveProperty('errors.fieldErrors.' + field);
				}
				expect(await balanceOf(api, a)).toBe('100');
			}

			const response = await api
				.post(transfers)
				.send({ [field]: MAX, [other]: a, amount: '1' });
			if (field === 'fromAccountId') {
				expectProblem(response, '007', transfers);
				expect(await balanceOf(api, a)).toBe('100');
			} else {
				expect(response.status).toBe(201);
				expect(await balanceOf(api, a)).toBe('99');
			}
			await assertInvariant();
		},
	);

	it('Q4-09 idempotency keys inside the valid range', async (): Promise<void> => {
		const send = (key: string): ReturnType<typeof rawRequest> =>
			rawRequest(server, accounts, {
				json: '{"name":"A"}',
				headers: { 'Idempotency-Key': key },
			});
		const printable = Array.from({ length: 94 }, (_, i): string =>
			String.fromCharCode(33 + i),
		).join('');
		for (const key of ['~', '!~', '~'.repeat(254), printable]) {
			const first = await send(key);
			const replay = await send(key);
			expect(first.status).toBe(201);
			expect(replay.status).toBe(201);
			expect(replay.text).toBe(first.text);
		}

		const before = await countRows('accounts');
		expect((await send('Key-A')).status).toBe(201);
		expect((await send('key-a')).status).toBe(201);
		expect(await countRows('accounts')).toBe(before + BigInt(2));

		const beforePadded = await countRows('accounts');
		const padded = await send('  k-ws  ');
		const trimmed = await send('k-ws');
		expect(padded.status).toBe(201);
		expect(trimmed.status).toBe(201);
		expect(trimmed.text).toBe(padded.text);
		expect(await countRows('accounts')).toBe(beforePadded + BigInt(1));
		expectRawProblem(await send('   '), '002', accounts);
	});

	it('Q4-10 JSON body size is limited by UTF-8 bytes', async (): Promise<void> => {
		const limit = 102_400;
		const prefix = '{"name":"A","pad":"';
		const suffix = '"}';
		const overhead = Buffer.byteLength(prefix + suffix);
		for (const size of [limit - 1, limit]) {
			const json = prefix + 'x'.repeat(size - overhead) + suffix;
			expect(Buffer.byteLength(json)).toBe(size);
			const response = await rawRequest(server, accounts, { json });
			expect(response.status).toBe(201);
			expect(response.body).not.toHaveProperty('pad');
		}

		const json = prefix + 'x'.repeat(limit + 1 - overhead) + suffix;
		expect(Buffer.byteLength(json)).toBe(limit + 1);
		const a = await createAccount(api, 'A', '100');
		const b = await createAccount(api, 'B', '0');
		const before = await readWallet([a, b]);
		for (const path of [
			accounts,
			accounts + '/' + a + '/deposits',
			transfers,
		]) {
			const response = await rawRequest(server, path, { json });
			expectRawProblem(response, '004', path);
			if (path === accounts) {
				expect(response.body).not.toHaveProperty('detail');
				expect(response.body).not.toHaveProperty('errors');
			}
			expect(await readWallet([a, b])).toEqual(before);
		}

		const headers = { 'Idempotency-Key': 'big-1' };
		expectRawProblem(
			await rawRequest(server, accounts, { json, headers }),
			'004',
			accounts,
		);
		expect(
			(await rawRequest(server, accounts, { json: '{"name":"A"}', headers }))
				.status,
		).toBe(201);

		const character = '\u0905';
		const repeats =
			Math.floor((limit - overhead) / Buffer.byteLength(character)) + 1;
		const multibyte = prefix + character.repeat(repeats) + suffix;
		expect(Buffer.byteLength(multibyte)).toBeGreaterThan(limit);
		expect(multibyte.length).toBeLessThan(35_000);
		expectRawProblem(
			await rawRequest(server, accounts, { json: multibyte }),
			'004',
			accounts,
		);
		await assertInvariant();
	});

	it('Q4-11 empty JSON bodies record nothing', async (): Promise<void> => {
		const id = await createAccount(api, 'A', '0');
		const before = await walletSnapshot(db);
		for (const path of [
			accounts,
			accounts + '/' + id + '/deposits',
			transfers,
		]) {
			expectRawProblem(
				await rawRequest(server, path, { json: '' }),
				'002',
				path,
			);
			expect(await walletSnapshot(db)).toEqual(before);
		}
	});

	it('Q4-12 duplicate JSON keys use the last value', async (): Promise<void> => {
		const id = await createAccount(api, 'A', '0');
		const path = accounts + '/' + id + '/deposits';
		const accepted = await rawRequest(server, path, {
			json: '{"amount":"1","amount":"500"}',
		});
		expect(accepted.status).toBe(201);
		expect(accepted.body).toMatchObject({ amount: '500', balance: '500' });
		const before = await readWallet([id]);
		const rejected = await rawRequest(server, path, {
			json: '{"amount":"500","amount":"-1"}',
		});
		expectRawProblem(rejected, '002', path);
		expect(await readWallet([id])).toEqual(before);
		await assertInvariant();
	});
});
