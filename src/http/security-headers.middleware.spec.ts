import { ConfigService } from '@nestjs/config';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import express from 'express';
import request from 'supertest';
import { configureApp } from './configure-app';
import {
  DEFAULT_API_CSP,
  DEFAULT_PERMISSIONS_POLICY,
} from './security-headers.middleware';

@Controller('probe-a05')
class ProbeA05Controller {
  @Get()
  ping() {
    return { status: 'ok' };
  }
}

describe('OWASP A05 — global security response headers and restrictive CORS', () => {
  it('sets HSTS, nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options, CSP, COOP/CORP and hides X-Powered-By', async () => {
    const server = express();
    const app = {
      use: server.use.bind(server),
      get: (token: unknown) =>
        token === ConfigService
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

    expect(response.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['permissions-policy']).toBe(
      DEFAULT_PERMISSIONS_POLICY,
    );
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['content-security-policy']).toBe(DEFAULT_API_CSP);
    expect(response.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(response.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('enforces restrictive CORS: allows configured origin and rejects untrusted origins without wildcard', async () => {
    const allowedOrigin = 'https://g1-marketplace-frontend.vercel.app';
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeA05Controller],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, fallback: unknown) =>
              key === 'CORS_ORIGINS' ? [allowedOrigin] : fallback,
          },
        },
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    try {
      const allowed = await request(app.getHttpServer())
        .get('/probe-a05')
        .set('Origin', allowedOrigin)
        .expect(200);
      expect(allowed.headers['access-control-allow-origin']).toBe(allowedOrigin);
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');
      expect(allowed.headers['x-powered-by']).toBeUndefined();

      const blocked = await request(app.getHttpServer())
        .get('/probe-a05')
        .set('Origin', 'https://evil.example')
        .expect(200);
      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
      expect(blocked.headers['access-control-allow-origin']).not.toBe('*');

      const blockedPreflight = await request(app.getHttpServer())
        .options('/probe-a05')
        .set('Origin', 'https://evil.example')
        .set('Access-Control-Request-Method', 'POST');
      expect(
        blockedPreflight.headers['access-control-allow-origin'],
      ).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
