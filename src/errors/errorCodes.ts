import type { ErrorCode } from 'types/errors/appError';

// All error types. Throw these; never hard-code a status or title.
export const ErrorCodes = {
	INTERNAL: { code: '000', title: 'Internal Server Error', status: 500 },
	ROUTE_NOT_FOUND: { code: '001', title: 'Not Found', status: 404 },
	VALIDATION_FAILED: { code: '002', title: 'Bad Request', status: 400 },
	MALFORMED_JSON: { code: '003', title: 'Bad Request', status: 400 },
	PAYLOAD_TOO_LARGE: { code: '004', title: 'Content Too Large', status: 413 },
	ACCOUNT_NOT_FOUND: { code: '005', title: 'Not Found', status: 404 },
	SAME_ACCOUNT_TRANSFER: { code: '006', title: 'Bad Request', status: 400 },
	INSUFFICIENT_FUNDS: {
		code: '007',
		title: 'Unprocessable Content',
		status: 422,
	},
	BALANCE_LIMIT_EXCEEDED: {
		code: '008',
		title: 'Unprocessable Content',
		status: 422,
	},
	IDEMPOTENCY_KEY_REUSED: {
		code: '009',
		title: 'Unprocessable Content',
		status: 422,
	},
	UNSUPPORTED_MEDIA_TYPE: {
		code: '010',
		title: 'Unsupported Media Type',
		status: 415,
	},
} as const satisfies Record<string, ErrorCode>;
