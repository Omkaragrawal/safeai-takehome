import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough, type Readable } from 'node:stream';

import knex from 'knex';
import { expect, it } from 'vitest';

async function listeningPort(
	child: ChildProcessByStdio<null, Readable, Readable>,
	signal: AbortSignal,
): Promise<number> {
	const output = new PassThrough();
	child.stdout.pipe(output, { end: false });
	child.stderr.pipe(output, { end: false });
	const lines = createInterface({ input: output });
	const readPort = async (): Promise<number> => {
		for await (const line of lines) {
			const match = /\[server\] listening on port (\d+)$/.exec(line);
			if (match) {
				const port = Number(match[1]);
				if (port === 0) {
					throw new Error('Server logged port 0 instead of its bound port');
				}
				return port;
			}
		}
		throw new Error('Server output ended before announcing a port');
	};
	try {
		return await Promise.race([
			readPort(),
			once(child, 'exit', { signal }).then((): never => {
				throw new Error('Server exited before announcing a port');
			}),
		]);
	} finally {
		lines.close();
		child.stdout.unpipe(output).resume();
		child.stderr.unpipe(output).resume();
	}
}

// Windows terminates the child directly without running its SIGTERM handler.
it.runIf(process.platform !== 'win32')(
	'Q6-08 SIGTERM drains the server and preserves the account',
	async (): Promise<void> => {
		const directory = await mkdtemp(join(tmpdir(), 'wallet-shutdown-'));
		const filename = join(directory, 'wallet.sqlite3');
		try {
			const child = spawn(
				process.execPath,
				['--import', 'tsx', 'src/index.ts'],
				{
					stdio: ['ignore', 'pipe', 'pipe'],
					env: {
						...process.env,
						NODE_ENV: 'development',
						DB_CLIENT: 'sqlite',
						SQLITE_FILE: filename,
						PORT: '0',
					},
				},
			);
			const closed = new Promise<void>((done): void => {
				child.once('close', (): void => done());
			});
			try {
				const signal = AbortSignal.timeout(54_000);
				const port = await listeningPort(child, signal);
				const response = await fetch(`http://127.0.0.1:${port}/accounts`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: '{"name":"A"}',
					signal,
				});
				expect(response.status).toBe(201);
				const { id } = (await response.json()) as { id: string };
				child.kill('SIGTERM');
				const exit: unknown = await once(child, 'exit', {
					signal: AbortSignal.timeout(5_000),
				});
				expect(exit).toEqual([0, null]);

				const db = knex({
					client: 'better-sqlite3',
					connection: { filename },
					useNullAsDefault: true,
				});
				try {
					const account: unknown = await db('accounts')
						.whereRaw('id = ?', [id])
						.first('name');
					expect(account).toEqual({ name: 'A' });
				} finally {
					await db.destroy();
				}
			} finally {
				if (child.exitCode === null && child.signalCode === null) {
					child.kill('SIGKILL');
				}
				await closed;
			}
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	},
	60_000,
);
