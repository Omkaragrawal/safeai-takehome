export type Deposit = {
	id: bigint;
	account_id: bigint;
	amount: bigint;
	ledger_entry_id: bigint;
	created_at: string | Date;
	updated_at: string | Date;
};

export type DepositInsert = Omit<Deposit, 'created_at' | 'updated_at'>;

// Deposits are append-only (ADR 0001).
export type DepositUpdate = Record<string, never>;
