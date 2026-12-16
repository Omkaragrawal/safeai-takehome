import type { Request, Response } from 'express';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { validateIdempotencyKey } from 'middleware/idempotencyKey';
import { accountSchemas, positiveAmountSchema } from 'schemas/accountSchemas';
import { transferSchemas } from 'schemas/transferSchemas';
import { assertDifferentAccounts } from 'services/transferService';

const MAX = '9223372036854775807';

it('Q1-01 produces exact sanitized bigint schema outputs', (): void => {
	expect(
		accountSchemas.create.parse({ name: ' Asha ', extra: 1, balance: '9' }),
	).toStrictEqual({ name: 'Asha', startingBalance: BigInt(0) });
	expect(
		accountSchemas.deposit.parse({ amount: '9', accountId: '8' }),
	).toStrictEqual({ amount: BigInt(9) });
	expect(accountSchemas.id.parse(MAX)).toBe(BigInt(MAX));
	expect(
		transferSchemas.create.parse({
			fromAccountId: '7',
			toAccountId: '7',
			amount: '9007199254740993',
			memo: 'x',
		}),
	).toStrictEqual({
		fromAccountId: BigInt(7),
		toAccountId: BigInt(7),
		amount: BigInt('9007199254740993'),
	});
});

it('Q1-02 enforces digit guards and reports the exact invalid fields', (): void => {
	const aboveMax = accountSchemas.create.safeParse({
		name: 'A',
		startingBalance: '9999999999999999999',
	});
	expect(aboveMax.error?.issues[0]).toMatchObject({
		code: 'too_big',
		origin: 'bigint',
		maximum: BigInt(MAX),
	});
	const tooLong = positiveAmountSchema.safeParse('1'.repeat(10000));
	expect(tooLong.error?.issues[0]).toMatchObject({
		code: 'too_big',
		maximum: 19,
	});

	const leadingZero = accountSchemas.create.safeParse({
		name: 'A',
		startingBalance: '01',
	});
	const invalidTransfer = transferSchemas.create.safeParse({
		fromAccountId: '1',
		toAccountId: 'x',
	});
	if (leadingZero.success || invalidTransfer.success) {
		throw new Error('Both payloads should fail validation');
	}
	expect(Object.keys(z.flattenError(leadingZero.error).fieldErrors)).toEqual([
		'startingBalance',
	]);
	expect(
		Object.keys(z.flattenError(invalidTransfer.error).fieldErrors).sort(),
	).toEqual(['amount', 'toAccountId']);
});

it('Q1-03 rejects a Transfer to the source Account', (): void => {
	const body = {
		fromAccountId: BigInt(5),
		toAccountId: BigInt(5),
		amount: BigInt(1),
	};
	const sameAccount = (): void => assertDifferentAccounts(body);
	expect(sameAccount).toThrow(AppError);
	expect(sameAccount).toThrow(
		expect.objectContaining({
			status: 400,
			errorCode: ErrorCodes.SAME_ACCOUNT_TRANSFER,
			code: 'WL-0000-0201-0000-006',
		}),
	);
	expect(
		assertDifferentAccounts({ ...body, toAccountId: BigInt(6) }),
	).toBeUndefined();
});

it('Q1-04 accepts only visible ASCII in a supplied idempotency key', (): void => {
	const visible = Array.from({ length: 94 }, (_, index): string =>
		String.fromCharCode(0x21 + index),
	).join('');
	for (const key of [undefined, '!', '~', visible]) {
		const next = vi.fn();
		validateIdempotencyKey(
			{ get: vi.fn().mockReturnValue(key) } as unknown as Request,
			{} as Response,
			next,
		);
		expect(next.mock.calls).toEqual([[]]);
	}

	for (const key of [
		' ',
		' !',
		'! ',
		'\x7F',
		'\x1F',
		'\x00',
		'a\r\nb',
		'a\x80b',
		'\u2028',
	]) {
		const next = vi.fn();
		validateIdempotencyKey(
			{ get: vi.fn().mockReturnValue(key) } as unknown as Request,
			{} as Response,
			next,
		);
		expect(next.mock.calls).toEqual([[expect.any(AppError)]]);
		expect(next.mock.calls[0]?.[0]).toMatchObject({
			status: 400,
			code: 'WL-0000-0000-0000-002',
			detail: 'Invalid Idempotency-Key',
		});
	}
});
