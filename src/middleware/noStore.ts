import type { NextFunction, Request, Response } from 'express';

export const noStore = (
	req: Request,
	res: Response,
	next: NextFunction,
): void => {
	// If-None-Match: * can make Express send a 304 even with ETags disabled.
	Object.defineProperty(req, 'fresh', { value: false });
	res.set('Cache-Control', 'no-store');
	next();
};
