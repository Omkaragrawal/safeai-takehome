import type { AppError } from 'errors/AppError';
import type { RepositoryCode, ServiceCode } from 'types/errors/appError';

// A location key @withContext can tag: a repository or a service function's.
export type ContextKey = RepositoryCode | ServiceCode;

// An instance that tags errors at its own layer (Repository, BaseService). A key
// from another layer does not fit `key`, so using it is a type error.
export type ContextHost<K extends ContextKey> = {
	addLayerContext: (error: AppError, key: K) => AppError;
};

// What @withContext(key) returns: a legacy decorator for an async method.
export type ContextDecorator<K extends ContextKey> = <A extends unknown[], R>(
	target: ContextHost<K>,
	method: string,
	descriptor: TypedPropertyDescriptor<(...args: A) => Promise<R>>,
) => void;
