import express from 'express';
import request from 'supertest';

import { loginLimiter } from '../middleware/rateLimiter';

function createApp() {
    const app = express();
    app.post('/login', loginLimiter, (_req, res) => res.sendStatus(200));
    return app;
}

describe('loginLimiter', () => {
    const originalNodeEnv = process.env.NODE_ENV;

    afterAll(() => {
        process.env.NODE_ENV = originalNodeEnv;
    });

    it('não aplica rate limiting em ambiente de teste', async () => {
        process.env.NODE_ENV = 'test';
        const app = createApp();

        for (let attempt = 0; attempt < 6; attempt++) {
            await request(app).post('/login').expect(200);
        }
    });

    it('aplica rate limiting em produção', async () => {
        process.env.NODE_ENV = 'production';
        const app = createApp();

        for (let attempt = 0; attempt < 5; attempt++) {
            await request(app).post('/login').expect(200);
        }

        await request(app).post('/login').expect(429);
    });
});
