import { db } from 'database/index';

export async function migrateOnce(): Promise<void> {
	await db.migrate.latest();
}

export async function resetDatabase(): Promise<void> {
	for (const table of [
		'idempotency_keys',
		'transfers',
		'deposits',
		'ledger_entries',
		'accounts',
	]) {
		if (await db.schema.hasTable(table)) {
			await db(table).del();
		}
	}
}
