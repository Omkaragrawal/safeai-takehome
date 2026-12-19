export const transferControllerCodes = { 'transfers.create': '0201' } as const;

export const transferServiceCodes = { 'transfers.create': '0201' } as const;

export const transferRepositoryCodes = {
	'transfers.insert': '0401',
	'transfers.insertMany': '0402',
	'transfers.findById': '0403',
	'transfers.findByIds': '0404',
} as const;
