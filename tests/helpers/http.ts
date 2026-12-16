import type { default as request, Response } from 'supertest';
import { expect } from 'vitest';

const problems = {
	'002': { status: 400, title: 'Bad Request' },
	'005': { status: 404, title: 'Not Found' },
	'007': { status: 422, title: 'Unprocessable Content' },
	'008': { status: 422, title: 'Unprocessable Content' },
	'009': { status: 422, title: 'Unprocessable Content' },
} as const;

export function expectProblem(
	response: Response,
	suffix: keyof typeof problems,
	instance: string,
): void {
	const { status, title } = problems[suffix];
	expect(response.status).toBe(status);
	expect(response.headers['content-type']).toMatch(
		/^application\/problem\+json(?:\s*;|$)/i,
	);
	expect(response.body).toMatchObject({
		type: 'about:blank',
		title,
		status,
		instance,
	});
	expect((response.body as { code: string }).code).toMatch(
		new RegExp(`^WL-\\d{4}-\\d{4}-\\d{4}-${suffix}$`),
	);
}

export async function createAccount(
	api: ReturnType<typeof request>,
	name: string,
	startingBalance: string,
): Promise<string> {
	const response = await api
		.post('/accounts')
		.send({ name, startingBalance })
		.expect(201);
	return (response.body as { id: string }).id;
}

export async function balanceOf(
	api: ReturnType<typeof request>,
	id: string,
): Promise<string> {
	const response = await api.get(`/accounts/${id}`).expect(200);
	return (response.body as { balance: string }).balance;
}
