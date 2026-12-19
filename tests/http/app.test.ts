import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from 'app';

describe('createApp', () => {
	it('T3-01 answers an unknown route with a problem+json 404', async () => {
		const res = await request(createApp()).get('/nope');
		expect(res.status).toBe(404);
		expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
		expect(res.body).toEqual({
			type: 'about:blank',
			title: 'Not Found',
			status: 404,
			instance: '/nope',
			code: 'WL-0000-0000-0000-001',
		});
	});

	it('T3-02 answers malformed JSON with a problem+json 400 ending in -003', async () => {
		const res = await request(createApp())
			.post('/nope')
			.set('Content-Type', 'application/json')
			.send('{"bad"');
		expect(res.status).toBe(400);
		expect(res.body).toMatchObject({ code: 'WL-0000-0000-0000-003' });
	});
});
