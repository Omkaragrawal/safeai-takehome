import type { Knex } from 'knex';

import { withContext } from 'errors/withContext';
import { Repository } from 'repositories/baseRepository';
import type {
	IdempotencyKey,
	IdempotencyKeyInsert,
} from 'types/database/idempotencyKey';

class IdempotencyRepository extends Repository {
	@withContext('idempotency.lockByKey')
	public async lockByKey(trx: Knex.Transaction, key: string): Promise<void> {
		if (trx.queryBuilder().client.config.client === 'pg') {
			await trx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [
				key,
			]);
		}
	}

	@withContext('idempotency.findByKey')
	public async findByKey(
		trx: Knex.Transaction,
		key: string,
	): Promise<IdempotencyKey | undefined> {
		return trx<IdempotencyKey>('idempotency_keys').where({ key }).first();
	}

	@withContext('idempotency.insert')
	public async insert(
		trx: Knex.Transaction,
		row: IdempotencyKeyInsert,
	): Promise<void> {
		await trx<IdempotencyKeyInsert>('idempotency_keys').insert(row);
	}
}

export const idempotencyRepository = new IdempotencyRepository();
