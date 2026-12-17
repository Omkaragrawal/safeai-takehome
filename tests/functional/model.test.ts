import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from 'app';
import { db } from 'database/index';

import { migrateOnce, resetDatabase } from '../helpers/database';
import { createAccount } from '../helpers/http';
import { assertInvariant, countRows, MAX } from '../helpers/invariant';
import { expectQualityProblem, expectReplay } from '../helpers/quality';

type Operation =
	| { kind: 'create'; name: string; startingBalance?: string }
	| { kind: 'deposit'; id: string; amount: string }
	| { kind: 'transfer'; from: string; to: string; amount: string }
	| { kind: 'invalid'; suffix: '002' | '003'; body: object | string };

type Outcome =
	| { status: 201 }
	| { status: 400; suffix: '002' | '003' | '006' }
	| { status: 404; suffix: '005' }
	| { status: 422; suffix: '007' | '008' | '009' };

const missing = '999999999999999999';

function mulberry32(seed: number): () => number {
	return (): number => {
		seed = (seed + 0x6d2b79f5) | 0;
		let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

function wire(operation: Operation): { path: string; body: object | string } {
	switch (operation.kind) {
		case 'create': {
			const { name, startingBalance } = operation;
			return { path: '/accounts', body: { name, startingBalance } };
		}
		case 'deposit':
			return {
				path: `/accounts/${operation.id}/deposits`,
				body: { amount: operation.amount },
			};
		case 'transfer':
			return {
				path: '/transfers',
				body: {
					fromAccountId: operation.from,
					toAccountId: operation.to,
					amount: operation.amount,
				},
			};
		case 'invalid':
			return { path: '/accounts', body: operation.body };
	}
}

function applyOperation(
	operation: Operation,
	balances: Map<string, bigint>,
	previous?: { fingerprint: string; outcome: Outcome },
): { outcome: Outcome; fingerprint?: string; replay?: true } {
	if (operation.kind === 'invalid') {
		return { outcome: { status: 400, suffix: operation.suffix } };
	}
	if (operation.kind === 'transfer' && operation.from === operation.to) {
		return { outcome: { status: 400, suffix: '006' } };
	}

	const validated =
		operation.kind === 'create' ?
			wire({
				...operation,
				name: operation.name.trim(),
				startingBalance: operation.startingBalance ?? '0',
			})
		:	wire(operation);
	const fingerprint = JSON.stringify(validated);
	if (previous !== undefined) {
		return previous.fingerprint === fingerprint ?
				{ outcome: previous.outcome, replay: true }
			:	{ outcome: { status: 422, suffix: '009' } };
	}
	if (operation.kind === 'create') {
		return { outcome: { status: 201 }, fingerprint };
	}

	const amount = BigInt(operation.amount);
	const to = operation.kind === 'deposit' ? operation.id : operation.to;
	const credit = balances.get(to);
	const debit =
		operation.kind === 'transfer' ? balances.get(operation.from) : BigInt(0);
	if (debit === undefined || credit === undefined) {
		return { outcome: { status: 404, suffix: '005' }, fingerprint };
	}
	if (operation.kind === 'transfer' && debit < amount) {
		return { outcome: { status: 422, suffix: '007' }, fingerprint };
	}
	if (credit + amount > BigInt(MAX)) {
		return { outcome: { status: 422, suffix: '008' }, fingerprint };
	}
	if (operation.kind === 'transfer') {
		balances.set(operation.from, debit - amount);
	}
	balances.set(to, credit + amount);
	return { outcome: { status: 201 }, fingerprint };
}

describe('Seeded wallet model', (): void => {
	const api = request(createApp());
	beforeAll(migrateOnce);
	beforeEach(resetDatabase);
	afterAll(async (): Promise<void> => {
		await db.destroy();
	});

	it('Q3-05 checks 400 seeded operations against the model', async (): Promise<void> => {
		const random = mulberry32(20261216);
		const balances = new Map<string, bigint>();
		for (const [name, balance] of [
			['A', '100'],
			['B', '0'],
			['C', MAX],
		]) {
			balances.set(await createAccount(api, name, balance), BigInt(balance));
		}
		const stored = new Map<
			string,
			{
				fingerprint: string;
				outcome: Outcome;
				operation: Operation;
				response: Response;
			}
		>();
		const ids = [...balances.keys()];
		const invalid: Operation[] = [
			{ kind: 'invalid', suffix: '002', body: { name: '' } },
			{ kind: 'invalid', suffix: '003', body: '{"name":' },
			{ kind: 'transfer', from: ids[0], to: ids[0], amount: '1' },
		];

		for (let step = 0; step < 400; step++) {
			const roll = random();
			const known = [...balances.keys()];
			const choose = (options: string[]): string =>
				options[Math.floor(random() * options.length)];
			if (roll >= 0.6 && roll < 0.75) {
				const id = choose(known);
				const response = await api.get(`/accounts/${id}`).expect(200);
				expect(response.body).toMatchObject({
					balance: balances.get(id)?.toString(),
				});
			} else {
				const account = (): string =>
					random() < 0.1 ? missing : choose(known);
				const amount =
					random() < 0.1 ? MAX : String(1 + Math.floor(random() * 250));
				let operation: Operation;
				if (roll < 0.35) {
					const from = account();
					operation = {
						kind: 'transfer',
						from,
						to: choose(
							[...known, missing].filter((id): boolean => id !== from),
						),
						amount,
					};
				} else if (roll < 0.6) {
					operation = { kind: 'deposit', id: account(), amount };
				} else if (roll < 0.85) {
					operation = {
						kind: 'create',
						name: `  Account ${step}  `,
						startingBalance: random() < 0.5 ? amount : undefined,
					};
				} else {
					operation = invalid[Math.floor(random() * invalid.length)];
				}

				const key =
					random() < 0.3 ? `model-${Math.floor(random() * 40)}` : undefined;
				const previous = key === undefined ? undefined : stored.get(key);
				if (
					roll < 0.85 &&
					previous?.operation.kind === operation.kind &&
					random() < 0.5
				) {
					operation = previous.operation;
				}
				const { outcome, fingerprint, replay } = applyOperation(
					operation,
					balances,
					previous,
				);
				const { path, body } = wire(operation);
				const post = api.post(path).type('application/json').send(body);
				if (key !== undefined) {
					post.set('Idempotency-Key', key);
				}
				const response = await post;
				expect(response.status, `step ${step}: POST ${path}`).toBe(
					outcome.status,
				);
				if (outcome.status !== 201) {
					expectQualityProblem(response, outcome.suffix, path);
				}
				if (replay && previous !== undefined) {
					expectReplay(response, previous.response);
				} else if (outcome.status === 201 && operation.kind === 'create') {
					const { id } = response.body as { id: string };
					balances.set(id, BigInt(operation.startingBalance ?? '0'));
				}
				if (key !== undefined && fingerprint !== undefined) {
					stored.set(key, { fingerprint, outcome, operation, response });
				}
			}

			const rows = await db('accounts').select<
				{ id: string; balance: string }[]
			>(
				db.raw('CAST(id AS TEXT) AS id'),
				db.raw('CAST(balance AS TEXT) AS balance'),
			);
			expect(
				new Map(
					rows.map((row): [string, bigint] => [row.id, BigInt(row.balance)]),
				),
				`balances after step ${step}`,
			).toEqual(balances);
		}
		await assertInvariant();
		expect(await countRows('ledger_entries')).toBe(
			(await countRows('deposits')) +
				BigInt(2) * (await countRows('transfers')),
		);
	}, 60_000);
});
