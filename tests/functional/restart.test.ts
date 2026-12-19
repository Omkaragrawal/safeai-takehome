import type { Response, Test } from 'supertest';
import { expect, it } from 'vitest';

import { withFileWallet } from '../helpers/fileWallet';
import { balanceOf, createAccount, expectProblem } from '../helpers/http';
import { expectReplay } from '../helpers/quality';

it('Q3-06 replays the keyed journey after restarting', async (): Promise<void> => {
	await withFileWallet(async (boot): Promise<void> => {
		const first = await boot();
		const { MAX } = first.invariant;
		const a = await createAccount(first.api, 'A', '1000');
		const b = await createAccount(first.api, 'B', '0');
		let api = first.api;
		const post = (path: string, body: object, key: string): Test =>
			api.post(path).set('Idempotency-Key', key).send(body);
		const send = [
			(): Test =>
				post('/accounts', { name: 'C', startingBalance: MAX }, 'k-acc'),
			(): Test => post(`/accounts/${a}/deposits`, { amount: '500' }, 'k-dep'),
			(): Test =>
				post(
					'/transfers',
					{ fromAccountId: a, toAccountId: b, amount: '1200' },
					'k-tr1',
				),
			(): Test =>
				post(
					'/transfers',
					{ fromAccountId: a, toAccountId: b, amount: '400' },
					'k-tr2',
				),
		];
		const originals: Response[] = [];
		for (const request of send.slice(0, 3)) {
			originals.push(await request().expect(201));
		}
		const c = (originals[0].body as { id: string }).id;
		const cDeposits = `/accounts/${c}/deposits`;
		const missingDeposits = '/accounts/999999999999999999/deposits';
		send.push(
			(): Test => post(cDeposits, { amount: '1' }, 'k-max'),
			(): Test => post(missingDeposits, { amount: '1' }, 'k-404'),
		);
		const refusals = [
			['007', '/transfers'],
			['008', cDeposits],
			['005', missingDeposits],
		] as const;
		for (const [index, [suffix, path]] of refusals.entries()) {
			const response = await send[index + 3]();
			expectProblem(response, suffix, path);
			originals.push(response);
		}

		const restarted = await boot();
		api = restarted.api;
		await api
			.post('/transfers')
			.send({ fromAccountId: a, toAccountId: b, amount: '10' })
			.expect(201);
		for (const [index, original] of originals.entries()) {
			expectReplay(await send[index](), original);
		}
		const aDeposits = `/accounts/${a}/deposits`;
		expectProblem(
			await post(aDeposits, { amount: '4' }, 'k-dep'),
			'009',
			aDeposits,
		);
		expect(await balanceOf(api, a)).toBe('290');
		expect(await balanceOf(api, b)).toBe('1210');
		expect(await balanceOf(api, c)).toBe(MAX);
		await restarted.invariant.assertInvariant();
	});
});
