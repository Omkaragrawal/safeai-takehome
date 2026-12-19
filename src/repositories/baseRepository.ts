import type { Knex } from 'knex';

import { AppError } from 'errors/AppError';
import { ErrorCodes } from 'errors/errorCodes';
import { runWithContext } from 'errors/withContext';
import { createIds } from 'tools/id';
import { INSERT_CHUNK_SIZE } from 'types/constants/database';
import type { RepositoryCode } from 'types/errors/appError';

export const assignBigintColumns = <TOut>(
	row: object,
	columns: readonly string[],
): TOut => {
	const source = row as Record<string, unknown>;
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(source)) {
		if (!key.endsWith('_text')) {
			result[key] = value;
		}
	}
	for (const column of columns) {
		result[column] = BigInt(source[`${column}_text`] as string);
	}
	// The one boundary cast: knex can't type a generic table's rows; tests check the shapes.
	return result as TOut;
};

// The root of every repository: @withContext tags its errors at the repository
// layer through this method.
export abstract class Repository {
	public addLayerContext(error: AppError, key: RepositoryCode): AppError {
		return error.addContext({ repository: key });
	}
}

// A shared base repository: stamps generated ids, inserts in chunks, reads
// bigints back exactly and wraps errors. Each table extends it and adds its
// own queries.
export abstract class BaseRepository<
	TRow extends { id: bigint },
	TInsert extends { id: bigint },
	TUpdate,
> extends Repository {
	protected abstract readonly table: string;

	protected abstract readonly bigintColumns: readonly (keyof TRow & string)[];

	// Each table supplies a location code for every base method, even if unused.
	protected abstract readonly codes: {
		insert: RepositoryCode;
		insertMany: RepositoryCode;
		findById: RepositoryCode;
		findByIds: RepositoryCode;
	};

	// Every UPDATE must go through this helper so it sets updated_at in one place.
	protected stampUpdate(
		executor: Knex,
		changes: TUpdate extends Record<string, never> ? never
		:	{ [Column in keyof TUpdate]: TUpdate[Column] | Knex.Raw },
	): typeof changes & { updated_at: Knex.Raw } {
		return { ...changes, updated_at: executor.fn.now() };
	}

	public insertMany(
		executor: Knex,
		rows: readonly Omit<TInsert, 'id'>[],
	): Promise<TRow[]> {
		return runWithContext(this, this.codes.insertMany, async () => {
			if (rows.length === 0) {
				return [];
			}
			return this.insertManyInternal(executor, rows);
		});
	}

	public insert(executor: Knex, row: Omit<TInsert, 'id'>): Promise<TRow> {
		return runWithContext(this, this.codes.insert, async () => {
			const inserted = (await this.insertManyInternal(executor, [row])).at(0);
			if (inserted === undefined) {
				throw new AppError(ErrorCodes.INTERNAL);
			}
			return inserted;
		});
	}

	public findById(executor: Knex, id: bigint): Promise<TRow | undefined> {
		return runWithContext(this, this.codes.findById, async () => {
			const rows = await executor(this.table)
				.whereRaw('id = ?', [id.toString()])
				.select<Record<string, unknown>[]>(this.selectColumns(executor));
			const row = rows.at(0);
			return row === undefined ? undefined : (
					assignBigintColumns<TRow>(row, this.bigintColumns)
				);
		});
	}

	public findByIds(executor: Knex, ids: readonly bigint[]): Promise<TRow[]> {
		return runWithContext(this, this.codes.findByIds, async () => {
			const rows = await executor(this.table)
				.whereIn(
					'id',
					ids.map((id) => id.toString()),
				)
				.select<Record<string, unknown>[]>(this.selectColumns(executor));
			return rows.map((row) =>
				assignBigintColumns<TRow>(row, this.bigintColumns),
			);
		});
	}

	// '*' plus a CAST-to-text alias for each bigint column, so reads stay exact.
	protected selectColumns(executor: Knex): (string | Knex.Raw)[] {
		return [
			'*',
			...this.bigintColumns.map((column) =>
				executor.raw(`CAST(${column} AS TEXT) as ${column}_text`),
			),
		];
	}

	// No error wrapper: insert and insertMany each add their own location code.
	private async insertManyInternal(
		executor: Knex,
		rows: readonly Omit<TInsert, 'id'>[],
	): Promise<TRow[]> {
		const ids = createIds(rows.length);
		const stamped = rows.map((row, index) => ({ ...row, id: ids[index] }));
		const inserted: TRow[] = [];
		for (let i = 0; i < stamped.length; i += INSERT_CHUNK_SIZE) {
			const returned = await executor(this.table)
				.insert(stamped.slice(i, i + INSERT_CHUNK_SIZE))
				.returning<Record<string, unknown>[]>(this.selectColumns(executor));
			for (const row of returned) {
				inserted.push(assignBigintColumns<TRow>(row, this.bigintColumns));
			}
		}
		// RETURNING order is not guaranteed; sort by the exact bigint id.
		inserted.sort((a, b) => {
			if (a.id < b.id) {
				return -1;
			}
			if (a.id > b.id) {
				return 1;
			}
			return 0;
		});
		return inserted;
	}
}
