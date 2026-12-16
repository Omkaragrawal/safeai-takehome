export type Transfer = {
	id: bigint;
	from_account_id: bigint;
	to_account_id: bigint;
	amount: bigint;
	debit_ledger_entry_id: bigint;
	credit_ledger_entry_id: bigint;
	created_at: string | Date;
	updated_at: string | Date;
};

export type TransferInsert = Omit<Transfer, 'created_at' | 'updated_at'>;

// Transfers are append-only (ADR 0001).
export type TransferUpdate = Record<string, never>;
