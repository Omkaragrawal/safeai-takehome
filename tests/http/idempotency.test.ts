import request, { type Response, type Test } from 'supertest';
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
} from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { assertInvariant, countRows, MAX } from '../helpers/invariant';

const keyHeader = 'Idempotency-Key';
const accountsPath = '/accounts';
const transfersPath = '/transfers';
const unknownId = '999999999999999999';
const problems = {
	'002': { status: 400, title: 'Bad Request' },
	'003': { status: 400, title: 'Bad Request' },
	'005': { status: 404, title: 'Not Found' },
	'006': { status: 400, title: 'Bad Request' },
	'007': { status: 422, title: 'Unprocessable Content' },
	'008': { status: 422, title: 'Unprocessable Content' },
	'009': { status: 422, title: 'Unprocessable Content' },
} as const;

function expectProblem(
	response: Response,
	suffix: keyof typeof problems,
	instance: string,
): void {
	const { status, title } = problems[suffix];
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
		new RegExp(`^WL-\\d{4}-\\d{4}-\\d{4}-${suffix}$`),
	);
}

function expectIdentical(replay: Response, original: Response): void {
	expect(replay.status).toBe(original.status);
	expect(replay.body).toEqual(original.body);
	expect(replay.text).toBe(original.text);
	if (original.status >= 400) {
		expect(replay.headers['content-type']).toBe(
			original.headers['content-type'],
		);
	}
}

function responseId(response: Response): string {
	return (response.body as { id: string }).id;
}

describe('Idempotency keys', (): void => {
	const api = request(createApp());
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterEach(assertInvariant);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	function post(
		path: string,
		body: object | string,
		key?: string | string[],
	): Test {
		const req = api.post(path).type('application/json').send(body);
		if (key !== undefined) {
			req.set({ [keyHeader]: key });
		}
		return req;
	}

	function depositsPath(id: string): string {
		return `${accountsPath}/${id}/deposits`;
	}

	async function createAccount(
		startingBalance: string,
		name = 'A',
	): Promise<string> {
		const response = await post(accountsPath, { name, startingBalance }).expect(
			201,
		);
		return responseId(response);
	}

	async function createAccounts(
		fromBalance: string,
		toBalance: string,
	): Promise<{ fromAccountId: string; toAccountId: string }> {
		return {
			fromAccountId: await createAccount(fromBalance),
			toAccountId: await createAccount(toBalance, 'B'),
		};
	}

	async function balanceOf(id: string): Promise<string> {
		const response = await api.get(`${accountsPath}/${id}`).expect(200);
		return (response.body as { balance: string }).balance;
	}

	it('W4-01 replays account creation once', async (): Promise<void> => {
		const key = 'w4-01';
		const body = { name: 'Alice', startingBalance: '500' };
		const original = await post(accountsPath, body, key).expect(201);
		expectIdentical(await post(accountsPath, body, key), original);
		expect(await countRows('accounts')).toBe(BigInt(1));
		expect(await countRows('deposits')).toBe(BigInt(1));
		expect(await countRows('ledger_entries')).toBe(BigInt(1));
	});

	it('W4-02 replays the original account balance after a deposit', async (): Promise<void> => {
		const key = 'w4-02';
		const body = { name: 'Alice', startingBalance: '500' };
		const original = await post(accountsPath, body, key).expect(201);
		const id = responseId(original);
		expect(original.body).toMatchObject({ balance: '500' });
		await post(depositsPath(id), { amount: '200' }).expect(201);
		expectIdentical(await post(accountsPath, body, key), original);
		expect(await balanceOf(id)).toBe('700');
		expect(await countRows('accounts')).toBe(BigInt(1));
	});

	it('W4-03 applies a replayed deposit once', async (): Promise<void> => {
		const key = 'w4-03';
		const id = await createAccount('0');
		const path = depositsPath(id);
		const body = { amount: '100' };
		const original = await post(path, body, key).expect(201);
		expectIdentical(await post(path, body, key), original);
		expect(await balanceOf(id)).toBe('100');
		expect(await countRows('deposits')).toBe(BigInt(1));
	});

	it('W4-04 replays the original deposit balance after another deposit', async (): Promise<void> => {
		const key = 'w4-04';
		const id = await createAccount('100');
		const path = depositsPath(id);
		const body = { amount: '50' };
		const original = await post(path, body, key).expect(201);
		expect(original.body).toMatchObject({ balance: '150' });
		await post(path, { amount: '25' }).expect(201);
		expectIdentical(await post(path, body, key), original);
		expect(await balanceOf(id)).toBe('175');
	});

	it('W4-05 applies a replayed transfer once', async (): Promise<void> => {
		const key = 'w4-05';
		const accounts = await createAccounts('500', '100');
		const body = { ...accounts, amount: '200' };
		const original = await post(transfersPath, body, key).expect(201);
		expectIdentical(await post(transfersPath, body, key), original);
		expect(await balanceOf(accounts.fromAccountId)).toBe('300');
		expect(await balanceOf(accounts.toAccountId)).toBe('300');
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('W4-06 replays a transfer with reordered JSON fields', async (): Promise<void> => {
		const key = 'w4-06';
		const { fromAccountId, toAccountId } = await createAccounts('100', '0');
		const original = await post(
			transfersPath,
			{ fromAccountId, toAccountId, amount: '10' },
			key,
		).expect(201);
		const replay = await post(
			transfersPath,
			{ amount: '10', toAccountId, fromAccountId },
			key,
		);
		expectIdentical(replay, original);
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('W4-07 applies both deposits without a key', async (): Promise<void> => {
		const id = await createAccount('0');
		const path = depositsPath(id);
		const body = { amount: '50' };
		const first = await post(path, body).expect(201);
		const second = await post(path, body).expect(201);
		expect(responseId(second)).not.toBe(responseId(first));
		expect(await balanceOf(id)).toBe('100');
	});

	it('W4-08 applies both deposits with different keys', async (): Promise<void> => {
		const id = await createAccount('0');
		const path = depositsPath(id);
		const body = { amount: '100' };
		await post(path, body, 'a').expect(201);
		await post(path, body, 'b').expect(201);
		expect(await countRows('deposits')).toBe(BigInt(2));
		expect(await balanceOf(id)).toBe('200');
	});

	it('W4-09 rejects a different body and preserves the original replay', async (): Promise<void> => {
		const key = 'w4-09';
		const accounts = await createAccounts('200', '0');
		const body = { ...accounts, amount: '50' };
		const original = await post(transfersPath, body, key).expect(201);
		const refused = await post(
			transfersPath,
			{ ...accounts, amount: '60' },
			key,
		);
		expectProblem(refused, '009', transfersPath);
		expectIdentical(await post(transfersPath, body, key), original);
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('W4-10 rejects a create key on deposits and transfers', async (): Promise<void> => {
		const key = 'w4-10';
		const body = { name: 'A', startingBalance: '100' };
		const created = await post(accountsPath, body, key).expect(201);
		const fromAccountId = responseId(created);
		const toAccountId = await createAccount('0', 'B');
		const path = depositsPath(fromAccountId);
		const deposit = await post(path, { amount: '10' }, key);
		const transfer = await post(
			transfersPath,
			{ fromAccountId, toAccountId, amount: '10' },
			key,
		);
		expectProblem(deposit, '009', path);
		expectProblem(transfer, '009', transfersPath);
		expect(await balanceOf(fromAccountId)).toBe('100');
		expect(await balanceOf(toAccountId)).toBe('0');
		expect(await countRows('deposits')).toBe(BigInt(1));
		expect(await countRows('transfers')).toBe(BigInt(0));
		expect(await countRows('ledger_entries')).toBe(BigInt(1));
	});

	it('W4-11 rejects a deposit key on another account', async (): Promise<void> => {
		const key = 'w4-11';
		const a = await createAccount('0');
		const b = await createAccount('0', 'B');
		const body = { amount: '10' };
		await post(depositsPath(a), body, key).expect(201);
		const path = depositsPath(b);
		expectProblem(await post(path, body, key), '009', path);
		expect(await balanceOf(b)).toBe('0');
		expect(await countRows('deposits')).toBe(BigInt(1));
		expect(await countRows('ledger_entries')).toBe(BigInt(1));
	});

	it('W4-12 stores and replays a 404', async (): Promise<void> => {
		const key = 'w4-12';
		const path = depositsPath(unknownId);
		const body = { amount: '10' };
		const original = await post(path, body, key);
		expectProblem(original, '005', path);
		const stored =
			(await db.schema.hasTable('idempotency_keys')) ?
				await countRows('idempotency_keys')
			:	BigInt(0);
		const replay = await post(path, body, key);
		expectProblem(replay, '005', path);
		expectIdentical(replay, original);
		expect(stored).toBe(BigInt(1));
	});

	it('W4-13 replays insufficient funds after funding the source', async (): Promise<void> => {
		const key = 'w4-13';
		const accounts = await createAccounts('50', '0');
		const body = { ...accounts, amount: '100' };
		const original = await post(transfersPath, body, key);
		expectProblem(original, '007', transfersPath);
		await post(depositsPath(accounts.fromAccountId), { amount: '100' }).expect(
			201,
		);
		const replay = await post(transfersPath, body, key);
		expectProblem(replay, '007', transfersPath);
		expectIdentical(replay, original);
		expect(await balanceOf(accounts.fromAccountId)).toBe('150');
		expect(await countRows('transfers')).toBe(BigInt(0));
	});

	it('W4-14 replays a balance limit refusal after the balance drops', async (): Promise<void> => {
		const key = 'w4-14';
		const accounts = await createAccounts(MAX, '0');
		const path = depositsPath(accounts.fromAccountId);
		const body = { amount: '1' };
		const original = await post(path, body, key);
		expectProblem(original, '008', path);
		await post(transfersPath, { ...accounts, amount: '10' }).expect(201);
		const replay = await post(path, body, key);
		expectProblem(replay, '008', path);
		expectIdentical(replay, original);
		expect(await balanceOf(accounts.fromAccountId)).toBe(
			(BigInt(MAX) - BigInt(10)).toString(),
		);
		expect(await countRows('deposits')).toBe(BigInt(1));
	});

	it('W4-15 allows key reuse after a validation error', async (): Promise<void> => {
		const key = 'w4-15';
		const accounts = await createAccounts('100', '0');
		const invalid = await post(
			transfersPath,
			{ ...accounts, amount: '0' },
			key,
		);
		expectProblem(invalid, '002', transfersPath);
		const body = { ...accounts, amount: '50' };
		const original = await post(transfersPath, body, key).expect(201);
		expectIdentical(await post(transfersPath, body, key), original);
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('W4-16 allows key reuse after malformed JSON', async (): Promise<void> => {
		const key = 'w4-16';
		const id = await createAccount('0');
		const path = depositsPath(id);
		expectProblem(await post(path, '{"amount":', key), '003', path);
		const deposit = await post(path, { amount: '25' }, key).expect(201);
		expect(deposit.body).toMatchObject({ balance: '25' });
	});

	it('W4-17 allows key reuse after a same-account transfer', async (): Promise<void> => {
		const key = 'w4-17';
		const accounts = await createAccounts('100', '0');
		const body = { ...accounts, amount: '50' };
		const invalid = await post(
			transfersPath,
			{ ...body, toAccountId: accounts.fromAccountId },
			key,
		);
		expectProblem(invalid, '006', transfersPath);
		await post(transfersPath, body, key).expect(201);
	});

	it('W4-18 validates the body before detecting key reuse', async (): Promise<void> => {
		const key = 'w4-18';
		await post(accountsPath, { name: 'A' }, key).expect(201);
		const invalid = await post(
			transfersPath,
			{ fromAccountId: 'bad', toAccountId: '0', amount: '10' },
			key,
		);
		expectProblem(invalid, '002', transfersPath);
	});

	it('W4-19 rejects a same-account transfer before detecting key reuse', async (): Promise<void> => {
		const key = 'w4-19';
		const body = { name: 'A', startingBalance: '100' };
		const created = await post(accountsPath, body, key).expect(201);
		const id = responseId(created);
		const invalid = await post(
			transfersPath,
			{ fromAccountId: id, toAccountId: id, amount: '10' },
			key,
		);
		expectProblem(invalid, '006', transfersPath);
	});

	it.each([
		['transfer', 'w4-20-transfer'],
		['deposit', 'w4-20-deposit'],
	])(
		'W4-20 detects key reuse before unknown accounts on %s',
		async (operation, key): Promise<void> => {
			if (operation === 'transfer') {
				await post(accountsPath, { name: 'A' }, key).expect(201);
				const invalid = await post(
					transfersPath,
					{
						fromAccountId: unknownId,
						toAccountId: '999999999999999998',
						amount: '10',
					},
					key,
				);
				expectProblem(invalid, '009', transfersPath);
			} else {
				const id = await createAccount('0');
				const body = { amount: '10' };
				await post(depositsPath(id), body, key).expect(201);
				const path = depositsPath(unknownId);
				expectProblem(await post(path, body, key), '009', path);
			}
		},
	);

	it.each([
		[1, '!'],
		[255, '~'.repeat(255)],
		[256, '~'.repeat(256)],
	] as const)(
		'W4-21 enforces the key length limit for %i characters',
		async (length, key): Promise<void> => {
			const body = { name: 'A' };
			const original = await post(accountsPath, body, key);
			if (length === 256) {
				expectProblem(original, '002', accountsPath);
			} else {
				expect(original.status).toBe(201);
				expectIdentical(await post(accountsPath, body, key), original);
			}
		},
	);

	it.each([
		{ label: 'an empty key', key: '' },
		{ label: 'a key with a space', key: 'a b' },
		{ label: 'a key with a tab', key: 'a\tb' },
		{ label: 'a non-ASCII key', key: 'clé' },
		{ label: 'a repeated header', key: ['w4-22-first', 'w4-22-second'] },
	])(
		'W4-22 rejects $label without recording anything',
		async ({ key }): Promise<void> => {
			const body = { name: 'A', startingBalance: '100' };
			const invalid = await post(accountsPath, body, key);
			expectProblem(invalid, '002', accountsPath);
			for (const table of [
				'accounts',
				'deposits',
				'transfers',
				'ledger_entries',
			]) {
				expect(await countRows(table), table).toBe(BigInt(0));
			}
			if (await db.schema.hasTable('idempotency_keys')) {
				expect(await countRows('idempotency_keys')).toBe(BigInt(0));
			}
		},
	);

	it('W4-23 replays the same deposit after 100 unrelated deposits', async (): Promise<void> => {
		const key = 'w4-23';
		const a = await createAccount('0');
		const b = await createAccount('0', 'B');
		const path = depositsPath(a);
		const body = { amount: '10' };
		const original = await post(path, body, key).expect(201);
		const unrelatedPath = depositsPath(b);
		for (let index = 0; index < 100; index++) {
			const unrelatedKey = `w4-23-unrelated-${index}`;
			await post(unrelatedPath, { amount: '1' }, unrelatedKey).expect(201);
		}
		expectIdentical(await post(path, body, key), original);
		expect(await balanceOf(a)).toBe('10');
		expect(await countRows('deposits')).toBe(BigInt(101));
	});

	it('W4-24 compares the trimmed name and default starting balance', async (): Promise<void> => {
		const key = 'w4-24';
		const body = { name: 'Alice' };
		const original = await post(accountsPath, body, key).expect(201);
		const trimmed = await post(accountsPath, { name: '  Alice  ' }, key);
		const explicit = await post(
			accountsPath,
			{ ...body, startingBalance: '0' },
			key,
		);
		expectIdentical(trimmed, original);
		expectIdentical(explicit, original);
		expect(await countRows('accounts')).toBe(BigInt(1));
	});

	it('W4-25 ignores the idempotency header on GET', async (): Promise<void> => {
		const id = await createAccount('100');
		const response = await api
			.get(`${accountsPath}/${id}`)
			.set(keyHeader, 'w4-25 ignored on GET')
			.expect(200);
		expect(response.body).toEqual({ id, name: 'A', balance: '100' });
	});
});
