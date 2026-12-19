import type { Knex } from 'knex';

import { db } from 'database/index';
import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { withContext } from 'errors/withContext';
import { idempotencyRepository } from 'repositories/idempotencyRepository';
import { BaseService } from 'services/baseService';
import type { StoredResponse } from 'types/database/idempotencyKey';

class IdempotencyService extends BaseService {
	@withContext('idempotency.run')
	public async run(
		key: string,
		fingerprint: string,
		execute: (trx: Knex.Transaction) => Promise<StoredResponse>,
	): Promise<StoredResponse> {
		const runTransaction = async (
			trx: Knex.Transaction,
		): Promise<StoredResponse> => {
			const stored = await idempotencyRepository.findByKey(trx, key);
			if (stored !== undefined) {
				if (stored.request_fingerprint !== fingerprint) {
					throw new AppError(ErrorCodes.IDEMPOTENCY_KEY_REUSED);
				}
				return stored;
			}

			const response = await execute(trx);
			await idempotencyRepository.insert(trx, {
				key,
				request_fingerprint: fingerprint,
				...response,
			});
			return response;
		};

		try {
			return await db.transaction(runTransaction);
		} catch (error) {
			const cause: unknown =
				error instanceof AppError ? error.cause : undefined;
			if (
				typeof cause === 'object' &&
				cause !== null &&
				'code' in cause &&
				cause.code === '23505'
			) {
				// Another request with this key saved first and our work was rolled
				// back: run once more, which now finds and replays its stored reply.
				return db.transaction(runTransaction);
			}
			throw error;
		}
	}
}

export const idempotencyService = new IdempotencyService();
