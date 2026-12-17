import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import knex from 'knex';
import { expect, it, vi } from 'vitest';

import config from 'database/config';

import { withFileWallet } from '../helpers/fileWallet';
import { createAccount, expectProblem } from '../helpers/http';
import { expectQualityProblem, failOn } from '../helpers/quality';

it('Q6-05 a closed database returns server problems without unhandled rejections', async (): Promise<void> => {
	await withFileWallet(async (boot): Promise<void> => {
		const { api, db } = await boot();
		const id = await createAccount(api, 'A', '0');
		await db.destroy();
		const onRejection = vi.fn();
		process.on('unhandledRejection', onRejection);
		try {
			const path = `/accounts/${id}`;
			const read = await api.get(path);
			const write = await api.post('/accounts').send({ name: 'B' });
			await setImmediate();
			expectQualityProblem(read, '000', path);
			expectQualityProblem(write, '000', '/accounts');
			expect(onRejection).not.toHaveBeenCalled();
		} finally {
			process.removeListener('unhandledRejection', onRejection);
		}
	});
});

it('Q6-06 failed keys are reusable across a restart and persisted writes keep distinct ids', async (): Promise<void> => {
	await withFileWallet(async (boot): Promise<void> => {
		const first = await boot();
		const fromAccountId = await createAccount(first.api, 'A', '100');
		const toAccountId = await createAccount(first.api, 'B', '0');
		const depositPath = `/accounts/${fromAccountId}/deposits`;
		const transferPath = '/transfers';
		const transferBody = { fromAccountId, toAccountId, amount: '20' };
		const transfer = (
			wallet: typeof first,
			key: string,
			body = transferBody,
		): ReturnType<typeof first.api.post> =>
			wallet.api.post(transferPath).set('Idempotency-Key', key).send(body);

		await transfer(first, 'k-400', { ...transferBody, amount: '0' }).expect(
			400,
		);
		await transfer(first, 'k-same', {
			...transferBody,
			toAccountId: fromAccountId,
		}).expect(400);
		const drop = await failOn(first.db, 'transfers');
		try {
			await transfer(first, 'k-500').expect(500);
		} finally {
			await drop();
		}
		await first.api
			.post(depositPath)
			.set('Idempotency-Key', 'durable')
			.send({ amount: '3' })
			.expect(201);

		const ids: string[] = [];
		const writeBatch = async (wallet: typeof first): Promise<void> => {
			for (let index = 0; index < 10; index++) {
				ids.push(await createAccount(wallet.api, 'Batch', '0'));
				const deposit = await wallet.api
					.post(depositPath)
					.send({ amount: '1' })
					.expect(201);
				ids.push((deposit.body as { id: string }).id);
				const move = await wallet.api
					.post(transferPath)
					.send({ ...transferBody, amount: '1' })
					.expect(201);
				ids.push((move.body as { id: string }).id);
			}
		};
		await writeBatch(first);

		const restarted = await boot();
		const retriedIds = [];
		for (const key of ['k-400', 'k-same', 'k-500']) {
			const response = await transfer(restarted, key).expect(201);
			retriedIds.push((response.body as { id: string }).id);
		}
		expect(new Set(retriedIds).size).toBe(3);
		expectProblem(
			await restarted.api
				.post(depositPath)
				.set('Idempotency-Key', 'durable')
				.send({ amount: '4' }),
			'009',
			depositPath,
		);
		await writeBatch(restarted);
		expect(new Set(ids).size).toBe(60);
		await restarted.invariant.assertInvariant();
	});
});

it('Q6-07 corrupt and missing storage reject migration without falling back', async (): Promise<void> => {
	const directory = await mkdtemp(join(tmpdir(), 'wallet-broken-'));
	try {
		const corrupt = join(directory, 'wallet.sqlite3');
		const hash = async (): Promise<string> =>
			createHash('sha256')
				.update(await readFile(corrupt))
				.digest('hex');
		await writeFile(corrupt, Buffer.alloc(4_096, 'x'));
		const before = await hash();
		const corruptDb = knex({ ...config, connection: { filename: corrupt } });
		try {
			await expect(corruptDb.migrate.latest()).rejects.toMatchObject({
				code: 'SQLITE_NOTADB',
			});
			expect(await hash()).toBe(before);
		} finally {
			await corruptDb.destroy();
		}

		const missing = join(directory, 'missing', 'wallet.sqlite3');
		const missingDb = knex({ ...config, connection: { filename: missing } });
		try {
			await expect(missingDb.migrate.latest()).rejects.toThrow(
				/open database/i,
			);
		} finally {
			await missingDb.destroy();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
