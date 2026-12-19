// SQLite allows at most 500 rows per multi-row insert (knex uses UNION ALL SELECT).
export const INSERT_CHUNK_SIZE = 500;

export const MAX_INT64 = BigInt('9223372036854775807');
