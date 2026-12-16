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
import { balanceOf, createAccount, expectProblem } from '../helpers/http';
import { assertInvariant, countRows, MAX } from '../helpers/invariant';

describe('Concurrent requests', (): void => {
	const api = request(createApp());
	const transfersPath = '/transfers';
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterEach(assertInvariant);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	async function createAccounts(...balances: string[]): Promise<string[]> {
		const ids: string[] = [];
		for (const [index, balance] of balances.entries()) {
			ids.push(await createAccount(api, `Account ${index + 1}`, balance));
		}
		return ids;
	}

	function transfer(
		fromAccountId: string,
		toAccountId: string,
		amount: string,
	): Test {
		return api.post(transfersPath).send({ fromAccountId, toAccountId, amount });
	}

	async function race({
		transfers = [],
		deposits = [],
		reads = [],
	}: {
		transfers?: Test[];
		deposits?: Test[];
		reads?: Test[];
	}): Promise<Response[]> {
		const transfersBefore = await countRows('transfers');
		const depositsBefore = await countRows('deposits');
		const replies = await Promise.all([...transfers, ...deposits, ...reads]);
		for (const reply of replies) {
			expect(reply.status).toBeLessThan(500);
		}
		const distinctCreated = (responses: Response[]): bigint =>
			BigInt(
				new Set(
					responses
						.filter((reply) => reply.status === 201)
						.map((reply) => reply.text),
				).size,
			);
		expect((await countRows('transfers')) - transfersBefore).toBe(
			distinctCreated(replies.slice(0, transfers.length)),
		);
		expect((await countRows('deposits')) - depositsBefore).toBe(
			distinctCreated(
				replies.slice(transfers.length, transfers.length + deposits.length),
			),
		);
		return replies;
	}

	function countCreated(
		replies: Response[],
		suffix: '007' | '008' | '009',
		path = transfersPath,
	): number {
		let created = 0;
		for (const reply of replies) {
			if (reply.status === 201) {
				created++;
			} else {
				expectProblem(reply, suffix, path);
			}
		}
		return created;
	}

	it('W5-01 racing withdrawals cannot overdraw', async (): Promise<void> => {
		const [a, b] = await createAccounts('1000', '0');
		const replies = await race({
			transfers: Array.from({ length: 50 }, () => transfer(a, b, '100')),
		});
		expect(countCreated(replies, '007')).toBe(10);
		expect(await balanceOf(api, a)).toBe('0');
		expect(await balanceOf(api, b)).toBe('1000');
		expect(await countRows('transfers')).toBe(BigInt(10));
	});

	it('W5-02 only one full drain wins', async (): Promise<void> => {
		const [a, b, c] = await createAccounts('100', '0', '0');
		const replies = await race({
			transfers: [transfer(a, b, '100'), transfer(a, c, '100')],
		});
		expect(countCreated(replies, '007')).toBe(1);
		expect(await balanceOf(api, a)).toBe('0');
		expect(
			BigInt(await balanceOf(api, b)) + BigInt(await balanceOf(api, c)),
		).toBe(BigInt(100));
	});

	it('W5-03 random transfers keep the total', async (): Promise<void> => {
		const accounts = await createAccounts(
			'1000',
			'1000',
			'1000',
			'1000',
			'1000',
		);
		let seed = 503;
		const random = (): number => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return seed / 2 ** 32;
		};
		const replies = await race({
			transfers: Array.from({ length: 200 }, (): Test => {
				const from = Math.floor(random() * accounts.length);
				const to =
					(from + 1 + Math.floor(random() * (accounts.length - 1))) %
					accounts.length;
				return transfer(
					accounts[from],
					accounts[to],
					String(1 + Math.floor(random() * 300)),
				);
			}),
		});
		countCreated(replies, '007');
		let total = BigInt(0);
		for (const id of accounts) {
			const balance = BigInt(await balanceOf(api, id));
			expect(balance).toBeGreaterThanOrEqual(BigInt(0));
			total += balance;
		}
		expect(total).toBe(BigInt(5000));
	}, 30_000);

	it('W5-04 transfers in both directions preserve the total', async (): Promise<void> => {
		const [a, b] = await createAccounts('1000', '1000');
		const replies = await race({
			transfers: Array.from({ length: 10 }).flatMap(() => [
				transfer(a, b, '100'),
				transfer(b, a, '100'),
			]),
		});
		countCreated(replies, '007');
		expect(
			BigInt(await balanceOf(api, a)) + BigInt(await balanceOf(api, b)),
		).toBe(BigInt(2000));
	});

	it('W5-05 racing deposits all land', async (): Promise<void> => {
		const [a] = await createAccounts('0');
		const replies = await race({
			deposits: Array.from({ length: 100 }, () =>
				api.post(`/accounts/${a}/deposits`).send({ amount: '1' }),
			),
		});
		for (const reply of replies) {
			expect(reply.status).toBe(201);
		}
		expect(
			new Set(replies.map((reply) => (reply.body as { id: string }).id)).size,
		).toBe(100);
		expect(await balanceOf(api, a)).toBe('100');
	}, 30_000);

	it('W5-06 racing deposits respect MAX', async (): Promise<void> => {
		const [a] = await createAccounts((BigInt(MAX) - BigInt(7)).toString());
		const path = `/accounts/${a}/deposits`;
		const replies = await race({
			deposits: Array.from({ length: 5 }, () =>
				api.post(path).send({ amount: '5' }),
			),
		});
		expect(countCreated(replies, '008', path)).toBe(1);
		expect(await balanceOf(api, a)).toBe((BigInt(MAX) - BigInt(2)).toString());
	});

	it('W5-07 concurrent identical requests replay one transfer', async (): Promise<void> => {
		const [a, b] = await createAccounts('500', '0');
		const replies = await race({
			transfers: Array.from({ length: 20 }, () =>
				transfer(a, b, '100').set('Idempotency-Key', 'w5-07'),
			),
		});
		for (const reply of replies) {
			expect(reply.status).toBe(201);
			expect(reply.text).toBe(replies[0].text);
		}
		expect(await countRows('transfers')).toBe(BigInt(1));
		expect(await balanceOf(api, a)).toBe('400');
		expect(await balanceOf(api, b)).toBe('100');
	});

	it('W5-08 concurrent different bodies cannot share a key', async (): Promise<void> => {
		const [a, b] = await createAccounts('500', '0');
		const replies = await race({
			transfers: [
				transfer(a, b, '100').set('Idempotency-Key', 'w5-08'),
				transfer(a, b, '200').set('Idempotency-Key', 'w5-08'),
			],
		});
		expect(countCreated(replies, '009')).toBe(1);
		expect(await countRows('transfers')).toBe(BigInt(1));
	});

	it('W5-09 concurrent reads see valid balances', async (): Promise<void> => {
		const [a, b] = await createAccounts('1000', '0');
		const transfers = Array.from({ length: 10 }, () => transfer(a, b, '50'));
		const reads = Array.from({ length: 30 }).flatMap(() => [
			api.get(`/accounts/${a}`),
			api.get(`/accounts/${b}`),
		]);
		const replies = await race({ transfers, reads });
		for (const [index, reply] of replies.slice(transfers.length).entries()) {
			expect(reply.status).toBe(200);
			if (index % 2 === 0) {
				const { balance } = reply.body as { balance: string };
				expect(balance).toMatch(/^\d+$/);
				const amount = BigInt(balance);
				expect(amount).toBeGreaterThanOrEqual(BigInt(0));
				expect(amount).toBeLessThanOrEqual(BigInt(1000));
				expect(amount % BigInt(50)).toBe(BigInt(0));
			}
		}
		expect(await balanceOf(api, a)).toBe('500');
		expect(await balanceOf(api, b)).toBe('500');
	});

	it('W5-10 a deposit and transfer both reach one account', async (): Promise<void> => {
		const [a, b] = await createAccounts('100', '0');
		const [sent, deposited] = await race({
			transfers: [transfer(a, b, '40')],
			deposits: [api.post(`/accounts/${b}/deposits`).send({ amount: '60' })],
		});
		expect(sent.status).toBe(201);
		expect(deposited.status).toBe(201);
		expect(await balanceOf(api, a)).toBe('60');
		expect(await balanceOf(api, b)).toBe('100');
	});
});
