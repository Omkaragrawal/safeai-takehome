import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { expectProblem } from '../helpers/http';
import { assertInvariant, countRows } from '../helpers/invariant';

const api = request(createApp());

beforeAll(migrateOnce);
beforeEach(resetDatabase);
afterEach(assertInvariant);
afterAll(async (): Promise<void> => {
	await db.destroy();
});

it('Q1-05 distinguishes idempotency fingerprints for joined inputs', async (): Promise<void> => {
	const accounts = '/accounts';
	const key = 'Idempotency-Key';
	await api
		.post(accounts)
		.set(key, 'fp-1')
		.send({ name: 'A1', startingBalance: '0' })
		.expect(201);
	expectProblem(
		await api
			.post(accounts)
			.set(key, 'fp-1')
			.send({ name: 'A', startingBalance: '10' }),
		'009',
		accounts,
	);
	expect(await countRows('accounts')).toBe(BigInt(1));

	await api.post(accounts).set(key, 'fp-2').send({ name: 'a","b' }).expect(201);
	expectProblem(
		await api.post(accounts).set(key, 'fp-2').send({ name: 'a' }),
		'009',
		accounts,
	);

	const firstDeposit = '/accounts/12/deposits';
	const secondDeposit = '/accounts/1/deposits';
	expectProblem(
		await api.post(firstDeposit).set(key, 'fp-3').send({ amount: '1' }),
		'005',
		firstDeposit,
	);
	expectProblem(
		await api.post(secondDeposit).set(key, 'fp-3').send({ amount: '21' }),
		'009',
		secondDeposit,
	);
});
