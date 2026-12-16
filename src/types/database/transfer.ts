export type Transfer = {
	id: bigint;
	from_account_id: bigint;
	to_account_id: bigint;
	amount: bigint;
	debit_ledger_entry_id: bigint;
	credit_ledger_entry_id: bigint;
	created_at: string | Date;
};

export type TransferInsert = Omit<Transfer, 'created_at'>;
