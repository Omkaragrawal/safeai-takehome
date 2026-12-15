import type { AppError } from 'errors/AppError';
import type { ServiceCode } from 'types/errors/appError';

// The root of every service: @withContext tags its errors at the service layer
// through this method.
export abstract class BaseService {
	public addLayerContext(error: AppError, key: ServiceCode): AppError {
		return error.addContext({ service: key });
	}
}
