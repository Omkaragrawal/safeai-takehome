import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('accounts', (table) => {
		table.bigInteger('id').notNullable().primary();
		table.text('name').notNullable();
		table.bigInteger('balance').notNullable().defaultTo(0);
		table.timestamps(true, true);
		table.check('balance >= 0');
	});
	await knex.schema.createTable('ledger_entries', (table) => {
		table.bigInteger('id').notNullable().primary();
		table.bigInteger('account_id').notNullable().references('accounts.id');
		table.bigInteger('amount').notNullable();
		table.timestamps(true, true);
		table.check('amount <> 0');
		table.index('account_id');
	});
	await knex.schema.createTable('deposits', (table) => {
		table.bigInteger('id').notNullable().primary();
		table.bigInteger('account_id').notNullable().references('accounts.id');
		table.bigInteger('amount').notNullable();
		table
			.bigInteger('ledger_entry_id')
			.notNullable()
			.unique()
			.references('ledger_entries.id');
		table.timestamps(true, true);
		table.check('amount > 0');
		table.index('account_id');
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTable('deposits');
	await knex.schema.dropTable('ledger_entries');
	await knex.schema.dropTable('accounts');
}
