export const accountControllerCodes = {
	'accounts.create': '0101',
	'accounts.getById': '0102',
	'accounts.deposit': '0103',
} as const;

export const accountServiceCodes = {
	'accounts.create': '0101',
	'accounts.getById': '0102',
	'accounts.deposit': '0103',
} as const;

export const accountRepositoryCodes = {
	'accounts.insert': '0101',
	'accounts.insertMany': '0102',
	'accounts.findById': '0103',
	'accounts.addToBalance': '0104',
	'accounts.subtractFromBalance': '0105',
	'accounts.findByIds': '0106',
	'accounts.lockByIds': '0107',
	'ledgerEntries.insert': '0201',
	'ledgerEntries.insertMany': '0202',
	'ledgerEntries.findById': '0203',
	'ledgerEntries.findByIds': '0204',
	'deposits.insert': '0301',
	'deposits.insertMany': '0302',
	'deposits.findById': '0303',
	'deposits.findByIds': '0304',
} as const;
