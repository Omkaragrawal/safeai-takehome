import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import type {
	ContextDecorator,
	ContextHost,
	ContextKey,
} from 'types/errors/withContext';

// The shared try/catch: tags any failure with this key at the host's layer, so
// the final code reads WL-<controller>-<service>-<repository>-<error>.
export const runWithContext = async <K extends ContextKey, R>(
	host: ContextHost<K>,
	key: K,
	fn: () => Promise<R>,
): Promise<R> => {
	try {
		return await fn();
	} catch (error) {
		throw host.addLayerContext(AppError.from(error), key);
	}
};

// Method decorator: @withContext('<module>.<fn>') runs the method through
// runWithContext, with the instance as the host.
export const withContext =
	<K extends ContextKey>(key: K): ContextDecorator<K> =>
	<A extends unknown[], R>(
		_target: ContextHost<K>,
		_method: string,
		descriptor: TypedPropertyDescriptor<(...args: A) => Promise<R>>,
	): void => {
		const original = descriptor.value;
		// Only a method has a value to wrap; anything else is a wiring bug.
		if (original === undefined) {
			throw new AppError(ErrorCodes.INTERNAL);
		}
		descriptor.value = function (this: ContextHost<K>, ...args: A): Promise<R> {
			return runWithContext(this, key, () => original.apply(this, args));
		};
	};
