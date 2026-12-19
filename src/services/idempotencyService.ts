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
	public run(
		key: string,
		fingerprint: string,
		execute: (trx: Knex.Transaction) => Promise<StoredResponse>,
	): Promise<StoredResponse> {
		return db.transaction(async (trx) => {
			// shortcut: Postgres needs a transaction-scoped advisory lock (or
			// insert-first on the primary key) before concurrent same-key lookups.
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
		});
	}
}

export const idempotencyService = new IdempotencyService();
