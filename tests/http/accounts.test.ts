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
const aboveMax = '9223372036854775808';
const json = /^application\/json(?:\s*;|$)/i;

function expectProblem(
	response: Response,
	suffix: '002' | '003' | '005',
	instance?: string,
): void {
	const status = suffix === '005' ? 404 : 400;
	expect(response.status).toBe(status);
	expect(response.headers['content-type']).toMatch(
		/^application\/problem\+json(?:\s*;|$)/i,
	);
	expect(response.body).toMatchObject({
		type: 'about:blank',
		title: status === 404 ? 'Not Found' : 'Bad Request',
		status,
	});
	expect((response.body as { code: string }).code).toMatch(
		new RegExp(`^WL-\\d{4}-\\d{4}-\\d{4}-${suffix}$`),
	);
	if (instance !== undefined) {
		expect(response.body).toHaveProperty('instance', instance);
	}
}

describe('Accounts', () => {
	const api = request(createApp());

	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterAll(async () => {
		await db.destroy();
	});

	it('W1-01 creates an account with a name and zero balance', async () => {
		const response = await api.post(accountsPath).send({ name: 'Priya' });
		expect(response.status).toBe(201);
		const { id } = response.body as { id: string };
		expect(id).toMatch(/^[1-9][0-9]*$/);
		expect(BigInt(id)).toBeLessThanOrEqual(BigInt(MAX));
		expect(response.body).toEqual({ id, name: 'Priya', balance: '0' });
		expect(await countRows('deposits')).toBe(BigInt(0));
		expect(await countRows('ledger_entries')).toBe(BigInt(0));
	});

	it('W1-02 trims the name', async () => {
		const response = await api.post(accountsPath).send({ name: '  Priya  ' });
		expect(response.status).toBe(201);
		expect(response.body).toMatchObject({ name: 'Priya' });
	});

	it('W1-03 records the starting balance as a deposit', async () => {
		const response = await api
			.post(accountsPath)
			.send({ name: 'A', startingBalance: '10050' });
		expect(response.status).toBe(201);
		expect(response.body).toMatchObject({ balance: '10050' });
		const { id } = response.body as { id: string };
		const accountId = BigInt(id);
		expect(await countRows('deposits')).toBe(BigInt(1));
		expect(await countRows('ledger_entries')).toBe(BigInt(1));
		expect((await depositsFor(accountId)).map((row) => row.amount)).toEqual([
			BigInt('10050'),
		]);
		expect(
			(await ledgerEntriesFor(accountId)).map((row) => row.amount),
		).toEqual([BigInt('10050')]);
		await assertInvariant();
	});

	it('W1-04 records no deposit or ledger entry for a zero starting balance', async () => {
		const response = await api
			.post(accountsPath)
			.send({ name: 'A', startingBalance: '0' });
		expect(response.status).toBe(201);
		expect(response.body).toMatchObject({ balance: '0' });
		expect(await countRows('deposits')).toBe(BigInt(0));
		expect(await countRows('ledger_entries')).toBe(BigInt(0));
	});

	it('W1-05 accepts the maximum starting balance', async () => {
		const response = await api
			.post(accountsPath)
			.send({ name: 'A', startingBalance: MAX });
		expect(response.status).toBe(201);
		expect(response.body).toMatchObject({ balance: MAX });
		expect(await countRows('deposits')).toBe(BigInt(1));
		expect(await countRows('ledger_entries')).toBe(BigInt(1));
		await assertInvariant();
	});

	it('W1-06 reads a created account', async () => {
		const created = await api
			.post(accountsPath)
			.send({ name: 'A', startingBalance: '700' })
			.expect(201);
		const { id } = created.body as { id: string };
		const response = await api.get(`${accountsPath}/${id}`);
		expect(response.status).toBe(200);
		expect(response.body).toEqual({ id, name: 'A', balance: '700' });
		await assertInvariant();
	});

	it('W1-07 reads a balance above MAX_SAFE_INTEGER exactly', async () => {
		const startingBalance = '9007199254740993';
		const created = await api
			.post(accountsPath)
			.send({ name: 'A', startingBalance })
			.expect(201);
		const { id } = created.body as { id: string };
		const response = await api.get(`${accountsPath}/${id}`);
		expect(response.status).toBe(200);
		expect(response.body).toMatchObject({ balance: startingBalance });
		await assertInvariant();
	});

	it('W1-08 creates distinct accounts for the same name', async () => {
		const first = await api
			.post(accountsPath)
			.send({ name: 'Priya' })
			.expect(201);
		const second = await api
			.post(accountsPath)
			.send({ name: 'Priya' })
			.expect(201);
		expect(first.body).toHaveProperty('id');
		expect(second.body).toHaveProperty('id');
		expect((first.body as { id: string }).id).not.toBe(
			(second.body as { id: string }).id,
		);
	});

	it('W1-09 ignores a client-supplied balance', async () => {
		const response = await api
			.post(accountsPath)
			.send({ name: 'A', balance: '999' });
		expect(response.status).toBe(201);
		expect(response.body).toMatchObject({ balance: '0' });
	});

	it('W1-10 rejects a missing name without creating an account', async () => {
		const response = await api.post(accountsPath).send({});
		expectProblem(response, '002', accountsPath);
		expect(await countRows('accounts')).toBe(BigInt(0));
	});

	it.each(['', '   '])('W1-11 rejects blank name %j', async (name) => {
		expectProblem(await api.post(accountsPath).send({ name }), '002');
	});

	it('W1-12 enforces the name length limit after trimming', async () => {
		const name = 'A'.repeat(100);
		const accepted = await api.post(accountsPath).send({ name: ` ${name} ` });
		expect(accepted.status).toBe(201);
		expect(accepted.body).toMatchObject({ name });
		expectProblem(
			await api.post(accountsPath).send({ name: `${name}A` }),
			'002',
		);
	});

	it.each([42, null, true, [], {}].map((name) => ({ name })))(
		'W1-13 rejects non-string name $name',
		async (body) => {
			expectProblem(await api.post(accountsPath).send(body), '002');
		},
	);

	it.each(
		[
			100,
			0,
			null,
			true,
			{},
			[],
			'',
			'-1',
			'+10',
			'1.5',
			'1e3',
			'abc',
			' 5',
			'5 ',
			'007',
			'00',
			aboveMax,
		].map((startingBalance) => ({ startingBalance })),
	)(
		'W1-14 rejects invalid starting balance $startingBalance without creating an account',
		async ({ startingBalance }) => {
			const response = await api
				.post(accountsPath)
				.send({ name: 'A', startingBalance });
			expectProblem(response, '002');
			expect(await countRows('accounts')).toBe(BigInt(0));
		},
	);

	it('W1-15 rejects an array body', async () => {
		expectProblem(await api.post(accountsPath).send([]), '002');
	});

	it.each(['"x"', '123', 'null', '{"name":'])(
		'W1-16 rejects primitive or malformed JSON %s',
		async (rawJson) => {
			const response = await api
				.post(accountsPath)
				.type('application/json')
				.send(rawJson);
			expectProblem(response, '003');
		},
	);

	it.each(['999999999999999999', MAX])(
		'W1-17 rejects unknown account %s',
		async (id) => {
			const path = `${accountsPath}/${id}`;
			expectProblem(await api.get(path), '005', path);
		},
	);

	it.each(['abc', '-1', '1.5', '0123', '0', aboveMax])(
		'W1-18 rejects malformed account id %s',
		async (id) => {
			expectProblem(await api.get(`${accountsPath}/${id}`), '002');
		},
	);

	it('W1-19 returns JSON for successful creation and reads', async () => {
		const created = await api
			.post(accountsPath)
			.send({ name: 'A' })
			.expect(201);
		expect(created.headers['content-type']).toMatch(json);
		const { id } = created.body as { id: string };
		const read = await api.get(`${accountsPath}/${id}`).expect(200);
		expect(read.headers['content-type']).toMatch(json);
	});
});
