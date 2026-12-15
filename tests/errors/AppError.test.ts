import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';

describe('AppError', () => {
	it('T6-01 builds the default code and carries the catalogue status and title', () => {
		const err = new AppError(ErrorCodes.ROUTE_NOT_FOUND);
		expect(err.code).toBe('WL-0000-0000-0000-001');
		expect(err.status).toBe(404);
		expect(err.title).toBe('Not Found');
	});

	it('T6-03 returns the same instance when wrapping an existing AppError', () => {
		const existing = new AppError(ErrorCodes.PAYLOAD_TOO_LARGE);
		const wrapped = AppError.from(existing);
		expect(wrapped).toBe(existing);
		expect(wrapped.status).toBe(413);
		expect(wrapped.code).toBe('WL-0000-0000-0000-004');
	});

	it('T6-04 turns a ZodError into a 400 with the flattened field errors', () => {
		const parsed = z.object({ amount: z.number() }).safeParse({ amount: 'x' });
		if (parsed.success) {
			throw new Error('expected the parse to fail');
		}
		const err = AppError.from(parsed.error);
		expect(err.status).toBe(400);
		expect(err.code).toBe('WL-0000-0000-0000-002');
		expect(err.code.endsWith('-002')).toBe(true);
		expect(err.title).toBe('Bad Request');
		const flat = err.errors as {
			fieldErrors: Record<string, string[] | undefined>;
		};
		expect(flat.fieldErrors.amount).toBeDefined();
	});

	it('T6-05 wraps a surprise error as a 500 with the cause hidden and no detail', () => {
		const original = new Error('x');
		const err = AppError.from(original);
		expect(err.status).toBe(500);
		expect(err.code).toBe('WL-0000-0000-0000-000');
		expect(err.title).toBe('Internal Server Error');
		expect(err.cause).toBe(original);
		expect(err.detail).toBeUndefined();
	});

	it('T6-06 maps an entity.too.large json error to a 413', () => {
		const err = AppError.from({ type: 'entity.too.large', status: 413 });
		expect(err.status).toBe(413);
		expect(err.code).toBe('WL-0000-0000-0000-004');
		expect(err.title).toBe('Content Too Large');
	});

	it('T6-07 maps an entity.parse.failed json error to a 400 ending in -003', () => {
		const err = AppError.from({ type: 'entity.parse.failed', status: 400 });
		expect(err.status).toBe(400);
		expect(err.code).toBe('WL-0000-0000-0000-003');
		expect(err.title).toBe('Bad Request');
	});

	it('T6-15 lists every catalogue entry with its exact code, title and status', () => {
		expect(ErrorCodes.INTERNAL).toEqual({
			code: '000',
			title: 'Internal Server Error',
			status: 500,
		});
		expect(ErrorCodes.ROUTE_NOT_FOUND).toEqual({
			code: '001',
			title: 'Not Found',
			status: 404,
		});
		expect(ErrorCodes.VALIDATION_FAILED).toEqual({
			code: '002',
			title: 'Bad Request',
			status: 400,
		});
		expect(ErrorCodes.MALFORMED_JSON).toEqual({
			code: '003',
			title: 'Bad Request',
			status: 400,
		});
		expect(ErrorCodes.PAYLOAD_TOO_LARGE).toEqual({
			code: '004',
			title: 'Content Too Large',
			status: 413,
		});
	});

	it('T6-16 stores detail, field errors and cause when they are supplied', () => {
		const cause = new Error('root');
		const errors = { fieldErrors: { amount: ['Too small'] }, formErrors: [] };
		const err = new AppError(ErrorCodes.VALIDATION_FAILED, 'Minimum is 1', {
			errors,
			cause,
		});
		expect(err).toBeInstanceOf(Error);
		expect(err).toBeInstanceOf(AppError);
		expect(err.status).toBe(400);
		expect(err.title).toBe('Bad Request');
		expect(err.errorCode).toBe(ErrorCodes.VALIDATION_FAILED);
		expect(err.detail).toBe('Minimum is 1');
		expect(err.errors).toEqual({
			fieldErrors: { amount: ['Too small'] },
			formErrors: [],
		});
		expect(err.cause).toBe(cause);
	});

	it('T6-18 wraps an unknown string or object as a safe 500 with no detail', () => {
		const stringInput = 'unexpected-string';
		const objectInput = { type: 'other.type', status: 400 };
		const fromString = AppError.from(stringInput);
		const fromObject = AppError.from(objectInput);
		for (const err of [fromString, fromObject]) {
			expect(err).toBeInstanceOf(AppError);
			expect(err.status).toBe(500);
			expect(err.code).toBe('WL-0000-0000-0000-000');
			expect(err.title).toBe('Internal Server Error');
			expect(err.detail).toBeUndefined();
		}
		expect(fromString.cause).toBe(stringInput);
		expect(fromObject.cause).toBe(objectInput);
	});

	it('T6-27 uses detail as the message, else the title, and names itself AppError', () => {
		const a = new AppError(ErrorCodes.ROUTE_NOT_FOUND, 'Route not found');
		const b = new AppError(ErrorCodes.ROUTE_NOT_FOUND);
		expect(a.message).toBe('Route not found');
		expect(b.message).toBe('Not Found');
		expect(a.name).toBe('AppError');
		expect(b.name).toBe('AppError');
	});

	it('T6-28 keeps the original json-body error as cause with no detail', () => {
		const big = { type: 'entity.too.large', status: 413 };
		const bad = { type: 'entity.parse.failed', status: 400 };
		expect(AppError.from(big).cause).toBe(big);
		expect(AppError.from(bad).cause).toBe(bad);
		expect(AppError.from(big).detail).toBeUndefined();
		expect(AppError.from(bad).detail).toBeUndefined();
	});
});
