import { env } from './env.ts';
import express, { type Express, type Request, type Response } from 'express';

const app: Express = express();
app.use(express.json());

app.get('/', (req: Request, res: Response) => {
	console.warn(req.body ?? 'No Request body');
	res.send('Hello World!');
});

app.listen(env.PORT);
