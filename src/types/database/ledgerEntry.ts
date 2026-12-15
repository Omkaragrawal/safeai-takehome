export type LedgerEntry = {
	id: bigint;
	account_id: bigint;
	amount: bigint;
	created_at: string | Date;
};

export type LedgerEntryInsert = Omit<LedgerEntry, 'created_at'>;
