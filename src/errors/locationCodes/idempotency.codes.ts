export const idempotencyServiceCodes = { 'idempotency.run': '0301' } as const;

export const idempotencyRepositoryCodes = {
	'idempotency.findByKey': '0501',
	'idempotency.insert': '0502',
	'idempotency.lockByKey': '0503',
} as const;
