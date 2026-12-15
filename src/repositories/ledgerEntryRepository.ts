import { BaseRepository } from 'repositories/baseRepository';
import type {
	LedgerEntry,
	LedgerEntryInsert,
} from 'types/database/ledgerEntry';

class LedgerEntryRepository extends BaseRepository<
	LedgerEntry,
	LedgerEntryInsert
> {
	protected override readonly table = 'ledger_entries';

	protected override readonly bigintColumns = [
		'id',
		'account_id',
		'amount',
	] as const;

	protected override readonly codes = {
		insert: 'ledgerEntries.insert',
		insertMany: 'ledgerEntries.insertMany',
		findById: 'ledgerEntries.findById',
	} as const;
}

export const ledgerEntryRepository = new LedgerEntryRepository();
