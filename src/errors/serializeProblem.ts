import type { AppError } from 'errors/AppError';
import type { ProblemBody } from 'types/errors/appError';

export const problemContentType = 'application/problem+json';

export const serializeProblem = (
	error: AppError,
	instance: string,
): ProblemBody => ({
	type: 'about:blank',
	title: error.title,
	status: error.status,
	detail: error.detail,
	instance,
	code: error.code,
	errors: error.errors,
});
