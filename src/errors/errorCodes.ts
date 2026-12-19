import type { ErrorCode } from 'types/errors/appError';

// All error types. Throw these; never hard-code a status or title.
export const ErrorCodes = {
	INTERNAL: { code: '000', title: 'Internal Server Error', status: 500 },
	ROUTE_NOT_FOUND: { code: '001', title: 'Not Found', status: 404 },
	VALIDATION_FAILED: { code: '002', title: 'Bad Request', status: 400 },
	MALFORMED_JSON: { code: '003', title: 'Bad Request', status: 400 },
	PAYLOAD_TOO_LARGE: { code: '004', title: 'Content Too Large', status: 413 },
} as const satisfies Record<string, ErrorCode>;
