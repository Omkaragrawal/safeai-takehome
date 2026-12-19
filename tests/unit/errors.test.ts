import { expect, it } from 'vitest';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import {
	accountControllerCodes,
	accountRepositoryCodes,
	accountServiceCodes,
} from 'errors/locationCodes/accounts.codes';
import {
	idempotencyRepositoryCodes,
	idempotencyServiceCodes,
} from 'errors/locationCodes/idempotency.codes';
import {
	controllerCodes,
	repositoryCodes,
	serviceCodes,
} from 'errors/locationCodes/index';
import {
	transferControllerCodes,
	transferRepositoryCodes,
	transferServiceCodes,
} from 'errors/locationCodes/transfers.codes';
import { problemContentType, serializeProblem } from 'errors/serializeProblem';
import { runWithContext, withContext } from 'errors/withContext';
import { BaseService } from 'services/baseService';

it('Q1-06 serializes only the public problem fields in order', (): void => {
	const insufficientFunds = new AppError(ErrorCodes.INSUFFICIENT_FUNDS);
	expect(
		JSON.stringify(serializeProblem(insufficientFunds, '/transfers')),
	).toBe(
		'{"type":"about:blank","title":"Unprocessable Content","status":422,"instance":"/transfers","code":"WL-0000-0000-0000-007"}',
	);
	const unknownAccount = new AppError(
		ErrorCodes.ACCOUNT_NOT_FOUND,
		'Unknown toAccountId',
		{
			errors: { formErrors: [], fieldErrors: { amount: ['x'] } },
			cause: new Error('SELECT x /src/a.ts'),
		},
	);
	const problem = serializeProblem(unknownAccount, '/transfers');
	expect(Object.keys(problem)).toEqual([
		'type',
		'title',
		'status',
		'detail',
		'instance',
		'code',
		'errors',
	]);
	expect(JSON.stringify(problem)).not.toMatch(
		/SELECT|\/src\/|cause|stack|message/,
	);
	expect(problemContentType).toBe('application/problem+json');
});

it('Q1-07 preserves the first context at each layer and handles edge inputs', (): void => {
	const error = new AppError(ErrorCodes.INTERNAL);
	expect(error.addContext({ repository: 'idempotency.insert' })).toBe(error);
	expect(
		error.addContext({
			repository: 'accounts.insert',
			service: 'idempotency.run',
		}),
	).toBe(error);
	expect(
		error.addContext({
			controller: 'accounts.create',
			service: 'accounts.create',
		}),
	).toBe(error);
	expect(error.code).toBe('WL-0101-0301-0502-000');
	expect(AppError.from(error)).toBe(error);
	for (const input of [null, undefined, { type: null }]) {
		const converted = AppError.from(input);
		expect(converted).toMatchObject({
			status: 500,
			code: 'WL-0000-0000-0000-000',
		});
		expect(converted.detail).toBeUndefined();
	}
});

it('Q1-08 maps framework 4xx errors to client problems', (): void => {
	const cases = [
		[{ type: 'charset.unsupported', status: 415 }, 415, '010'],
		[{ type: 'encoding.unsupported', status: 415 }, 415, '010'],
		[Object.assign(new URIError(), { status: 400 }), 400, '002'],
		[{ type: 'request.aborted', status: 400 }, 400, '002'],
		[{ type: 'request.size.invalid', status: 400 }, 400, '002'],
		[{ type: 'stream.encoding.set', status: 500 }, 500, '000'],
	] as const;
	for (const [input, status, suffix] of cases) {
		expect
			.soft(AppError.from(input))
			.toMatchObject({ status, code: `WL-0000-0000-0000-${suffix}` });
	}
});

it('Q1-09 location codes are unique and preserve every module key', (): void => {
	const layers = [
		[controllerCodes, accountControllerCodes, transferControllerCodes],
		[
			serviceCodes,
			accountServiceCodes,
			idempotencyServiceCodes,
			transferServiceCodes,
		],
		[
			repositoryCodes,
			accountRepositoryCodes,
			idempotencyRepositoryCodes,
			transferRepositoryCodes,
		],
	] as const;
	for (const [merged, ...modules] of layers) {
		const values = Object.values(merged);
		expect(merged.default).toBe('0000');
		for (const value of values) {
			expect(value).toMatch(/^\d{4}$/);
		}
		expect(new Set(values).size).toBe(values.length);
		expect(Object.keys(merged)).toHaveLength(
			modules.reduce(
				(total, module): number => total + Object.keys(module).length,
				1,
			),
		);
	}
});

it('Q1-10 wraps errors and preserves results and existing context', async (): Promise<void> => {
	class TestService extends BaseService {
		@withContext('accounts.create')
		public async resolve(): Promise<number> {
			return 42;
		}

		@withContext('accounts.create')
		public async reject(): Promise<never> {
			throw new Error('rejected');
		}
	}
	const host = new TestService();
	const failure = runWithContext(host, 'accounts.create', (): never => {
		throw new Error('boom');
	});
	await expect(failure).rejects.toBeInstanceOf(AppError);
	await expect(failure).rejects.toMatchObject({
		status: 500,
		code: 'WL-0000-0101-0000-000',
	});

	const tagged = new AppError(ErrorCodes.INTERNAL).addContext({
		service: 'transfers.create',
	});
	await expect(
		runWithContext(host, 'accounts.create', (): never => {
			throw tagged;
		}),
	).rejects.toMatchObject({ code: 'WL-0000-0201-0000-000' });

	await expect(host.resolve()).resolves.toBe(42);
	const rejected = host.reject();
	await expect(rejected).rejects.toBeInstanceOf(AppError);
	await expect(rejected).rejects.toMatchObject({
		code: 'WL-0000-0101-0000-000',
	});
});
