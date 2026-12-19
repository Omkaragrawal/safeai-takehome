import type {
	controllerCodes,
	repositoryCodes,
	serviceCodes,
} from 'errors/locationCodes/index';

// Shape of one entry in the error catalogue (errors/errorCodes.ts).
export type ErrorCode = { code: string; title: string; status: number };

export type ProblemBody = {
	type: string;
	title: string;
	status: number;
	detail?: string;
	instance: string;
	code: string;
	errors?: unknown;
};

// addContext's argument: one known location key per layer, each optional.
export type ErrorContext = {
	controller?: keyof typeof controllerCodes;
	service?: keyof typeof serviceCodes;
	repository?: keyof typeof repositoryCodes;
};

// A repository function's location-code key (errors/locationCodes).
export type RepositoryCode = keyof typeof repositoryCodes;

// A service function's location-code key (errors/locationCodes).
export type ServiceCode = keyof typeof serviceCodes;
