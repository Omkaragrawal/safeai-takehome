import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import {
	assertInvariant,
	countRows,
	depositsFor,
	ledgerEntriesFor,
	MAX,
} from '../helpers/invariant';

const transfersPath = '/transfers';
const unknownId = '999999999999999999';
const secondUnknownId = '999999999999999998';
const nearMax = '9223372036854775800';
const aboveMax = '9223372036854775808';
const problems = {
	'002': { status: 400, title: 'Bad Request' },
	'003': { status: 400, title: 'Bad Request' },
	'005': { status: 404, title: 'Not Found' },
	'006': { status: 400, title: 'Bad Request' },
	'007': { status: 422, title: 'Unprocessable Content' },
	'008': { status: 422, title: 'Unprocessable Content' },
} as const;

function expectProblem(
	response: Response,
	suffix: keyof typeof problems,
): void {
	const { status, title } = problems[suffix];
	expect(response.status).toBe(status);
	expect(response.headers['content-type']).toMatch(
		/^application\/problem\+json(?:\s*;|$)/i,
	);
	expect(response.body).toMatchObject({ type: 'about:blank', title, status });
	expect((response.body as { code: string }).code).toMatch(
		new RegExp(`^WL-\\d{4}-\\d{4}-\\d{4}-${suffix}$`),
	);
}

async function rowCounts(): Promise<{
	deposits: bigint;
	transfers: bigint;
	ledgerEntries: bigint;
}> {
	return {
		deposits: await countRows('deposits'),
		transfers: await countRows('transfers'),
		ledgerEntries: await countRows('ledger_entries'),
	};
}

describe('Transfers', (): void => {
	const api = request(createApp());
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	async function createAccount(
		startingBalance: string,
		name = 'A',
	): Promise<string> {
		const response = await api
			.post('/accounts')
			.send({ name, startingBalance })
			.expect(201);
		return (response.body as { id: string }).id;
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
		const response = await api.get(`/accounts/${id}`).expect(200);
		return (response.body as { balance: string }).balance;
	}

	async function expectRefusal(
		body: object | string,
		suffix: keyof typeof problems,
		accountIds: string[],
	): Promise<Response> {
		const balances = await Promise.all(accountIds.map(balanceOf));
		const baseline = await rowCounts();
		const response = await api
			.post(transfersPath)
			.type('application/json')
			.send(body);
		expectProblem(response, suffix);
		expect(await Promise.all(accountIds.map(balanceOf))).toEqual(balances);
		expect(await rowCounts()).toEqual(baseline);
		return response;
	}

	it('W3-01 transfers money and links both ledger entries', async (): Promise<void> => {
		const accounts = await createAccounts('1000', '500');
		const baseline = await countRows('ledger_entries');
		const body = { ...accounts, amount: '250' };
		const response = await api.post(transfersPath).send(body).expect(201);
		const { id } = response.body as { id: string };
		expect(id).toMatch(/^[1-9][0-9]*$/);
		expect(BigInt(id)).toBeLessThanOrEqual(BigInt(MAX));
		expect(response.body).toEqual({ id, ...body });
		expect(await balanceOf(accounts.fromAccountId)).toBe('750');
		expect(await balanceOf(accounts.toAccountId)).toBe('750');

		const [transfer] = await db('transfers')
			.where('id', id)
			.select<
				{
					from_account_id: string;
					to_account_id: string;
					amount: string;
					debit_ledger_entry_id: string;
					credit_ledger_entry_id: string;
				}[]
			>(
				db.raw('CAST(from_account_id AS TEXT) AS from_account_id'),
				db.raw('CAST(to_account_id AS TEXT) AS to_account_id'),
				db.raw('CAST(amount AS TEXT) AS amount'),
				db.raw('CAST(debit_ledger_entry_id AS TEXT) AS debit_ledger_entry_id'),
				db.raw(
					'CAST(credit_ledger_entry_id AS TEXT) AS credit_ledger_entry_id',
				),
			);
		expect(transfer).toMatchObject({
			from_account_id: accounts.fromAccountId,
			to_account_id: accounts.toAccountId,
			amount: body.amount,
		});
		const fromAccountId = BigInt(accounts.fromAccountId);
		const toAccountId = BigInt(accounts.toAccountId);
		expect(await ledgerEntriesFor(fromAccountId)).toContainEqual({
			id: BigInt(transfer.debit_ledger_entry_id),
			accountId: fromAccountId,
			amount: BigInt(-250),
		});
		expect(await ledgerEntriesFor(toAccountId)).toContainEqual({
			id: BigInt(transfer.credit_ledger_entry_id),
			accountId: toAccountId,
			amount: BigInt(250),
		});
		expect(await countRows('ledger_entries')).toBe(baseline + BigInt(2));
		await assertInvariant();
	});

	it('W3-02 transfers the whole balance', async (): Promise<void> => {
		const accounts = await createAccounts('500', '0');
		await api
			.post(transfersPath)
			.send({ ...accounts, amount: '500' })
			.expect(201);
		expect(await balanceOf(accounts.fromAccountId)).toBe('0');
		expect(await balanceOf(accounts.toAccountId)).toBe('500');
		await assertInvariant();
	});

	it('W3-03 transfers one paisa', async (): Promise<void> => {
		const accounts = await createAccounts('1', '0');
		await api
			.post(transfersPath)
			.send({ ...accounts, amount: '1' })
			.expect(201);
		expect(await balanceOf(accounts.fromAccountId)).toBe('0');
		expect(await balanceOf(accounts.toAccountId)).toBe('1');
		await assertInvariant();
	});

	it('W3-04 reaches exactly MAX on the destination', async (): Promise<void> => {
		const accounts = await createAccounts('10', nearMax);
		await api
			.post(transfersPath)
			.send({ ...accounts, amount: '7' })
			.expect(201);
		expect(await balanceOf(accounts.fromAccountId)).toBe('3');
		expect(await balanceOf(accounts.toAccountId)).toBe(MAX);
		await assertInvariant();
	});

	it('W3-05 keeps a transfer above MAX_SAFE_INTEGER exact', async (): Promise<void> => {
		const accounts = await createAccounts('9007199254740995', '1');
		await api
			.post(transfersPath)
			.send({ ...accounts, amount: '9007199254740993' })
			.expect(201);
		expect(await balanceOf(accounts.fromAccountId)).toBe('2');
		expect(await balanceOf(accounts.toAccountId)).toBe('9007199254740994');
		await assertInvariant();
	});

	it('W3-06 refuses a transfer above the source balance', async (): Promise<void> => {
		const accounts = await createAccounts('99', '50');
		await expectRefusal(
			{ ...accounts, amount: '100' },
			'007',
			Object.values(accounts),
		);
	});

	it('W3-07 refuses a transfer from an empty account', async (): Promise<void> => {
		const accounts = await createAccounts('0', '50');
		await expectRefusal(
			{ ...accounts, amount: '1' },
			'007',
			Object.values(accounts),
		);
	});

	it('W3-08 refuses a transfer to the same account', async (): Promise<void> => {
		const id = await createAccount('100');
		await expectRefusal(
			{ fromAccountId: id, toAccountId: id, amount: '50' },
			'006',
			[id],
		);
	});

	it('W3-09 reports an unknown source account', async (): Promise<void> => {
		const toAccountId = await createAccount('50', 'B');
		const response = await expectRefusal(
			{ fromAccountId: unknownId, toAccountId, amount: '10' },
			'005',
			[toAccountId],
		);
		expect((response.body as { detail: string }).detail).toContain(
			'fromAccountId',
		);
	});

	it('W3-10 reports an unknown destination account', async (): Promise<void> => {
		const fromAccountId = await createAccount('100');
		const response = await expectRefusal(
			{ fromAccountId, toAccountId: unknownId, amount: '10' },
			'005',
			[fromAccountId],
		);
		expect((response.body as { detail: string }).detail).toContain(
			'toAccountId',
		);
	});

	it('W3-11 reports the source when both accounts are unknown', async (): Promise<void> => {
		const response = await api
			.post(transfersPath)
			.send({
				fromAccountId: unknownId,
				toAccountId: secondUnknownId,
				amount: '10',
			});
		expectProblem(response, '005');
		expect((response.body as { detail: string }).detail).toContain(
			'fromAccountId',
		);
	});

	it('W3-12 refuses a transfer that would push the destination past MAX', async (): Promise<void> => {
		const accounts = await createAccounts('100', nearMax);
		await expectRefusal(
			{ ...accounts, amount: '8' },
			'008',
			Object.values(accounts),
		);
	});

	it('W3-13 rejects a zero amount', async (): Promise<void> => {
		const accounts = await createAccounts('100', '0');
		await expectRefusal(
			{ ...accounts, amount: '0' },
			'002',
			Object.values(accounts),
		);
	});

	it.each([10, '', '-1', '+1', '01', '1.5', '1e2', ' 10', aboveMax, null])(
		'W3-14 rejects invalid amount %j',
		async (amount): Promise<void> => {
			const accounts = await createAccounts('100', '0');
			await expectRefusal(
				{ ...accounts, amount },
				'002',
				Object.values(accounts),
			);
		},
	);

	it.each([1, '', 'abc', '01', '-1', '0', aboveMax, null])(
		'W3-15 rejects invalid account id %j in either field',
		async (id): Promise<void> => {
			const accounts = await createAccounts('100', '0');
			for (const field of ['fromAccountId', 'toAccountId']) {
				await expectRefusal(
					{ ...accounts, [field]: id, amount: '10' },
					'002',
					Object.values(accounts),
				);
			}
		},
	);

	it.each(['fromAccountId', 'toAccountId', 'amount'] as const)(
		'W3-16 rejects a missing %s',
		async (field): Promise<void> => {
			const accounts = await createAccounts('100', '0');
			const body: Partial<{
				fromAccountId: string;
				toAccountId: string;
				amount: string;
			}> = { ...accounts, amount: '10' };
			delete body[field];
			expectProblem(await api.post(transfersPath).send(body), '002');
		},
	);

	it('W3-17 rejects malformed JSON', async (): Promise<void> => {
		const accounts = await createAccounts('100', '0');
		await expectRefusal('{"fromAccountId":', '003', Object.values(accounts));
	});

	it('W3-18 validates the request before checking for the same account', async (): Promise<void> => {
		const id = await createAccount('100');
		const response = await api
			.post(transfersPath)
			.send({ fromAccountId: id, toAccountId: id, amount: '0' });
		expectProblem(response, '002');
	});

	it('W3-19 checks for the same account before looking it up', async (): Promise<void> => {
		const response = await api
			.post(transfersPath)
			.send({ fromAccountId: unknownId, toAccountId: unknownId, amount: '10' });
		expectProblem(response, '006');
	});

	it('W3-20 checks for the same account before checking the balance', async (): Promise<void> => {
		const id = await createAccount('0');
		const response = await api
			.post(transfersPath)
			.send({ fromAccountId: id, toAccountId: id, amount: '50' });
		expectProblem(response, '006');
	});

	it('W3-21 reports an unknown destination before insufficient funds', async (): Promise<void> => {
		const fromAccountId = await createAccount('0');
		const response = await api
			.post(transfersPath)
			.send({ fromAccountId, toAccountId: unknownId, amount: '100' });
		expectProblem(response, '005');
	});

	it('W3-22 validates the request before looking up unknown accounts', async (): Promise<void> => {
		const response = await api
			.post(transfersPath)
			.send({
				fromAccountId: unknownId,
				toAccountId: secondUnknownId,
				amount: '-1',
			});
		expectProblem(response, '002');
	});

	it('W3-23 reports insufficient funds before the destination limit', async (): Promise<void> => {
		const accounts = await createAccounts('5', MAX);
		const response = await api
			.post(transfersPath)
			.send({ ...accounts, amount: '10' });
		expectProblem(response, '007');
	});

	it('W3-24 records no transfer or ledger entries for a refusal', async (): Promise<void> => {
		const accounts = await createAccounts('99', '50');
		const transfers = await countRows('transfers');
		const ledgerEntries = await countRows('ledger_entries');
		const response = await api
			.post(transfersPath)
			.send({ ...accounts, amount: '100' });
		expectProblem(response, '007');
		expect(await countRows('transfers')).toBe(transfers);
		expect(await countRows('ledger_entries')).toBe(ledgerEntries);
	});

	it('W3-25 preserves money through a sequence of transfers', async (): Promise<void> => {
		const { fromAccountId: a, toAccountId: b } = await createAccounts(
			'1000',
			'500',
		);
		const c = await createAccount('0', 'C');
		const ledgerEntries = await countRows('ledger_entries');
		await api
			.post(transfersPath)
			.send({ fromAccountId: a, toAccountId: b, amount: '300' })
			.expect(201);
		await api
			.post(transfersPath)
			.send({ fromAccountId: b, toAccountId: c, amount: '800' })
			.expect(201);
		const refused = await api
			.post(transfersPath)
			.send({ fromAccountId: b, toAccountId: a, amount: '1' });
		expectProblem(refused, '007');
		await api
			.post(transfersPath)
			.send({ fromAccountId: c, toAccountId: a, amount: '250' })
			.expect(201);
		expect(await balanceOf(a)).toBe('950');
		expect(await balanceOf(b)).toBe('0');
		expect(await balanceOf(c)).toBe('550');
		expect(await countRows('transfers')).toBe(BigInt(3));
		expect(await countRows('ledger_entries')).toBe(ledgerEntries + BigInt(6));
		await assertInvariant();
	});

	it('W3-26 leaves a third account unchanged', async (): Promise<void> => {
		const accounts = await createAccounts('100', '0');
		const c = await createAccount('50', 'C');
		const balance = await balanceOf(c);
		const deposits = await depositsFor(BigInt(c));
		const ledgerEntries = await ledgerEntriesFor(BigInt(c));
		await api
			.post(transfersPath)
			.send({ ...accounts, amount: '10' })
			.expect(201);
		expect(await balanceOf(c)).toBe(balance);
		expect(await depositsFor(BigInt(c))).toEqual(deposits);
		expect(await ledgerEntriesFor(BigInt(c))).toEqual(ledgerEntries);
		await assertInvariant();
	});
});
