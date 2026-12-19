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

const accountsPath = '/accounts';
const unknownId = '999999999999999999';
const nearMax = '9223372036854775800';
const aboveMax = '9223372036854775808';
const problems = {
	'002': { status: 400, title: 'Bad Request' },
	'003': { status: 400, title: 'Bad Request' },
	'005': { status: 404, title: 'Not Found' },
	'008': { status: 422, title: 'Unprocessable Content' },
} as const;

function expectProblem(
	response: Response,
	suffix: keyof typeof problems,
	instance?: string,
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
	if (instance !== undefined) {
		expect(response.body).toHaveProperty('instance', instance);
	}
}

function depositsPath(id: string): string {
	return `${accountsPath}/${id}/deposits`;
}

async function rowCounts(): Promise<{
	deposits: bigint;
	ledgerEntries: bigint;
}> {
	return {
		deposits: await countRows('deposits'),
		ledgerEntries: await countRows('ledger_entries'),
	};
}

describe('Deposits', () => {
	const api = request(createApp());
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterAll(async () => {
		await db.destroy();
	});

	async function createAccount(
		startingBalance: string,
		name = 'A',
	): Promise<string> {
		const response = await api
			.post(accountsPath)
			.send({ name, startingBalance })
			.expect(201);
		return (response.body as { id: string }).id;
	}

	async function expectBalance(id: string, balance: string): Promise<void> {
		const response = await api.get(`${accountsPath}/${id}`).expect(200);
		expect(response.body).toHaveProperty('balance', balance);
	}

	it('W2-01 deposits into an account', async () => {
		const accountId = await createAccount('0');
		const response = await api
			.post(depositsPath(accountId))
			.send({ amount: '2500' })
			.expect(201);
		const { id } = response.body as { id: string };
		expect(id).toMatch(/^[1-9][0-9]*$/);
		expect(BigInt(id)).toBeLessThanOrEqual(BigInt(MAX));
		expect(response.body).toEqual({
			id,
			accountId,
			amount: '2500',
			balance: '2500',
		});
		await expectBalance(accountId, '2500');
		const entries = await ledgerEntriesFor(BigInt(accountId));
		expect(entries.map((entry) => entry.amount)).toEqual([BigInt(2500)]);
		await assertInvariant();
	});

	it('W2-02 adds successive deposits to the starting balance', async () => {
		const accountId = await createAccount('100');
		const path = depositsPath(accountId);
		const first = await api.post(path).send({ amount: '250' }).expect(201);
		expect(first.body).toMatchObject({ balance: '350' });
		const second = await api.post(path).send({ amount: '50' }).expect(201);
		expect(second.body).toMatchObject({ balance: '400' });
		const firstId = (first.body as { id: string }).id;
		const secondId = (second.body as { id: string }).id;
		expect(firstId).toEqual(expect.any(String));
		expect(secondId).toEqual(expect.any(String));
		expect(firstId).not.toBe(secondId);
		expect(await countRows('deposits')).toBe(BigInt(3));
		const entries = await ledgerEntriesFor(BigInt(accountId));
		const total = entries.reduce((sum, entry) => sum + entry.amount, BigInt(0));
		expect(total).toBe(BigInt(400));
		await assertInvariant();
	});

	it('W2-03 accepts a one-paisa deposit', async () => {
		const accountId = await createAccount('0');
		const response = await api
			.post(depositsPath(accountId))
			.send({ amount: '1' })
			.expect(201);
		expect(response.body).toMatchObject({ balance: '1' });
		await assertInvariant();
	});

	it('W2-04 keeps an amount above MAX_SAFE_INTEGER exact', async () => {
		const accountId = await createAccount('1');
		const response = await api
			.post(depositsPath(accountId))
			.send({ amount: '9007199254740993' })
			.expect(201);
		expect(response.body).toMatchObject({ balance: '9007199254740994' });
		await assertInvariant();
	});

	it('W2-05 accepts a deposit up to exactly MAX', async () => {
		const accountId = await createAccount(nearMax);
		const response = await api
			.post(depositsPath(accountId))
			.send({ amount: '7' })
			.expect(201);
		expect(response.body).toMatchObject({ balance: MAX });
		await assertInvariant();
	});

	it.each([
		{ startingBalance: nearMax, amount: '8' },
		{ startingBalance: MAX, amount: '1' },
	])(
		'W2-06 refuses $amount when the balance is $startingBalance',
		async ({ startingBalance, amount }) => {
			const accountId = await createAccount(startingBalance);
			const baseline = await rowCounts();
			const response = await api.post(depositsPath(accountId)).send({ amount });
			expectProblem(response, '008');
			await expectBalance(accountId, startingBalance);
			expect(await rowCounts()).toEqual(baseline);
		},
	);

	it('W2-07 rejects a zero amount', async () => {
		const accountId = await createAccount('100');
		const baseline = await rowCounts();
		const response = await api
			.post(depositsPath(accountId))
			.send({ amount: '0' });
		expectProblem(response, '002');
		await expectBalance(accountId, '100');
		expect(await rowCounts()).toEqual(baseline);
	});

	it.each([
		{},
		...[
			50,
			null,
			'',
			'-10',
			'+10',
			'01',
			'00',
			'10.5',
			'1e2',
			' 10',
			'10 ',
			'abc',
			aboveMax,
		].map((amount) => ({ amount })),
	])('W2-08 rejects invalid deposit body %j', async (body) => {
		const accountId = await createAccount('100');
		const baseline = await rowCounts();
		expectProblem(await api.post(depositsPath(accountId)).send(body), '002');
		await expectBalance(accountId, '100');
		expect(await rowCounts()).toEqual(baseline);
	});

	it('W2-09 records nothing for an unknown account', async () => {
		const path = depositsPath(unknownId);
		const baseline = await rowCounts();
		expectProblem(await api.post(path).send({ amount: '100' }), '005', path);
		expect(await rowCounts()).toEqual(baseline);
	});

	it.each(['abc', '01', '-1', '0', '1.5', aboveMax])(
		'W2-10 rejects malformed account id %s',
		async (id) => {
			const response = await api.post(depositsPath(id)).send({ amount: '10' });
			expectProblem(response, '002');
		},
	);

	it('W2-11 rejects malformed JSON', async () => {
		const accountId = await createAccount('100');
		const baseline = await rowCounts();
		const response = await api
			.post(depositsPath(accountId))
			.type('application/json')
			.send('{"amount":');
		expectProblem(response, '003');
		await expectBalance(accountId, '100');
		expect(await rowCounts()).toEqual(baseline);
	});

	it('W2-12 validates the body before looking up the account', async () => {
		const response = await api
			.post(depositsPath(unknownId))
			.send({ amount: '0' });
		expectProblem(response, '002');
	});

	it('W2-13 returns account not found for a MAX deposit to an unknown id', async () => {
		const response = await api
			.post(depositsPath(unknownId))
			.send({ amount: MAX });
		expectProblem(response, '005');
	});

	it('W2-14 leaves another account unchanged', async () => {
		const accountA = await createAccount('100');
		const accountB = await createAccount('200', 'B');
		const accountBId = BigInt(accountB);
		const deposits = (await depositsFor(accountBId)).length;
		const ledgerEntries = (await ledgerEntriesFor(accountBId)).length;
		await api.post(depositsPath(accountA)).send({ amount: '10' }).expect(201);
		await expectBalance(accountB, '200');
		expect(await depositsFor(accountBId)).toHaveLength(deposits);
		expect(await ledgerEntriesFor(accountBId)).toHaveLength(ledgerEntries);
		await assertInvariant();
	});
});
