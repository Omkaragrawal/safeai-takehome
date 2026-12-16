export type Account = {
	id: bigint;
	name: string;
	balance: bigint;
	created_at: string | Date;
	updated_at: string | Date;
};

export type AccountInsert = Omit<Account, 'created_at' | 'updated_at'>;

export type AccountUpdate = Pick<Account, 'balance'>;
