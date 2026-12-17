import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';

import request from 'supertest';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';
import { accountRepository } from 'repositories/accountRepository';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { balanceOf, createAccount } from '../helpers/http';
import { assertInvariant, countRows } from '../helpers/invariant';
import {
	expectQualityProblem,
	failOn,
	rawRequest,
	walletSnapshot,
} from '../helpers/quality';

describe('request recovery', (): void => {
	const app = createApp();
	const api = request(app);

	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	it('Q6-01 a failed read returns a sanitized problem and the next read works', async (): Promise<void> => {
		const id = await createAccount(api, 'A', '500');
		const path = `/accounts/${id}`;
		const find = vi
			.spyOn(accountRepository, 'findById')
			.mockRejectedValueOnce(new Error('SELECT QA_SQL /srv/qa.ts'));
		try {
			const response = await api.get(path);
			expectQualityProblem(response, '000', path);
			expect(Object.keys(response.body as object).sort()).toEqual([
				'code',
				'instance',
				'status',
				'title',
				'type',
			]);
			expect(await balanceOf(api, id)).toBe('500');
		} finally {
			find.mockRestore();
		}
	});

	it('Q6-02 a keyed write that hit a 500 can be retried and replayed', async (): Promise<void> => {
		const id = await createAccount(api, 'A', '5');
		const path = `/accounts/${id}/deposits`;
		const deposit = (): ReturnType<typeof api.post> =>
			api.post(path).set('Idempotency-Key', 'retry').send({ amount: '2' });
		const before = await walletSnapshot(db);
		const drop = await failOn(db, 'ledger_entries');
		try {
			for (let attempt = 0; attempt < 2; attempt++) {
				expectQualityProblem(await deposit(), '000', path);
				expect(await balanceOf(api, id)).toBe('5');
				expect(await walletSnapshot(db)).toEqual(before);
			}
		} finally {
			await drop();
		}

		const original = await deposit().expect(201);
		expect(original.body).toMatchObject({ balance: '7' });
		const replay = await deposit().expect(201);
		expect(replay.text).toBe(original.text);
		// The starting balance already created one deposit and ledger entry.
		expect(await countRows('deposits')).toBe(BigInt(2));
		expect(await countRows('ledger_entries')).toBe(BigInt(2));
		expect(await countRows('idempotency_keys')).toBe(BigInt(1));
		await assertInvariant();
	});

	it('Q6-03 repeated failures leave the single connection usable', async (): Promise<void> => {
		const fromAccountId = await createAccount(api, 'A', '100');
		const toAccountId = await createAccount(api, 'B', '0');
		const body = { fromAccountId, toAccountId, amount: '1' };
		const drop = await failOn(db, 'transfers');
		try {
			for (let attempt = 0; attempt < 20; attempt++) {
				const transfer = api.post('/transfers').send(body);
				if (attempt < 10) {
					transfer.set('Idempotency-Key', `fail-${attempt}`);
				}
				expectQualityProblem(await transfer, '000', '/transfers');
			}
		} finally {
			await drop();
		}

		const started = performance.now();
		await api.post('/transfers').send(body).expect(201);
		expect(performance.now() - started).toBeLessThanOrEqual(5_000);
		await db.raw('select 1');
		await assertInvariant();
	});

	it('Q6-04 an aborted body leaves the key available and is not logged as a fault', async (): Promise<void> => {
		const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
		const server = app.listen(0);
		try {
			await once(server, 'listening');
			const address = server.address();
			if (address === null || typeof address === 'string') {
				throw new Error('Expected a listening TCP server');
			}
			const client = httpRequest({
				hostname: '127.0.0.1',
				port: address.port,
				method: 'POST',
				path: '/accounts',
				headers: {
					'Content-Length': '1000',
					'Content-Type': 'application/json',
					'Idempotency-Key': 'abort-1',
				},
			});
			try {
				await new Promise<void>((resolve, reject): void => {
					client.once('error', reject);
					server.once('request', (incoming): void => {
						// Wait until the parser has received the partial body before aborting.
						incoming.once('aborted', resolve);
						incoming.once('data', (): void => {
							client.removeListener('error', reject);
							client.once('error', (): void => {});
							client.destroy();
						});
					});
					client.write('{"name":"A');
				});
			} finally {
				client.destroy();
			}

			expect(log).not.toHaveBeenCalled();
			const response = await rawRequest(server, '/accounts', {
				headers: { 'Idempotency-Key': 'abort-1' },
				json: '{"name":"B"}',
			});
			expect(response.status).toBe(201);
			expect(response.body).toMatchObject({ name: 'B' });
			expect(await countRows('accounts')).toBe(BigInt(1));
		} finally {
			log.mockRestore();
			const close = promisify(server.close.bind(server));
			await close();
		}
	});
});
