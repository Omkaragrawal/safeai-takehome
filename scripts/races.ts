import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Fires concurrent requests at a running wallet on Postgres and checks the two
// races SQLite cannot show: opposite-direction transfers (deadlock) and parallel
// requests sharing one Idempotency-Key. Usage: npx tsx scripts/races.ts <baseUrl>

type Reply = { status: number; body: string };

const rounds = 3;

async function races(): Promise<void> {
	const [baseUrl] = process.argv.slice(2);
	assert(baseUrl, 'Usage: npx tsx scripts/races.ts <baseUrl>');

	async function send(
		method: string,
		path: string,
		{ body, key }: { body?: Record<string, string>; key?: string } = {},
	): Promise<Reply> {
		const headers = new Headers({ 'Content-Type': 'application/json' });
		if (key !== undefined) {
			headers.set('Idempotency-Key', key);
		}
		const response = await fetch(new URL(path, baseUrl), {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(30_000),
		});
		return { status: response.status, body: await response.text() };
	}

	function field(reply: Reply, key: string): string {
		const payload: unknown = JSON.parse(reply.body);
		assert(
			typeof payload === 'object' && payload !== null,
			'Expected a JSON object',
		);
		const value = (payload as Record<string, unknown>)[key];
		assert(typeof value === 'string', `Expected a string field named ${key}`);
		return value;
	}

	async function account(startingBalance: string): Promise<string> {
		const reply = await send('POST', '/accounts', {
			body: { name: 'race', startingBalance },
		});
		assert.equal(reply.status, 201, `Create account: ${reply.body}`);
		return field(reply, 'id');
	}

	async function balance(id: string): Promise<string> {
		const reply = await send('GET', `/accounts/${id}`);
		assert.equal(reply.status, 200, `Get account ${id}: ${reply.body}`);
		return field(reply, 'balance');
	}

	function statuses(replies: Reply[]): string {
		const counts = new Map<number, number>();
		for (const { status } of replies) {
			counts.set(status, (counts.get(status) ?? 0) + 1);
		}
		return JSON.stringify(Object.fromEntries(counts));
	}

	for (let round = 1; round <= rounds; round++) {
		// Each side has 1000 and sends at most 20 x 10, so every transfer must succeed.
		const x = await account('1000');
		const y = await account('1000');
		const opposite = await Promise.all(
			Array.from({ length: 40 }, (_, i) =>
				send('POST', '/transfers', {
					body:
						i % 2 === 0 ?
							{ fromAccountId: x, toAccountId: y, amount: '10' }
						:	{ fromAccountId: y, toAccountId: x, amount: '10' },
				}),
			),
		);
		assert(
			opposite.every(({ status }) => status === 201),
			`Round ${round}, opposite-direction transfers: statuses ${statuses(opposite)}`,
		);
		assert.equal(await balance(x), '1000', `Round ${round}: balance of x`);
		assert.equal(await balance(y), '1000', `Round ${round}: balance of y`);

		const from = await account('100');
		const to = await account('0');
		const key = `race-${randomUUID()}`;
		const sameKey = await Promise.all(
			Array.from({ length: 20 }, () =>
				send('POST', '/transfers', {
					body: { fromAccountId: from, toAccountId: to, amount: '10' },
					key,
				}),
			),
		);
		assert(
			sameKey.every(({ status }) => status === 201),
			`Round ${round}, same Idempotency-Key: statuses ${statuses(sameKey)}`,
		);
		assert(
			sameKey.every(({ body }) => body === sameKey[0]?.body),
			`Round ${round}, same Idempotency-Key: replies differ`,
		);
		assert.equal(await balance(from), '90', `Round ${round}: moved twice`);
		assert.equal(await balance(to), '10', `Round ${round}: moved twice`);
	}
	process.stdout.write(`Race checks passed (${rounds} rounds)\n`);
}

try {
	await races();
} catch (error) {
	const message = error instanceof Error ? error.message : String(error);
	console.error(`Race check failed: ${message}`);
	process.exitCode = 1;
}
