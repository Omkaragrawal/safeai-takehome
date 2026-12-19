import {
	accountControllerCodes,
	accountRepositoryCodes,
	accountServiceCodes,
} from 'errors/locationCodes/accounts.codes';

// Per-layer maps with a '0000' default for any layer left without context.
// Each module adds its own locationCodes/<module>.codes.ts and spreads it in here.

export const controllerCodes = {
	default: '0000',
	...accountControllerCodes,
} as const;

export const serviceCodes = {
	default: '0000',
	...accountServiceCodes,
} as const;

export const repositoryCodes = {
	default: '0000',
	...accountRepositoryCodes,
} as const;
