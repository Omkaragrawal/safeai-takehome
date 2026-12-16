import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('transfers', (table) => {
		table.bigInteger('id').notNullable().primary();
		table.bigInteger('from_account_id').notNullable().references('accounts.id');
		table.bigInteger('to_account_id').notNullable().references('accounts.id');
		table.bigInteger('amount').notNullable();
		table
			.bigInteger('debit_ledger_entry_id')
			.notNullable()
			.unique()
			.references('ledger_entries.id');
		table
			.bigInteger('credit_ledger_entry_id')
			.notNullable()
			.unique()
			.references('ledger_entries.id');
		table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
		table.check('amount > 0');
		table.check('from_account_id <> to_account_id');
		table.check('debit_ledger_entry_id <> credit_ledger_entry_id');
		table.index('from_account_id');
		table.index('to_account_id');
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTable('transfers');
}
