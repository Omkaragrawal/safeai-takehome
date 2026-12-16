import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.createTable('idempotency_keys', (table) => {
		table.string('key', 255).notNullable().primary();
		table.text('request_fingerprint').notNullable();
		table.integer('response_status').notNullable();
		table.text('response_content_type').notNullable();
		table.text('response_body').notNullable();
		table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTable('idempotency_keys');
}
