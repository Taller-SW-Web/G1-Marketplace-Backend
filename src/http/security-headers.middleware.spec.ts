import { ConfigService } from '@nestjs/config';
import type { INestApplication } from '@nestjs/common';
import express from 'express';
import request from 'supertest';
import { configureApp } from './configure-app';

describe('global security response headers', () => {
  it('sets nosniff and same-site CORP and removes Express disclosure on catalog detail responses', async () => {
    const server = express();
    const app = {
      use: server.use.bind(server),
      get: (token: unknown) => token === ConfigService
        ? { get: (_key: string, fallback: unknown) => fallback }
        : undefined,
      getHttpAdapter: () => ({ getInstance: () => server }),
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
      useGlobalFilters: jest.fn(),
    } as unknown as INestApplication;

    configureApp(app);
    server.get('/api/v1/catalog/products/:slug', (_req, res) => {
      res.status(404).json({ code: 'PRODUCT_NOT_AVAILABLE' });
    });

    const response = await request(server)
      .get('/api/v1/catalog/products/missing-product')
      .expect(404);

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
