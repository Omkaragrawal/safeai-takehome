import { z } from 'zod';

import { ErrorCodes } from 'errors/errorCodes';
import {
	controllerCodes,
	repositoryCodes,
	serviceCodes,
} from 'errors/locationCodes/index';
import type { ErrorCode, ErrorContext } from 'types/errors/appError';

// express.json() body errors are plain objects tagged by a `type` field.
const hasType = (value: unknown): value is { type: unknown } =>
	typeof value === 'object' && value !== null && 'type' in value;

// The app's only error type. Its code reads WL-<controller>-<service>-<repository>-<error>.
export class AppError extends Error {
	public readonly status: number;

	public readonly title: string;

	public readonly errorCode: ErrorCode;

	public readonly detail?: string;

	public readonly errors?: unknown;

	private controller?: keyof typeof controllerCodes;

	private service?: keyof typeof serviceCodes;

	private repository?: keyof typeof repositoryCodes;

	public constructor(
		error: ErrorCode,
		detail?: string,
		options?: { errors?: unknown; cause?: unknown },
	) {
		super(detail ?? error.title, { cause: options?.cause });
		this.name = 'AppError';
		this.status = error.status;
		this.title = error.title;
		this.errorCode = error;
		this.detail = detail;
		this.errors = options?.errors;
	}

	public get code(): string {
		const controller = controllerCodes[this.controller ?? 'default'];
		const service = serviceCodes[this.service ?? 'default'];
		const repository = repositoryCodes[this.repository ?? 'default'];
		return `WL-${controller}-${service}-${repository}-${this.errorCode.code}`;
	}

	// Sets only unset layers, so the innermost layer (added first) wins.
	public addContext(context: ErrorContext): this {
		if (context.controller !== undefined && this.controller === undefined) {
			this.controller = context.controller;
		}
		if (context.service !== undefined && this.service === undefined) {
			this.service = context.service;
		}
		if (context.repository !== undefined && this.repository === undefined) {
			this.repository = context.repository;
		}
		return this;
	}

	public static from(error: unknown): AppError {
		if (error instanceof AppError) {
			return error;
		}
		if (error instanceof z.ZodError) {
			return new AppError(ErrorCodes.VALIDATION_FAILED, undefined, {
				errors: z.flattenError(error),
			});
		}
		const bodyErrorType = hasType(error) ? error.type : undefined;
		if (bodyErrorType === 'entity.too.large') {
			return new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, undefined, {
				cause: error,
			});
		}
		if (bodyErrorType === 'entity.parse.failed') {
			return new AppError(ErrorCodes.MALFORMED_JSON, undefined, {
				cause: error,
			});
		}
		const status =
			typeof error === 'object' && error !== null && 'status' in error ?
				error.status
			:	undefined;
		if (status === ErrorCodes.UNSUPPORTED_MEDIA_TYPE.status) {
			return new AppError(ErrorCodes.UNSUPPORTED_MEDIA_TYPE, undefined, {
				cause: error,
			});
		}
		// body-parser sets status on zlib errors without adding a body error type.
		if (
			status === ErrorCodes.MALFORMED_JSON.status &&
			error instanceof Error &&
			'code' in error &&
			(error.code === 'Z_DATA_ERROR' || error.code === 'Z_BUF_ERROR')
		) {
			return new AppError(ErrorCodes.MALFORMED_JSON, undefined, {
				cause: error,
			});
		}
		if (typeof status === 'number' && status >= 400 && status < 500) {
			return new AppError(ErrorCodes.VALIDATION_FAILED, undefined, {
				cause: error,
			});
		}
		return new AppError(ErrorCodes.INTERNAL, undefined, { cause: error });
	}
}
