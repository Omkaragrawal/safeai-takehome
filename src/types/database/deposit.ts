export type Deposit = {
	id: bigint;
	account_id: bigint;
	amount: bigint;
	ledger_entry_id: bigint;
	created_at: string | Date;
};

export type DepositInsert = Omit<Deposit, 'created_at'>;
