import assert from 'node:assert/strict';

const digits = /^\d+$/;
const transferPath = '/transfers';

function post(body: Record<string, string>, key?: string): RequestInit {
	const headers = new Headers({ 'Content-Type': 'application/json' });
	if (key !== undefined) {
		headers.set('Idempotency-Key', key);
	}
	return { method: 'POST', headers, body: JSON.stringify(body) };
}

function field(body: Buffer, key: string): string {
	const payload: unknown = JSON.parse(body.toString());
	assert(
		typeof payload === 'object' && payload !== null,
		'Expected a JSON object',
	);
	const value = (payload as Record<string, unknown>)[key];
	assert(typeof value === 'string', `Expected a string field named ${key}`);
	return value;
}

async function smoke(): Promise<void> {
	const [baseUrl, phase, aId, bId] = process.argv.slice(2);
	assert(
		baseUrl && (phase === 'write' || phase === 'read'),
		'Usage: npx tsx scripts/smoke.ts <baseUrl> write|read [aId bId]',
	);

	async function request(
		path: string,
		status: number,
		init?: RequestInit,
	): Promise<Buffer> {
		const response = await fetch(new URL(path, baseUrl), {
			...init,
			signal: AbortSignal.timeout(10_000),
		});
		assert.equal(
			response.status,
			status,
			`${init?.method ?? 'GET'} ${path}: expected HTTP ${status}, got ${response.status}`,
		);
		return Buffer.from(await response.arrayBuffer());
	}

	async function checkBalances(aId: string, bId: string): Promise<void> {
		for (const [id, expected] of [
			[aId, '950'],
			[bId, '300'],
		]) {
			const balance = field(await request(`/accounts/${id}`, 200), 'balance');
			assert.equal(
				balance,
				expected,
				`Account ${id}: expected balance ${expected}, got ${balance}`,
			);
		}
	}

	if (phase === 'read') {
		assert(
			aId && bId && digits.test(aId) && digits.test(bId),
			'Read requires two account IDs',
		);
		const expectedId = process.env.SMOKE_TRANSFER_ID;
		assert(
			expectedId && digits.test(expectedId),
			'Read requires SMOKE_TRANSFER_ID from write output',
		);
		await checkBalances(aId, bId);
		const replay = post(
			{ fromAccountId: aId, toAccountId: bId, amount: '300' },
			'smoke-1',
		);
		const id = field(await request(transferPath, 201, replay), 'id');
		assert.equal(
			id,
			expectedId,
			`Replay after restart: expected transfer ${expectedId}, got ${id}`,
		);
		return;
	}

	const source = field(
		await request(
			'/accounts',
			201,
			post({ name: 'A', startingBalance: '1000' }),
		),
		'id',
	);
	const destination = field(
		await request('/accounts', 201, post({ name: 'B' })),
		'id',
	);
	assert.match(source, digits, 'Expected account A to have a digit-string ID');
	assert.match(
		destination,
		digits,
		'Expected account B to have a digit-string ID',
	);
	await request(`/accounts/${source}/deposits`, 201, post({ amount: '250' }));

	const transfer = {
		fromAccountId: source,
		toAccountId: destination,
		amount: '300',
	};
	const keyedTransfer = post(transfer, 'smoke-1');
	const created = await request(transferPath, 201, keyedTransfer);
	const replay = await request(transferPath, 201, keyedTransfer);
	assert(
		created.equals(replay),
		'Replay body differs from the original transfer response',
	);
	const transferId = field(created, 'id');
	assert.match(transferId, digits, 'Expected a digit-string transfer ID');

	const refused = await request(
		transferPath,
		422,
		post({ ...transfer, amount: '5000' }),
	);
	assert.match(field(refused, 'code'), /-007$/, 'Expected insufficient funds');
	const missing = await request(
		'/accounts/999999999999999999/deposits',
		404,
		post({ amount: '250' }),
	);
	assert.match(field(missing, 'code'), /-005$/, 'Expected account not found');

	await checkBalances(source, destination);
	const ids = { aId: source, bId: destination, transferId };
	process.stdout.write(`${JSON.stringify(ids)}\n`);
}

try {
	await smoke();
} catch (error) {
	const message = error instanceof Error ? error.message : String(error);
	console.error(`Smoke test failed: ${message}`);
	process.exitCode = 1;
}
