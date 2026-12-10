import { validateEnvironment } from './environment';
import { validateTestDatabase } from '../../scripts/test-database';

describe('Environment boundaries', () => {
  const base = { DATABASE_URL: 'postgresql://localhost/development', NODE_ENV: 'test' };
  it('rejects invalid integration flags and mixed real providers/sandbox identity', () => {
    for (const key of ['WISHLIST_G6_APPROVED', 'WISHLIST_G6_QUANTITY_APPROVED', 'CHECKOUT_G6_INTEGRATION_APPROVED',
      'CHECKOUT_G6_PRICE_APPROVED', 'CHECKOUT_G6_QUANTITY_APPROVED', 'G2_SHIPPING_QUOTES_INTEGRATION_APPROVED',
      'CSAT_ENABLED', 'CSAT_INTEGRATION_APPROVED', 'CSAT_PROMPT_APPROVED']) {
      expect(() => validateEnvironment({ ...base, [key]: 'yes' })).toThrow();
    }
    expect(() => validateEnvironment({ ...base, WISHLIST_SOURCE: 'other' })).toThrow();
    const sandbox = { ...base, H3_SANDBOX_ENABLED: 'true', H3_JWT_SECRET: 'synthetic-test-only-'.repeat(3) };
    expect(() => validateEnvironment({ ...sandbox, WISHLIST_SOURCE: 'real' })).toThrow();
    expect(() => validateEnvironment({ ...sandbox, CSAT_ENABLED: 'true' })).toThrow();
  });
  it('keeps sandbox off by default and supports existing CORS variable', () => {
    expect(validateEnvironment({ ...base, CORS_ORIGINS: 'http://localhost:3000' }))
      .toMatchObject({ H3_SANDBOX_ENABLED: false, CORS_ORIGINS: ['http://localhost:3000'],
         CHECKOUT_SALES_SOURCE: 'mock', CHECKOUT_G6_SOURCE: 'mock', CHECKOUT_G6_INTEGRATION_APPROVED: 'false',
         CHECKOUT_COMMERCE_SOURCE: 'mock',
        CHECKOUT_G6_PRICE_APPROVED: 'false', CHECKOUT_G6_QUANTITY_APPROVED: 'false',
         G5_SALES_INTEGRATION_APPROVED: 'false', G5_CONTRACT_PRODUCT_FALLBACK_ENABLED: 'false', CATALOG_CACHE_TTL_MS: 0,
         REORDER_ENABLED: false, REORDER_SOURCE: 'mock', REORDER_G6_INTEGRATION_APPROVED: 'false' });
  });
  it('keeps temporary QA diagnostics off by default and validates its opt-in flag', () => {
    expect(validateEnvironment(base)).toMatchObject({ QA_DIAGNOSTIC_LOGS_ENABLED: false });
    expect(validateEnvironment({ ...base, QA_DIAGNOSTIC_LOGS_ENABLED: 'true' }))
      .toMatchObject({ QA_DIAGNOSTIC_LOGS_ENABLED: true });
    expect(() => validateEnvironment({ ...base, QA_DIAGNOSTIC_LOGS_ENABLED: 'yes' })).toThrow(/QA_DIAGNOSTIC_LOGS_ENABLED/u);
  });
  it('requires independent F-031 gates, G5 ownership and the pinned G6 grant for REAL recompra', () => {
    const realReorder = {
      ...base, NODE_ENV: 'development', USE_MOCKS: 'false', AUTH_ENABLED: 'true',
      G7_API_URL: 'https://g7.example.test/api/v1', G1_WEB_ORIGIN: 'https://g1.example.test',
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      AUTH_SESSION_KEY: Buffer.alloc(32, 7).toString('base64'),
      ORDERS_SOURCE: 'real', G5_SALES_INTEGRATION_APPROVED: 'true', VENTAS_BASE_URL: 'https://g5.example.test',
      REORDER_ENABLED: 'true', REORDER_SOURCE: 'g6', REORDER_G6_INTEGRATION_APPROVED: 'true',
      REORDER_G6_PRICE_APPROVED: 'true', REORDER_G6_QUANTITY_APPROVED: 'true',
      REORDER_G6_CONTRACT_VERSION: '0.7.0-rc.3', REORDER_G6_CONTRACT_BLOB: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
      PRODUCTOS_BASE_URL: 'https://g6.example.test', G7_TOKEN_URL: 'https://g7.example.test/api/v1/auth/token',
      PRODUCTOS_CLIENT_SECRET: 'synthetic-reorder-client-secret-only', WISHLIST_COMMERCE_AUTH_MODE: 'client-credentials',
    };
    expect(validateEnvironment(realReorder)).toMatchObject({ REORDER_SOURCE: 'g6', REORDER_ENABLED: true });
    expect(() => validateEnvironment({ ...realReorder, REORDER_G6_QUANTITY_APPROVED: 'false',
      CHECKOUT_G6_INTEGRATION_APPROVED: 'true', CHECKOUT_G6_PRICE_APPROVED: 'true', CHECKOUT_G6_QUANTITY_APPROVED: 'true' }))
      .toThrow(/separate F-031 approvals/u);
    expect(() => validateEnvironment({ ...realReorder, REORDER_G6_CONTRACT_BLOB: 'wrong' })).toThrow(/pinned/u);
  });
  it('keeps G5/inbox as the default tracking source and gates G2 selection', () => {
    expect(validateEnvironment(base)).toMatchObject({
      ORDERS_TRACKING_SOURCE: 'g5-inbox', G2_TRACKING_INTEGRATION_APPROVED: 'false', G2_TRACKING_TIMEOUT_MS: 5000,
    });
    expect(() => validateEnvironment({ ...base, ORDERS_TRACKING_SOURCE: 'g2' })).toThrow(/explicit G2 approval/u);
    const approved = {
      ...base, NODE_ENV: 'development', USE_MOCKS: 'false', AUTH_ENABLED: 'true',
      G7_API_URL: 'https://g7.example.test/api/v1', G1_WEB_ORIGIN: 'https://g1.example.test',
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      AUTH_SESSION_KEY: Buffer.alloc(32, 7).toString('base64'),
      ORDERS_SOURCE: 'real', G5_SALES_INTEGRATION_APPROVED: 'true', VENTAS_BASE_URL: 'https://g5.example.test',
      ORDERS_TRACKING_SOURCE: 'g2', G2_TRACKING_INTEGRATION_APPROVED: 'true',
      G2_DISPATCH_API_URL: 'https://g2.example.test/api/v1', G7_DISPATCH_CLIENT_ID: 'dispatch-client',
      G7_DISPATCH_CLIENT_SECRET: 'synthetic-dispatch-secret-'.repeat(2),
    };
    expect(validateEnvironment(approved)).toMatchObject({ ORDERS_TRACKING_SOURCE: 'g2', G2_TRACKING_INTEGRATION_APPROVED: 'true' });
    expect(() => validateEnvironment({ ...approved, G2_DISPATCH_API_URL: 'http://g2.example.test/api/v1' })).toThrow(/HTTPS \/api\/v1/u);
    expect(() => validateEnvironment({ ...approved, USE_MOCKS: 'true' })).toThrow(/USE_MOCKS=false/u);
  });
  it('limits the G6 read-only checkout mode to local mock environments or explicitly approved QA/production', () => {
    expect(validateEnvironment({ ...base, USE_MOCKS: 'true', CHECKOUT_COMMERCE_SOURCE: 'g6' }))
      .toMatchObject({ CHECKOUT_COMMERCE_SOURCE: 'g6', USE_MOCKS: true });
    expect(() => validateEnvironment({ ...base, CHECKOUT_COMMERCE_SOURCE: 'other' })).toThrow();
    expect(() => validateEnvironment({ ...base, USE_MOCKS: 'false', CHECKOUT_COMMERCE_SOURCE: 'g6' })).toThrow();
    expect(() => validateEnvironment({ ...base, NODE_ENV: 'production', USE_MOCKS: 'true', CHECKOUT_COMMERCE_SOURCE: 'g6' })).toThrow();

    const approvedRenderQa = {
      ...base,
      NODE_ENV: 'production',
      USE_MOCKS: 'false',
      AUTH_ENABLED: 'true',
      G7_API_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1',
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      G1_WEB_ORIGIN: 'https://g1-marketplace-frontend.vercel.app',
      AUTH_SESSION_KEY: `${'s'.repeat(43)}=`,
      CHECKOUT_ADDRESS_SOURCE: 'g7',
      CHECKOUT_SALES_SOURCE: 'g5',
      G5_SALES_INTEGRATION_APPROVED: 'true',
      G7_SERVICE_CLIENT_ID: 'modulo-marketplace',
      G7_SERVICE_CLIENT_SECRET: 'g'.repeat(43),
      VENTAS_BASE_URL: 'https://g5-api-gateway.onrender.com',
      CHECKOUT_COMMERCE_SOURCE: 'g6',
      CHECKOUT_G6_READONLY_APPROVED: 'true',
      CHECKOUT_G6_SKU: 'ADI-ENT22-AZU-M',
      CHECKOUT_G6_PRODUCT_ID: '32a4172c-81b2-b643-1d0f-ae66f627f2ef',
      PRODUCTOS_AUTH_MODE: 'client-credentials',
      PRODUCTOS_BASE_URL: 'https://apim-g6-productos-chile.azure-api.net',
      G7_TOKEN_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth/token',
      PRODUCTOS_CLIENT_SECRET: 'p'.repeat(43),
      PRODUCTOS_TIMEOUT_MS: '15000',
      PRODUCTOS_PRICE_INTEGRATION_APPROVED: 'true',
      PRODUCTOS_AVAILABILITY_INTEGRATION_APPROVED: 'true',
      PRODUCTOS_COMMERCE_CONTRACT_VERSION: '0.7.0-rc.3',
      PRODUCTOS_COMMERCE_CONTRACT_BLOB: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
    };
    expect(validateEnvironment(approvedRenderQa)).toMatchObject({
      CHECKOUT_COMMERCE_SOURCE: 'g6',
      CHECKOUT_G6_READONLY_APPROVED: 'true',
      CHECKOUT_SALES_SOURCE: 'g5',
    });
    expect(() => validateEnvironment({ ...approvedRenderQa, CHECKOUT_G6_READONLY_APPROVED: 'false' })).toThrow();
    expect(() => validateEnvironment({ ...approvedRenderQa, PRODUCTOS_COMMERCE_CONTRACT_VERSION: '0.6.0' })).toThrow();
    expect(() => validateEnvironment({ ...approvedRenderQa, CHECKOUT_G6_SKU: '' })).toThrow();
  });
  it('requires explicit G5, G6 commerce, promotions and bounded fixture gates for full checkout', () => {
    const approved = {
      ...base,
      NODE_ENV: 'production', USE_MOCKS: 'false', AUTH_ENABLED: 'true',
      G7_API_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1',
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      G1_WEB_ORIGIN: 'https://g1-marketplace-frontend.vercel.app', AUTH_SESSION_KEY: `${'s'.repeat(43)}=`,
      CHECKOUT_ADDRESS_SOURCE: 'g7', CHECKOUT_SALES_SOURCE: 'g5', G5_SALES_INTEGRATION_APPROVED: 'true',
      G7_SERVICE_CLIENT_ID: 'modulo-marketplace', G7_SERVICE_CLIENT_SECRET: 'g'.repeat(43),
      VENTAS_BASE_URL: 'https://g5-api-gateway.onrender.com',
      CHECKOUT_COMMERCE_SOURCE: 'g6-checkout', CHECKOUT_G6_INTEGRATION_APPROVED: 'true',
      G2_SHIPPING_QUOTES_INTEGRATION_APPROVED: 'true',
      G2_DISPATCH_API_URL: 'https://g2.example.test/api/v1',
      CHECKOUT_G6_SOURCE: 'real', CHECKOUT_G6_PRICE_APPROVED: 'true', CHECKOUT_G6_QUANTITY_APPROVED: 'true',
      PRODUCTOS_PRICE_INTEGRATION_APPROVED: 'true', PRODUCTOS_AVAILABILITY_INTEGRATION_APPROVED: 'true',
      CHECKOUT_G6_SKU: 'ADI-ENT22-AZU-M', CHECKOUT_G6_PRODUCT_ID: '32a4172c-81b2-b643-1d0f-ae66f627f2ef',
      CHECKOUT_G6_CONTRACT_VERSION: '0.7.0-rc.3', CHECKOUT_G6_CONTRACT_BLOB: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
      PRODUCTOS_AUTH_MODE: 'client-credentials', PRODUCTOS_BASE_URL: 'https://g6.example',
      G7_TOKEN_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth/token', PRODUCTOS_CLIENT_SECRET: 'p'.repeat(43),
      PRODUCTOS_TIMEOUT_MS: '5000', PRODUCTOS_COMMERCE_CONTRACT_VERSION: '0.7.0-rc.3',
      PRODUCTOS_COMMERCE_CONTRACT_BLOB: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
      CATALOG_INTEGRATION_APPROVED: 'true', PRODUCTOS_PROMOTIONS_INTEGRATION_APPROVED: 'true',
      PRODUCTOS_PROMOTIONS_SCOPE_APPROVED: 'true',
    };
    expect(validateEnvironment(approved).CHECKOUT_COMMERCE_SOURCE).toBe('g6-checkout');
    expect(validateEnvironment(approved).CHECKOUT_G6_MULTILINE_ENABLED).toBe('false');
    const multiline = {
      ...approved, CHECKOUT_G6_MULTILINE_ENABLED: 'true', CHECKOUT_G6_SKU: undefined, CHECKOUT_G6_PRODUCT_ID: undefined,
    };
    expect(validateEnvironment(multiline).CHECKOUT_G6_MULTILINE_ENABLED).toBe('true');
    expect(() => validateEnvironment({ ...multiline, CHECKOUT_G6_QUANTITY_APPROVED: 'false' }))
      .toThrow(/explicit approval for pricing and quantity verification/u);
    expect(() => validateEnvironment({ ...multiline, CHECKOUT_G6_MULTILINE_ENABLED: 'false' }))
      .toThrow(/Single-SKU G6 checkout/u);
    expect(() => validateEnvironment({
      ...approved, G7_SERVICE_CLIENT_ID: undefined, G7_SERVICE_CLIENT_SECRET: undefined,
      G7_DISPATCH_CLIENT_ID: 'legacy-alias', G7_DISPATCH_CLIENT_SECRET: 'd'.repeat(43),
    })).toThrow(/G7 service credentials/u);
    expect(validateEnvironment({ ...approved, CHECKOUT_G5_TEST_FIXTURE: 'not-used' }).CHECKOUT_COMMERCE_SOURCE)
      .toBe('g6-checkout');
    expect(() => validateEnvironment({ ...approved, PRODUCTOS_PROMOTIONS_SCOPE_APPROVED: 'false' })).toThrow();
  });
  it('does not enable multiline checkout in mock or read-only modes', () => {
    for (const source of ['mock', 'g6']) {
      expect(() => validateEnvironment({ ...base, CHECKOUT_COMMERCE_SOURCE: source, CHECKOUT_G6_MULTILINE_ENABLED: 'true' }))
        .toThrow('CHECKOUT_G6_MULTILINE_ENABLED requires g6-checkout with USE_MOCKS=false');
    }
    expect(() => validateEnvironment({ ...base, CHECKOUT_G6_MULTILINE_ENABLED: 'yes' }))
      .toThrow('CHECKOUT_G6_MULTILINE_ENABLED must be true or false');
  });
  it('keeps G2 shipping approval specific to full G6 checkout and bounds its timeout', () => {
    expect(() => validateEnvironment({
      ...base, USE_MOCKS: 'true', CHECKOUT_COMMERCE_SOURCE: 'g6',
      G2_SHIPPING_QUOTES_INTEGRATION_APPROVED: 'true',
    })).toThrow('G2 shipping quote approval requires CHECKOUT_COMMERCE_SOURCE=g6-checkout');
    expect(() => validateEnvironment({ ...base, G2_SHIPPING_QUOTES_TIMEOUT_MS: '99' }))
      .toThrow('G2_SHIPPING_QUOTES_TIMEOUT_MS must be an integer between 100 and 30000');
    expect(validateEnvironment(base))
      .toMatchObject({ G2_SHIPPING_QUOTES_INTEGRATION_APPROVED: 'false', G2_SHIPPING_QUOTES_TIMEOUT_MS: 5000 });
  });
  it('allows the public catalog cache to be disabled or bounded to five minutes', () => {
    expect(validateEnvironment({ ...base, CATALOG_CACHE_TTL_MS: '0' }).CATALOG_CACHE_TTL_MS).toBe(0);
    expect(validateEnvironment({ ...base, CATALOG_CACHE_TTL_MS: '300000' }).CATALOG_CACHE_TTL_MS).toBe(300000);
    for (const ttl of ['abc', -1, 1, 999, 300001, 1.5]) {
      expect(() => validateEnvironment({ ...base, CATALOG_CACHE_TTL_MS: ttl })).toThrow();
    }
  });
  it.each(['production', '', undefined])('rejects sandbox for NODE_ENV=%s', (environment) => {
    expect(() => validateEnvironment({ ...base, NODE_ENV: environment, H3_SANDBOX_ENABLED: 'true', H3_JWT_SECRET: 'x'.repeat(32) })).toThrow();
  });
  it.each(['*', 'https://example.com/path', 'file:///test'])('rejects invalid origin %s', (origin) => {
    expect(() => validateEnvironment({ ...base, CORS_ALLOWED_ORIGINS: origin })).toThrow();
  });
  it('normalizes cart mocks and preserves authentication settings', () => {
    expect(validateEnvironment({ ...base, USE_MOCKS: 'FALSE', AUTH_ISSUER: 'https://auth.example',
      AUTH_JWKS_URL: 'https://auth.example/jwks', HTTP_TIMEOUT_MS: '1500' })).toMatchObject({
      USE_MOCKS: false, AUTH_ISSUER: 'https://auth.example',
      AUTH_JWKS_URL: 'https://auth.example/jwks', HTTP_TIMEOUT_MS: 1500,
    });
    expect(validateEnvironment(base)).toMatchObject({ USE_MOCKS: false,
      AUTH_ISSUER: 'http://127.0.0.1:4010', AUTH_JWKS_URL: 'http://127.0.0.1:4010/jwks' });
  });
  it('requires an adequate sandbox secret', () => {
    expect(() => validateEnvironment({ ...base, H3_SANDBOX_ENABLED: 'true', H3_JWT_SECRET: 'short' })).toThrow();
  });
  it('keeps the RabbitMQ consumer disabled by default and requires a private URL when enabled', () => {
    expect(validateEnvironment(base)).toMatchObject({
      SECURITY_EVENTS_ENABLED: false,
      SECURITY_EVENTS_PREFETCH: 1,
      SECURITY_EVENTS_MAX_RETRIES: 3,
      SECURITY_EVENTS_BACKOFF_BASE_MS: 1000,
      SECURITY_EVENTS_BACKOFF_MAX_MS: 30000,
    });
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_ENABLED: 'true' })).toThrow(
      'RABBITMQ_URL is required when SECURITY_EVENTS_ENABLED=true',
    );
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_ENABLED: 'true',
      RABBITMQ_URL: 'amqps://user:secret@broker.example/vhost' })).toThrow(
      'SECURITY_EVENTS_MAX_RETRIES must be explicitly configured when SECURITY_EVENTS_ENABLED=true',
    );
  });
  it('validates RabbitMQ transport security and bounded consumer prefetch', () => {
    expect(validateEnvironment({ ...base, SECURITY_EVENTS_ENABLED: 'true',
      RABBITMQ_URL: 'amqps://user:secret@broker.example/vhost',
      SECURITY_EVENTS_MAX_RETRIES: '3',
      SECURITY_EVENTS_BACKOFF_BASE_MS: '1000',
      SECURITY_EVENTS_BACKOFF_MAX_MS: '30000' }))
      .toMatchObject({ SECURITY_EVENTS_ENABLED: true });
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_ENABLED: 'true',
      RABBITMQ_URL: 'amqps://user:secret@broker.example/vhost' })).toThrow(
      'SECURITY_EVENTS_MAX_RETRIES must be explicitly configured when SECURITY_EVENTS_ENABLED=true',
    );
    expect(() => validateEnvironment({ ...base, NODE_ENV: 'production', SECURITY_EVENTS_ENABLED: 'true',
      RABBITMQ_URL: 'amqp://user:secret@broker.example/vhost',
      SECURITY_EVENTS_MAX_RETRIES: '3',
      SECURITY_EVENTS_BACKOFF_BASE_MS: '1000',
      SECURITY_EVENTS_BACKOFF_MAX_MS: '30000' })).toThrow('must use TLS');
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_PREFETCH: '0' })).toThrow();
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_MAX_RETRIES: '0' })).toThrow();
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_BACKOFF_BASE_MS: '0' })).toThrow();
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_BACKOFF_MAX_MS: '999' })).toThrow();
  });
  it('normalizes bounded RabbitMQ retry and backoff settings', () => {
    expect(validateEnvironment(base)).toMatchObject({
      SECURITY_EVENTS_MAX_RETRIES: 3,
      SECURITY_EVENTS_BACKOFF_BASE_MS: 1000,
      SECURITY_EVENTS_BACKOFF_MAX_MS: 30000,
    });
    expect(validateEnvironment({ ...base, SECURITY_EVENTS_MAX_RETRIES: '4',
      SECURITY_EVENTS_BACKOFF_BASE_MS: '500', SECURITY_EVENTS_BACKOFF_MAX_MS: '8000' }))
      .toMatchObject({ SECURITY_EVENTS_MAX_RETRIES: 4, SECURITY_EVENTS_BACKOFF_BASE_MS: 500,
        SECURITY_EVENTS_BACKOFF_MAX_MS: 8000 });
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_MAX_RETRIES: '0' })).toThrow();
    expect(() => validateEnvironment({ ...base, SECURITY_EVENTS_BACKOFF_MAX_MS: '500' })).toThrow();
  });
  it('preserves develop production mock restrictions and requires explicit production auth', () => {
    expect(() => validateEnvironment({ ...base, NODE_ENV: 'production', USE_MOCKS: 'true' })).toThrow();
    expect(() => validateEnvironment({ ...base, NODE_ENV: 'production', ORDERS_SOURCE: 'mock' })).toThrow();
    expect(validateEnvironment({ ...base, NODE_ENV: 'production' })).toMatchObject({
      USE_MOCKS: false, ORDERS_SOURCE: 'unconfigured', AUTH_ISSUER: '', AUTH_JWKS_URL: '',
    });
  });
  it('rejects invalid mock switches, order source and HTTP timeouts', () => {
    expect(() => validateEnvironment({ ...base, USE_MOCKS: 'maybe' })).toThrow();
    expect(() => validateEnvironment({ ...base, ORDERS_SOURCE: 'unknown' })).toThrow();
    for (const timeout of ['abc', 0, 1.5, 30001]) {
      expect(() => validateEnvironment({ ...base, HTTP_TIMEOUT_MS: timeout })).toThrow();
    }
  });
  it.each([undefined, 'postgresql://remote/marketplace_h3_test', 'postgresql://localhost/development',
    'postgresql://localhost/marketplace_h3_test?schema=other'])('rejects unsafe test database %s', (url) => {
    expect(() => validateTestDatabase({ TEST_DATABASE_URL: url })).toThrow();
  });
  it('rejects development database aliases even with different credentials', () => {
    expect(() => validateTestDatabase({
      TEST_DATABASE_URL: 'postgresql://a@127.0.0.1:55432/marketplace_h3_test',
      DATABASE_URL: 'postgresql://b@localhost:55432/marketplace_h3_test',
    })).toThrow();
  });
  it('accepts the dedicated local database', () => {
    const url = 'postgresql://localhost:55432/marketplace_h3_test';
    expect(validateTestDatabase({ TEST_DATABASE_URL: url, DATABASE_URL: base.DATABASE_URL })).toBe(url);
  });
  const g7 = { ...base, AUTH_ENABLED: 'true', G7_API_URL: 'https://g7.example/api/v1',
    G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key', G1_WEB_ORIGIN: 'https://g1.example',
    AUTH_SESSION_KEY: Buffer.alloc(32, 1).toString('base64') };
  it('derives G7 issuer and JWKS without inheriting the local mock issuer', () => {
    expect(validateEnvironment(g7)).toMatchObject({ AUTH_ENABLED: 'true',
      AUTH_ISSUER: 'https://g7.example/api/v1/auth', AUTH_JWKS_URL: 'https://g7.example/api/v1/auth/.well-known/jwks.json' });
    expect(validateEnvironment({ ...g7, G7_API_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1' }))
      .toMatchObject({ AUTH_ISSUER: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth',
        AUTH_JWKS_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth/.well-known/jwks.json' });
    expect(() => validateEnvironment({ ...g7, G7_APIM_SUBSCRIPTION_KEY: '' })).toThrow(/G7_APIM_SUBSCRIPTION_KEY/u);
  });
  it('requires a private encryption key and explicit web origin for sessions', () => {
    expect(() => validateEnvironment({ ...g7, AUTH_SESSION_KEY: '' })).toThrow();
    expect(() => validateEnvironment({ ...g7, G1_WEB_ORIGIN: 'https://g1.example/path' })).toThrow();
    expect(() => validateEnvironment({ ...g7, HTTP_TIMEOUT_MS: '30000' })).toThrow();
  });
  it('validates independent checkout timeouts without relaxing the G7 user-session limit', () => {
    expect(validateEnvironment(g7)).toMatchObject({ G5_SALES_TIMEOUT_MS: 30_000, G7_SERVICE_TOKEN_TIMEOUT_MS: 15_000 });
    expect(validateEnvironment({ ...g7, HTTP_TIMEOUT_MS: '5000', G5_SALES_TIMEOUT_MS: '60000', G7_SERVICE_TOKEN_TIMEOUT_MS: '25000' }))
      .toMatchObject({ HTTP_TIMEOUT_MS: 5_000, G5_SALES_TIMEOUT_MS: 60_000, G7_SERVICE_TOKEN_TIMEOUT_MS: 25_000 });
    expect(() => validateEnvironment({ ...g7, G5_SALES_TIMEOUT_MS: '60001' })).toThrow(/G5_SALES_TIMEOUT_MS/);
    expect(() => validateEnvironment({ ...g7, G7_SERVICE_TOKEN_TIMEOUT_MS: '10.5' })).toThrow(/G7_SERVICE_TOKEN_TIMEOUT_MS/);
    expect(() => validateEnvironment({ ...g7, HTTP_TIMEOUT_MS: '5800', G5_SALES_TIMEOUT_MS: '30000' })).toThrow(/G7 session flow/);
  });
  it('enables G5 checkout only with G7 service credentials, live auth, G7 addresses and explicit approval', () => {
    const g5 = {
      ...g7,
      USE_MOCKS: 'false',
      CHECKOUT_ADDRESS_SOURCE: 'g7',
      CHECKOUT_SALES_SOURCE: 'g5',
      G5_SALES_INTEGRATION_APPROVED: 'true',
      G7_SERVICE_CLIENT_ID: 'modulo-marketplace',
      G7_SERVICE_CLIENT_SECRET: 'synthetic-only-service-secret-value-123456',
      VENTAS_BASE_URL: 'https://g5-api-gateway.example',
    };
    expect(validateEnvironment(g5)).toMatchObject({ CHECKOUT_SALES_SOURCE: 'g5', G5_SALES_INTEGRATION_APPROVED: 'true' });
    expect(() => validateEnvironment({ ...g5, USE_MOCKS: 'true' })).toThrow();
    expect(() => validateEnvironment({ ...g5, G5_SALES_INTEGRATION_APPROVED: 'false' })).toThrow();
    expect(() => validateEnvironment({ ...g5, CHECKOUT_ADDRESS_SOURCE: 'fixture' })).toThrow();
    expect(() => validateEnvironment({ ...g5, G7_SERVICE_CLIENT_SECRET: '' })).toThrow();
    expect(() => validateEnvironment({ ...g5, VENTAS_BASE_URL: 'http://g5.example' })).toThrow();
    const fixture = {
      customerId: '11111111-1111-4111-8111-111111111111', sku: 'SKU-TEST', productId: 'PROD-TEST',
      unitPriceCents: 1500, shippingCents: 0, paymentMethod: 'SIMULADO', expiresAt: '2030-01-01T18:00:00.000Z',
    };
    const trial = { ...g5, NODE_ENV: 'production', CHECKOUT_G5_TEST_FIXTURE: JSON.stringify(fixture) };
    expect(validateEnvironment(trial)).toMatchObject({ USE_MOCKS: false, CHECKOUT_SALES_SOURCE: 'g5' });
    expect(() => validateEnvironment({ ...trial, USE_MOCKS: 'true' })).toThrow();
    expect(() => validateEnvironment({ ...trial, CHECKOUT_SALES_SOURCE: 'mock' })).toThrow(/CHECKOUT_G5_TEST_FIXTURE/);
    expect(() => validateEnvironment({ ...trial, G5_CONTRACT_PRODUCT_FALLBACK_ENABLED: 'true' })).toThrow(/CHECKOUT_G5_TEST_FIXTURE/);
    expect(() => validateEnvironment({ ...trial, CHECKOUT_G5_TEST_FIXTURE: JSON.stringify({ ...fixture, unitPriceCents: -1 }) }))
      .toThrow(/CHECKOUT_G5_TEST_FIXTURE/);
  });
  it('keeps G6 checkout disabled by default and requires separate approval, contract pin and service credentials for REAL', () => {
    const g6 = {
      ...base,
      CHECKOUT_G6_SOURCE: 'real',
      CHECKOUT_G6_INTEGRATION_APPROVED: 'true',
      CHECKOUT_G6_PRICE_APPROVED: 'true',
      CHECKOUT_G6_QUANTITY_APPROVED: 'true',
      CHECKOUT_G6_CONTRACT_VERSION: '0.7.0-rc.3',
      CHECKOUT_G6_CONTRACT_BLOB: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
      PRODUCTOS_BASE_URL: 'https://g6.example.test',
      G7_TOKEN_URL: 'https://g7.example.test/api/v1/auth/token',
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      PRODUCTOS_CLIENT_SECRET: 'synthetic-only-secret-value-long-enough-for-validation',
      WISHLIST_COMMERCE_AUTH_MODE: 'client-credentials',
    };
    expect(() => validateEnvironment({ ...g6, USE_MOCKS: 'true' })).toThrow(/USE_MOCKS=false/);
    expect(validateEnvironment({ ...g6, USE_MOCKS: 'false' })).toMatchObject({
      CHECKOUT_G6_SOURCE: 'real',
      CHECKOUT_G6_INTEGRATION_APPROVED: 'true',
      CHECKOUT_G6_PRICE_APPROVED: 'true',
      CHECKOUT_G6_QUANTITY_APPROVED: 'true',
    });
    const implicitClientCredentials: Record<string, unknown> = { ...g6, USE_MOCKS: 'false' };
    delete implicitClientCredentials.WISHLIST_COMMERCE_AUTH_MODE;
    delete implicitClientCredentials.G7_APIM_SUBSCRIPTION_KEY;
    expect(() => validateEnvironment(implicitClientCredentials)).toThrow(/G7_APIM_SUBSCRIPTION_KEY/u);
    implicitClientCredentials.G7_APIM_SUBSCRIPTION_KEY = 'synthetic-apim-key';
    expect(validateEnvironment(implicitClientCredentials)).toMatchObject({ CHECKOUT_G6_SOURCE: 'real' });
    expect(() => validateEnvironment({ ...g6, USE_MOCKS: 'false', CHECKOUT_G6_PRICE_APPROVED: 'false' })).toThrow(/explicit approval/);
    expect(() => validateEnvironment({ ...g6, USE_MOCKS: 'false', CHECKOUT_G6_CONTRACT_BLOB: 'wrong' })).toThrow(/pinned/);
    expect(() => validateEnvironment({ ...g6, USE_MOCKS: 'false', WISHLIST_COMMERCE_AUTH_MODE: 'service-token' })).toThrow(/client-credentials/);
  });
  it('rejects mixing real G7 sessions with mock identity', () => {
    expect(() => validateEnvironment({ ...g7, H3_AUTH_MOCK: 'true' })).toThrow();
    expect(() => validateEnvironment({ ...g7, H3_SANDBOX_ENABLED: 'true', H3_JWT_SECRET: 'x'.repeat(32) })).toThrow();
  });
  it('requires HTTPS for production web and provider endpoints', () => {
    expect(() => validateEnvironment({ ...g7, NODE_ENV: 'production', G7_API_URL: 'http://localhost:4012/api/v1' })).toThrow();
    expect(() => validateEnvironment({ ...g7, NODE_ENV: 'production', G1_WEB_ORIGIN: 'http://127.0.0.1:3000' })).toThrow();
  });
  it('keeps introspection gated and requires private service credentials when enabled', () => {
    expect(validateEnvironment(g7).G7_INTROSPECTION_ENABLED).toBeUndefined();
    expect(() => validateEnvironment({ ...base, G7_INTROSPECTION_ENABLED: 'true' })).toThrow();
    expect(() => validateEnvironment({ ...g7, G7_INTROSPECTION_ENABLED: 'true' })).toThrow();
    expect(() => validateEnvironment({ ...g7, G7_INTROSPECTION_ENABLED: 'true',
      G7_SERVICE_CLIENT_ID: 'fixture-client', G7_SERVICE_CLIENT_SECRET: 'short' })).toThrow();
    expect(() => validateEnvironment({ ...g7, G7_INTROSPECTION_ENABLED: 'maybe' })).toThrow();
    expect(validateEnvironment({ ...g7, G7_INTROSPECTION_ENABLED: 'true',
      G7_SERVICE_CLIENT_ID: 'fixture-client', G7_SERVICE_CLIENT_SECRET: 'x'.repeat(43) }))
      .toMatchObject({ G7_INTROSPECTION_ENABLED: 'true' });
  });
});
