import type { AppError } from 'errors/AppError';
import type { ProblemBody } from 'types/errors/appError';

export const problemContentType = 'application/problem+json';

export const serializeProblem = (
	error: AppError,
	originalUrl: string,
): ProblemBody => ({
	type: 'about:blank',
	title: error.title,
	status: error.status,
	detail: error.detail,
	instance: originalUrl.replace(/\?.*/, ''),
	code: error.code,
	errors: error.errors,
});
