export type LedgerEntry = {
	id: bigint;
	account_id: bigint;
	amount: bigint;
	created_at: string | Date;
	updated_at: string | Date;
};

export type LedgerEntryInsert = Omit<LedgerEntry, 'created_at' | 'updated_at'>;

// Ledger entries are append-only (ADR 0001).
export type LedgerEntryUpdate = Record<string, never>;
