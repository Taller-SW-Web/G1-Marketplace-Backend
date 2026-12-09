import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { CartController } from '../src/cart/cart.controller';
import { CartService } from '../src/cart/cart.service';
import { CartPricingService } from '../src/cart/cart-pricing.service';
import { ApiError } from '../src/http/api-error';
import { AuthGuard } from '../src/security/auth.guard';
import { OptionalAuthGuard } from '../src/security/optional-auth.guard';

describe('CartController (e2e)', () => {
  let app: INestApplication;
  const mockCartService = {
    addItemToCart: jest.fn(),
    getCurrentCart: jest.fn(),
    updateItemQuantity: jest.fn(),
    removeItemFromCart: jest.fn(),
    mergeAnonymousCart: jest.fn(),
    moveItemToWishlist: jest.fn(),
    getAnonymousCartItems: jest.fn(),
    getActiveItemForCustomer: jest.fn(),
    getCurrentItemQuantity: jest.fn(),
  };
  // Precio vigente confirmado (el servicio real consulta a G6; aquí se simula su respuesta).
  const confirmedQuote = { amount: 259, currency: 'PEN', version: 7 };
  const mockPricing = {
    quote: jest.fn(),
    tryQuote: jest.fn(),
    assertAvailableForCart: jest.fn(),
    checkAvailability: jest.fn(),
    enrichCartSnapshot: jest.fn(),
    verifySkuBelongsToProduct: jest.fn(),
    verifyProductEligibleForWishlist: jest.fn(),
    resolveSimpleProductSku: jest.fn(),
  };

  const issuer = 'http://127.0.0.1:4010';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'test-key-cart';
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };

  const makeValidToken = (sub: string, expSecondsFromNow = 300) => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString(
      'base64url',
    );
    const issuedAt = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(
      JSON.stringify({
        iss: issuer,
        sub,
        tipo: 'acceso',
        iat: issuedAt,
        exp: issuedAt + expSecondsFromNow,
      }),
    ).toString('base64url');
    const signingInput = `${header}.${claims}`;
    const signature = sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url');
    return `${signingInput}.${signature}`;
  };

  beforeAll(async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/jwks')) {
        return {
          ok: true,
          json: async () => ({ keys: [jwk] }),
        } as Response;
      }
      return { ok: false } as Response;
    });

    const mockConfigService = {
      get: (key: string, fallback?: unknown) => {
        const map: Record<string, unknown> = {
          AUTH_ISSUER: issuer,
          AUTH_JWKS_URL: 'http://127.0.0.1:4010/jwks',
          HTTP_TIMEOUT_MS: 3000,
        };
        return map[key] ?? fallback;
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [CartController],
      providers: [
        { provide: CartService, useValue: mockCartService },
        { provide: CartPricingService, useValue: mockPricing },
        { provide: ConfigService, useValue: mockConfigService },
        AuthGuard,
        OptionalAuthGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPricing.quote.mockResolvedValue(confirmedQuote);
    mockPricing.tryQuote.mockResolvedValue(confirmedQuote);
    mockPricing.assertAvailableForCart.mockResolvedValue(undefined);
    mockPricing.checkAvailability.mockResolvedValue(undefined);
    mockPricing.enrichCartSnapshot.mockImplementation(async (snapshot) => snapshot);
    mockPricing.verifySkuBelongsToProduct.mockResolvedValue(undefined);
    mockPricing.verifyProductEligibleForWishlist.mockResolvedValue(undefined);
    mockPricing.resolveSimpleProductSku.mockResolvedValue('ADI-SIMPLE-01');
    mockCartService.getAnonymousCartItems.mockResolvedValue([]);
    mockCartService.getActiveItemForCustomer.mockResolvedValue(null);
    mockCartService.getCurrentItemQuantity.mockResolvedValue(1);
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/jwks')) {
        return {
          ok: true,
          json: async () => ({ keys: [jwk] }),
        } as Response;
      }
      return { ok: false } as Response;
    });
  });

  it('POST /api/v1/carts/current/items adds item and sets session cookie when unauthenticated', async () => {
    mockCartService.addItemToCart.mockResolvedValue({
      status: 201,
      code: 'ITEM_CREATED',
      data: {
        cartId: 'cart-123',
        version: 1,
        items: [{ sku: 'SKU-001', quantity: 1 }],
      },
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ sku: 'SKU-001', quantity: 1 })
      .expect(201);

    expect(res.body.status).toBe('ITEM_CREATED');
    expect(res.body.data.items[0].sku).toBe('SKU-001');
    expect(res.headers['set-cookie']).toBeDefined();
    expect(res.headers['set-cookie'][0]).toContain('cart_session=');
  });

  it('DELETE of an absent item without a cart does not mint a guest session cookie', async () => {
    mockCartService.removeItemFromCart.mockResolvedValue({ mutated: false, version: null });

    const res = await request(app.getHttpServer())
      .delete('/api/v1/carts/current/items/SKU-ABSENT')
      .expect(204);

    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['x-cart-version']).toBeUndefined();
    expect(mockCartService.removeItemFromCart).toHaveBeenCalledWith({
      sessionHash: undefined,
      customerId: undefined,
      sku: 'SKU-ABSENT',
      expectedVersion: undefined,
    });
  });

  it('adds the item with the confirmed price quote, never with a fallback price', async () => {
    mockCartService.addItemToCart.mockResolvedValue({
      status: 201,
      code: 'ITEM_CREATED',
      data: { cartId: 'cart-123', version: 1, items: [] },
    });

    await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ sku: 'ADI-IG7760-42', productId: 'prod-1', quantity: 1 })
      .expect(201);

    expect(mockPricing.quote).toHaveBeenCalledWith('ADI-IG7760-42', 'prod-1');
    const quoteArg = mockCartService.addItemToCart.mock.calls[0][1];
    await expect(quoteArg('ADI-IG7760-42', 1)).resolves.toEqual(confirmedQuote);
  });

  it('does not add the item when the price cannot be confirmed (503 COMMERCE_DATA_UNAVAILABLE)', async () => {
    mockPricing.quote.mockRejectedValue(
      new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos confirmar el precio de este producto'),
    );

    const res = await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ sku: 'ADI-IG7760-42', quantity: 1 })
      .expect(503);

    expect(JSON.stringify(res.body)).toContain('COMMERCE_DATA_UNAVAILABLE');
    expect(mockCartService.addItemToCart).not.toHaveBeenCalled();
  });

  it('resolves a MOCK productId to its server-owned SKU before adding it', async () => {
    mockCartService.addItemToCart.mockResolvedValue({
      status: 201,
      code: 'ITEM_CREATED',
      data: { cartId: 'cart-123', version: 1, items: [{ sku: 'SKU-MOCK-001', quantity: 1 }] },
    });

    await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ productId: 'PRD-MOCK-001', quantity: 1 })
      .expect(201);

    expect(mockCartService.addItemToCart).toHaveBeenCalledWith(expect.objectContaining({
      sku: 'SKU-MOCK-001',
      quantity: 1,
    }), expect.any(Function));
  });

  it('accepts the explicitly selected SKU for a variable catalog product', async () => {
    mockCartService.addItemToCart.mockResolvedValue({
      status: 201,
      code: 'ITEM_CREATED',
      data: { cartId: 'cart-123', version: 1, items: [{ sku: 'SKU-MOCK-VAR-1', quantity: 1 }] },
    });

    await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ sku: 'SKU-MOCK-VAR-1', quantity: 1 })
      .expect(201);

    expect(mockCartService.addItemToCart).toHaveBeenCalledWith(expect.objectContaining({
      sku: 'SKU-MOCK-VAR-1',
      quantity: 1,
    }), expect.any(Function));
  });

  it('rejects a productId without a server-owned MOCK SKU mapping', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ productId: 'unmapped-product', quantity: 1 })
      .expect(400);
  });

  it('POST /api/v1/carts/current/items increments existing item for anonymous session', async () => {
    mockCartService.addItemToCart.mockResolvedValue({
      status: 200,
      code: 'ITEM_INCREMENTED',
      data: {
        cartId: 'cart-123',
        version: 2,
        items: [{ sku: 'SKU-001', quantity: 2 }],
      },
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .set('Cookie', ['cart_session=existing-session-uuid'])
      .send({ sku: 'SKU-001', quantity: 1 })
      .expect(200);

    expect(res.body.status).toBe('ITEM_INCREMENTED');
    expect(res.body.data.items[0].quantity).toBe(2);
  });

  it('GET /api/v1/carts/current returns current cart snapshot for anonymous session', async () => {
    mockCartService.getCurrentCart.mockResolvedValue({
      cartId: 'cart-123',
      version: 2,
      items: [{ sku: 'SKU-001', quantity: 2 }],
    });

    const res = await request(app.getHttpServer())
      .get('/api/v1/carts/current')
      .set('Cookie', ['cart_session=existing-session-uuid'])
      .expect(200);

    expect(res.body.status).toBe('OK');
    expect(res.body.data.cartId).toBe('cart-123');
    expect(res.body.data.items).toHaveLength(1);
  });

  it('Rejects request with missing SKU with 400 Bad Request', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .send({ quantity: 1 })
      .expect(400);
  });

  it('Rejects raw UUID without RS256 JWT signature with 401 UNAUTHENTICATED', async () => {
    const rawUuid = '11111111-1111-4111-8111-111111111111';
    const res = await request(app.getHttpServer())
      .get('/api/v1/carts/current')
      .set('Authorization', `Bearer ${rawUuid}`)
      .expect(401);

    expect(res.body.error?.code).toBe('UNAUTHENTICATED');
  });

  it('Rejects forged/tampered JWT signature with 401 UNAUTHENTICATED', async () => {
    const validToken = makeValidToken('11111111-1111-4111-8111-111111111111');
    const tampered = validToken.slice(0, -6) + 'xxxxxx';

    const res = await request(app.getHttpServer())
      .get('/api/v1/carts/current')
      .set('Authorization', `Bearer ${tampered}`)
      .expect(401);

    expect(res.body.error?.code).toBe('UNAUTHENTICATED');
  });

  it('Rejects expired token with 401 UNAUTHENTICATED', async () => {
    const expiredToken = makeValidToken('11111111-1111-4111-8111-111111111111', -10);

    const res = await request(app.getHttpServer())
      .get('/api/v1/carts/current')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);

    expect(res.body.error?.code).toBe('UNAUTHENTICATED');
  });

  it('POST /api/v1/carts/current/items with valid RS256 Bearer token associates cart to mock customerId from sub', async () => {
    const mockPrincipal = '11111111-1111-4111-8111-111111111111';
    const validToken = makeValidToken(mockPrincipal);

    mockCartService.addItemToCart.mockResolvedValue({
      status: 201,
      code: 'ITEM_CREATED',
      data: {
        cartId: 'cart-mock-user',
        version: 1,
        items: [{ sku: 'INKA-RUNNER-42', quantity: 1 }],
      },
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/carts/current/items')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ sku: 'INKA-RUNNER-42', quantity: 1 })
      .expect(201);

    expect(mockCartService.addItemToCart).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: mockPrincipal,
        sku: 'INKA-RUNNER-42',
      }),
      expect.any(Function),
    );
    expect(res.body.status).toBe('ITEM_CREATED');
  });

  it('GET /api/v1/carts/current with valid RS256 Bearer token queries cart for sub principal and returns version', async () => {
    const mockPrincipal = '11111111-1111-4111-8111-111111111111';
    const validToken = makeValidToken(mockPrincipal);

    mockCartService.getCurrentCart.mockResolvedValue({
      cartId: 'cart-mock-user',
      version: 1,
      items: [{ sku: 'INKA-RUNNER-42', quantity: 1 }],
    });

    const res = await request(app.getHttpServer())
      .get('/api/v1/carts/current')
      .set('Authorization', `Bearer ${validToken}`)
      .expect(200);

    expect(mockCartService.getCurrentCart).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: mockPrincipal,
      }),
    );
    expect(res.body.data.cartId).toBe('cart-mock-user');
    expect(res.body.data.version).toBe(1);
  });

  describe('TASK-F017-BE-001: PATCH /api/v1/carts/current/items/:sku', () => {
    it('updates quantity and returns updated snapshot (200 OK)', async () => {
      mockCartService.updateItemQuantity.mockResolvedValue({
        cartId: 'cart-123',
        version: 3,
        items: [{ sku: 'SKU-001', quantity: 5, unitPrice: { amount: 89.9, currency: 'PEN', version: 1 } }],
      });

      const res = await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/SKU-001')
        .send({ quantity: 5 })
        .expect(200);

      expect(mockCartService.updateItemQuantity).toHaveBeenCalledWith(
        expect.objectContaining({
          sku: 'SKU-001',
          quantity: 5,
        }),
        expect.any(Function),
      );
      expect(res.body.status).toBe('OK');
      expect(res.body.data.version).toBe(3);
      expect(res.body.data.items[0].quantity).toBe(5);
    });

    it('passes If-Match version to service for optimistic concurrency', async () => {
      mockCartService.updateItemQuantity.mockResolvedValue({
        cartId: 'cart-123',
        version: 3,
        items: [{ sku: 'SKU-001', quantity: 4 }],
      });

      await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/SKU-001')
        .set('if-match', '2')
        .send({ quantity: 4 })
        .expect(200);

      expect(mockCartService.updateItemQuantity).toHaveBeenCalledWith(
        expect.objectContaining({
          sku: 'SKU-001',
          quantity: 4,
          expectedVersion: 2,
        }),
        expect.any(Function),
      );
    });

    it('refreshes the confirmed price when the quantity changes', async () => {
      mockCartService.updateItemQuantity.mockResolvedValue({ cartId: 'cart-123', version: 3, items: [] });

      await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/SKU-001')
        .send({ quantity: 2 })
        .expect(200);

      const quoteArg = mockCartService.updateItemQuantity.mock.calls[0][1];
      await expect(quoteArg('SKU-001', 2)).resolves.toEqual(confirmedQuote);
    });

    it('keeps the last confirmed price when G6 cannot confirm a new one (no blocking)', async () => {
      mockPricing.tryQuote.mockResolvedValue(undefined);
      mockCartService.updateItemQuantity.mockResolvedValue({ cartId: 'cart-123', version: 3, items: [] });

      await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/SKU-001')
        .send({ quantity: 2 })
        .expect(200);

      expect(mockCartService.updateItemQuantity.mock.calls[0][1]).toBeUndefined();
    });

    it('rejects quantity 0 with 400 Bad Request (API-CA-F017-01: no implicit delete)', async () => {
      await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/SKU-001')
        .send({ quantity: 0 })
        .expect(400);

      expect(mockCartService.updateItemQuantity).not.toHaveBeenCalled();
    });

    it('rejects quantity > 99 with 400 Bad Request', async () => {
      await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/SKU-001')
        .send({ quantity: 100 })
        .expect(400);

      expect(mockCartService.updateItemQuantity).not.toHaveBeenCalled();
    });

    it('rejects increasing quantity with 404 SKU_NOT_AVAILABLE when G6 reports OUT_OF_STOCK', async () => {
      mockCartService.getCurrentItemQuantity.mockResolvedValue(3);
      mockPricing.checkAvailability.mockResolvedValue('OUT_OF_STOCK');

      const res = await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/ADI-IG7760-42')
        .send({ quantity: 4 })
        .expect(404);

      expect(JSON.stringify(res.body)).toContain('SKU_NOT_AVAILABLE');
      expect(mockCartService.updateItemQuantity).not.toHaveBeenCalled();
    });

    it('allows decreasing quantity (200 OK) even when G6 reports OUT_OF_STOCK', async () => {
      mockCartService.getCurrentItemQuantity.mockResolvedValue(3);
      mockPricing.checkAvailability.mockResolvedValue('OUT_OF_STOCK');
      mockCartService.updateItemQuantity.mockResolvedValue({
        cartId: 'cart-123',
        version: 4,
        items: [{ sku: 'ADI-IG7760-42', quantity: 2 }],
      });

      const res = await request(app.getHttpServer())
        .patch('/api/v1/carts/current/items/ADI-IG7760-42')
        .send({ quantity: 2 })
        .expect(200);

      expect(res.body.data.items[0].quantity).toBe(2);
      expect(mockPricing.checkAvailability).not.toHaveBeenCalled();
      expect(mockCartService.updateItemQuantity).toHaveBeenCalledWith(
        expect.objectContaining({ sku: 'ADI-IG7760-42', quantity: 2 }),
        expect.any(Function),
      );
    });
  });

  describe('F-016 / F-018 / F-019: G6 availability, productId persistence, delete version and cache headers', () => {
    it('resolves simple product sku_base from G6 on POST with productId only in REAL mode (no 400 mock error)', async () => {
      const prevBffMode = process.env.BFF_MODE;
      const prevCatalogSource = process.env.CATALOG_SOURCE;
      process.env.BFF_MODE = 'real';
      process.env.CATALOG_SOURCE = 'real';
      const simpleProductId = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';
      mockPricing.resolveSimpleProductSku.mockResolvedValue('ADI-SIMPLE-01');
      mockCartService.addItemToCart.mockResolvedValue({
        status: 201,
        code: 'ITEM_CREATED',
        data: {
          cartId: 'cart-123',
          version: 1,
          items: [{ sku: 'ADI-SIMPLE-01', productId: simpleProductId, quantity: 1 }],
        },
      });

      try {
        const res = await request(app.getHttpServer())
          .post('/api/v1/carts/current/items')
          .send({ productId: simpleProductId, quantity: 1 })
          .expect(201);

        expect(res.body.data.items[0]).toMatchObject({
          sku: 'ADI-SIMPLE-01',
          productId: simpleProductId,
          quantity: 1,
        });
        expect(mockPricing.resolveSimpleProductSku).toHaveBeenCalledWith(simpleProductId);
        expect(mockPricing.assertAvailableForCart).toHaveBeenCalledWith('ADI-SIMPLE-01', simpleProductId);
        expect(mockPricing.quote).toHaveBeenCalledWith('ADI-SIMPLE-01', simpleProductId);
        expect(mockPricing.verifySkuBelongsToProduct).not.toHaveBeenCalled();
        expect(mockCartService.addItemToCart).toHaveBeenCalledWith(
          expect.objectContaining({
            sku: 'ADI-SIMPLE-01',
            productId: simpleProductId,
            quantity: 1,
          }),
          expect.any(Function),
        );
      } finally {
        if (prevBffMode === undefined) delete process.env.BFF_MODE;
        else process.env.BFF_MODE = prevBffMode;
        if (prevCatalogSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevCatalogSource;
      }
    });

    it('rejects variable product POST with productId only in REAL mode (409 PRODUCT_VARIANT_SELECTION_REQUIRED)', async () => {
      const prevBffMode = process.env.BFF_MODE;
      const prevCatalogSource = process.env.CATALOG_SOURCE;
      process.env.BFF_MODE = 'real';
      process.env.CATALOG_SOURCE = 'real';
      const variableProductId = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';
      mockPricing.resolveSimpleProductSku.mockRejectedValue(
        new ApiError(
          409,
          'PRODUCT_VARIANT_SELECTION_REQUIRED',
          'Debes seleccionar una variante antes de agregar este producto al carrito.',
        ),
      );

      try {
        const res = await request(app.getHttpServer())
          .post('/api/v1/carts/current/items')
          .send({ productId: variableProductId, quantity: 1 })
          .expect(409);

        expect(JSON.stringify(res.body)).toContain('PRODUCT_VARIANT_SELECTION_REQUIRED');
        expect(mockPricing.assertAvailableForCart).not.toHaveBeenCalled();
        expect(mockPricing.quote).not.toHaveBeenCalled();
        expect(mockCartService.addItemToCart).not.toHaveBeenCalled();
      } finally {
        if (prevBffMode === undefined) delete process.env.BFF_MODE;
        else process.env.BFF_MODE = prevBffMode;
        if (prevCatalogSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevCatalogSource;
      }
    });

    it('rejects adding a manipulated SKU/productId mismatch with 409 SKU_NOT_BELONG_TO_PRODUCT before writing to DB', async () => {
      const spoofedProductId = '99999999-9999-4999-8999-999999999999';
      mockPricing.verifySkuBelongsToProduct.mockRejectedValue(
        new ApiError(409, 'SKU_NOT_BELONG_TO_PRODUCT', 'El SKU no corresponde al producto indicado.'),
      );

      const res = await request(app.getHttpServer())
        .post('/api/v1/carts/current/items')
        .send({ sku: 'ADI-IG7760-42', productId: spoofedProductId, quantity: 1 })
        .expect(409);

      expect(JSON.stringify(res.body)).toContain('SKU_NOT_BELONG_TO_PRODUCT');
      expect(mockPricing.verifySkuBelongsToProduct).toHaveBeenCalledWith('ADI-IG7760-42', spoofedProductId);
      expect(mockCartService.addItemToCart).not.toHaveBeenCalled();
    });
    it('rejects adding an OUT_OF_STOCK SKU with 404 SKU_NOT_AVAILABLE before writing to DB', async () => {
      mockPricing.assertAvailableForCart.mockRejectedValue(
        new ApiError(404, 'SKU_NOT_AVAILABLE', 'El producto solicitado está agotado y no puede agregarse al carrito.'),
      );

      const res = await request(app.getHttpServer())
        .post('/api/v1/carts/current/items')
        .send({ sku: 'ADI-OUT-42', productId: '32a4172c-81b2-b643-1d0f-ae66f627f2ef', quantity: 1 })
        .expect(404);

      expect(JSON.stringify(res.body)).toContain('SKU_NOT_AVAILABLE');
      expect(mockCartService.addItemToCart).not.toHaveBeenCalled();
    });

    it('persists productId on POST /api/v1/carts/current/items alongside sku', async () => {
      const productId = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';
      mockCartService.addItemToCart.mockResolvedValue({
        status: 201,
        code: 'ITEM_CREATED',
        data: { cartId: 'cart-123', version: 1, items: [{ sku: 'ADI-IG7760-42', quantity: 1 }] },
      });

      await request(app.getHttpServer())
        .post('/api/v1/carts/current/items')
        .send({ sku: 'ADI-IG7760-42', productId, quantity: 1 })
        .expect(201);

      expect(mockPricing.assertAvailableForCart).toHaveBeenCalledWith('ADI-IG7760-42', productId);
      expect(mockCartService.addItemToCart).toHaveBeenCalledWith(
        expect.objectContaining({ sku: 'ADI-IG7760-42', productId, quantity: 1 }),
        expect.any(Function),
      );
    });

    it('DELETE /api/v1/carts/current/items/:sku forwards If-Match and returns 204 with X-Cart-Version', async () => {
      mockCartService.removeItemFromCart.mockResolvedValue({ mutated: true, version: 4 });

      const res = await request(app.getHttpServer())
        .delete('/api/v1/carts/current/items/ADI-IG7760-42')
        .set('Cookie', ['cart_session=anon-session-1'])
        .set('If-Match', '3')
        .expect(204);

      expect(res.headers['x-cart-version']).toBe('4');
      expect(res.headers['cache-control']).toBe('no-store, private');
      expect(mockCartService.removeItemFromCart).toHaveBeenCalledWith({
        sessionHash: 'anon-session-1',
        customerId: undefined,
        sku: 'ADI-IG7760-42',
        expectedVersion: 3,
      });
    });

    it('GET /api/v1/carts/current returns Cache-Control no-store, private and enriched snapshot', async () => {
      const localSnapshot = {
        cartId: 'cart-123',
        version: 2,
        items: [{ sku: 'ADI-IG7760-42', quantity: 1, availability: 'AVAILABLE', attention: null }],
        subtotal: { amount: 259, currency: 'PEN' },
      };
      const enrichedSnapshot = {
        ...localSnapshot,
        items: [{ sku: 'ADI-IG7760-42', quantity: 1, availability: 'OUT_OF_STOCK', attention: 'SIN_STOCK' }],
      };
      mockCartService.getCurrentCart.mockResolvedValue(localSnapshot);
      mockPricing.enrichCartSnapshot.mockResolvedValue(enrichedSnapshot);

      const res = await request(app.getHttpServer())
        .get('/api/v1/carts/current')
        .set('Cookie', ['cart_session=anon-session-1'])
        .expect(200);

      expect(res.headers['cache-control']).toBe('no-store, private');
      expect(mockPricing.enrichCartSnapshot).toHaveBeenCalledWith(localSnapshot);
      expect(res.body.data.items[0]).toMatchObject({ availability: 'OUT_OF_STOCK', attention: 'SIN_STOCK' });
    });
  });

  describe('TASK-F020-BE-001: POST /api/v1/carts/current/merge-anonymous', () => {
    const customerId = '11111111-1111-4111-8111-111111111111';

    it('rejects unauthenticated merge with 401 UNAUTHENTICATED', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/carts/current/merge-anonymous')
        .set('Cookie', ['cart_session=anon-1'])
        .expect(401);

      expect(mockCartService.mergeAnonymousCart).not.toHaveBeenCalled();
    });

    it('merges anonymous cart, returns X-Cart-Version and invalidates cart_session cookie', async () => {
      const token = makeValidToken(customerId);
      mockCartService.mergeAnonymousCart.mockResolvedValue({
        cartId: 'auth-cart-1',
        version: 5,
        merged: true,
        adjustments: [{ sku: 'SKU-CAP', requestedQuantity: 105, confirmedQuantity: 99, reason: 'STOCK_LIMIT' }],
        priceChanges: [{ sku: 'SKU-CAP', previousUnitPrice: 199.9, confirmedUnitPrice: 229, currency: 'PEN' }],
      });

      const res = await request(app.getHttpServer())
        .post('/api/v1/carts/current/merge-anonymous')
        .set('Authorization', `Bearer ${token}`)
        .set('Cookie', ['cart_session=anon-merge-1'])
        .expect(201);

      expect(res.headers['x-cart-version']).toBe('5');
      expect(res.headers['set-cookie'][0]).toContain('cart_session=;');
      expect(res.headers['set-cookie'][0]).toContain('Max-Age=0');
      expect(res.body.data).toMatchObject({
        cartId: 'auth-cart-1',
        version: 5,
        merged: true,
        adjustments: [{ sku: 'SKU-CAP', requestedQuantity: 105, confirmedQuantity: 99, reason: 'STOCK_LIMIT' }],
        priceChanges: [{ sku: 'SKU-CAP', previousUnitPrice: 199.9, confirmedUnitPrice: 229, currency: 'PEN' }],
      });
      expect(mockCartService.mergeAnonymousCart).toHaveBeenCalledWith({
        customerId,
        sessionHash: 'anon-merge-1',
      });
    });

    it('revalidates anonymous SKUs against G6 before opening merge transaction in REAL catalog mode', async () => {
      const prevSource = process.env.CATALOG_SOURCE;
      process.env.CATALOG_SOURCE = 'real';
      try {
        const token = makeValidToken(customerId);
        mockCartService.getAnonymousCartItems.mockResolvedValue([
          { sku: 'ADI-OK', productId: '32a4172c-81b2-b643-1d0f-ae66f627f2ef' },
          { sku: 'ADI-OUT', productId: '44a4172c-81b2-b643-1d0f-ae66f627f2ef' },
        ]);
        mockPricing.tryQuote
          .mockResolvedValueOnce({ amount: 259, currency: 'PEN', version: 8 })
          .mockResolvedValueOnce(undefined);
        mockPricing.checkAvailability
          .mockResolvedValueOnce('AVAILABLE')
          .mockResolvedValueOnce('OUT_OF_STOCK');
        mockCartService.mergeAnonymousCart.mockResolvedValue({
          cartId: 'auth-cart-real',
          version: 2,
          merged: true,
          adjustments: [{ sku: 'ADI-OUT', requestedQuantity: 1, confirmedQuantity: 0, reason: 'OUT_OF_STOCK' }],
          priceChanges: [{ sku: 'ADI-OK', previousUnitPrice: 199, confirmedUnitPrice: 259, currency: 'PEN' }],
        });

        const res = await request(app.getHttpServer())
          .post('/api/v1/carts/current/merge-anonymous')
          .set('Authorization', `Bearer ${token}`)
          .set('Cookie', ['cart_session=anon-real-1'])
          .expect(201);

        expect(res.body.data.adjustments).toEqual([
          { sku: 'ADI-OUT', requestedQuantity: 1, confirmedQuantity: 0, reason: 'OUT_OF_STOCK' },
        ]);
        expect(res.body.data.priceChanges).toEqual([
          { sku: 'ADI-OK', previousUnitPrice: 199, confirmedUnitPrice: 259, currency: 'PEN' },
        ]);

        const callArg = mockCartService.mergeAnonymousCart.mock.calls[0][0];
        expect(callArg.revalidatedQuotes.get('ADI-OK')).toEqual({ amount: 259, currency: 'PEN', version: 8 });
        expect(callArg.outOfStockSkus.has('ADI-OUT')).toBe(true);
        expect(callArg.commercePolicyLimits).toBeUndefined();
        expect(callArg.stockLimits).toBeUndefined();
      } finally {
        if (prevSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevSource;
      }
    });
  });

  describe('TASK-F021-BE-001: POST /api/v1/carts/current/items/:sku/move-to-wishlist', () => {
    const customerId = '11111111-1111-4111-8111-111111111111';
    const productUuid = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';

    it('rejects unauthenticated move-to-wishlist with 401 UNAUTHENTICATED', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/carts/current/items/SKU-001/move-to-wishlist')
        .expect(401);

      expect(mockCartService.moveItemToWishlist).not.toHaveBeenCalled();
    });

    it('moves item to wishlist, forwards If-Match and sets X-Cart-Version', async () => {
      const token = makeValidToken(customerId);
      mockCartService.moveItemToWishlist.mockResolvedValue({
        cartId: 'auth-cart-1',
        version: 6,
        productId: productUuid,
        wishlistCreated: true,
      });

      const res = await request(app.getHttpServer())
        .post('/api/v1/carts/current/items/ADI-IG7760-42/move-to-wishlist')
        .set('Authorization', `Bearer ${token}`)
        .set('If-Match', '"5"')
        .expect(201);

      expect(res.headers['x-cart-version']).toBe('6');
      expect(res.body.data).toEqual({
        cartId: 'auth-cart-1',
        version: 6,
        productId: productUuid,
        wishlistCreated: true,
      });
      expect(mockCartService.moveItemToWishlist).toHaveBeenCalledWith({
        customerId,
        sku: 'ADI-IG7760-42',
        expectedVersion: 5,
        requireStoredProductId: false,
      });
    });

    it('verifies product eligibility in G6 before moving to wishlist in REAL catalog mode', async () => {
      const prevSource = process.env.CATALOG_SOURCE;
      process.env.CATALOG_SOURCE = 'real';
      try {
        const token = makeValidToken(customerId);
        mockCartService.getActiveItemForCustomer.mockResolvedValue({ productId: productUuid });
        mockCartService.moveItemToWishlist.mockResolvedValue({
          cartId: 'auth-cart-1',
          version: 7,
          productId: productUuid,
          wishlistCreated: false,
        });

        await request(app.getHttpServer())
          .post('/api/v1/carts/current/items/ADI-IG7760-42/move-to-wishlist')
          .set('Authorization', `Bearer ${token}`)
          .expect(201);

        expect(mockPricing.verifyProductEligibleForWishlist).toHaveBeenCalledWith(productUuid, 'ADI-IG7760-42');
        expect(mockCartService.moveItemToWishlist).toHaveBeenCalledWith({
          customerId,
          sku: 'ADI-IG7760-42',
          expectedVersion: undefined,
          requireStoredProductId: true,
        });
      } finally {
        if (prevSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevSource;
      }
    });

    it('rejects move-to-wishlist in REAL mode when stored productId does not match SKU (409 SKU_NOT_BELONG_TO_PRODUCT)', async () => {
      const prevSource = process.env.CATALOG_SOURCE;
      process.env.CATALOG_SOURCE = 'real';
      try {
        const token = makeValidToken(customerId);
        const mismatchedProductId = '99999999-9999-4999-8999-999999999999';
        mockCartService.getActiveItemForCustomer.mockResolvedValue({ productId: mismatchedProductId });
        mockPricing.verifyProductEligibleForWishlist.mockRejectedValue(
          new ApiError(409, 'SKU_NOT_BELONG_TO_PRODUCT', 'El SKU del carrito no corresponde al producto del catálogo.'),
        );

        const res = await request(app.getHttpServer())
          .post('/api/v1/carts/current/items/ADI-IG7760-42/move-to-wishlist')
          .set('Authorization', `Bearer ${token}`)
          .expect(409);

        expect(JSON.stringify(res.body)).toContain('SKU_NOT_BELONG_TO_PRODUCT');
        expect(mockPricing.verifyProductEligibleForWishlist).toHaveBeenCalledWith(mismatchedProductId, 'ADI-IG7760-42');
        expect(mockCartService.moveItemToWishlist).not.toHaveBeenCalled();
      } finally {
        if (prevSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevSource;
      }
    });

    it('rejects move-to-wishlist in REAL mode when stored productId is missing (404 PRODUCT_NOT_AVAILABLE)', async () => {
      const prevSource = process.env.CATALOG_SOURCE;
      process.env.CATALOG_SOURCE = 'real';
      try {
        const token = makeValidToken(customerId);
        mockCartService.getActiveItemForCustomer.mockResolvedValue({ productId: null });

        const res = await request(app.getHttpServer())
          .post('/api/v1/carts/current/items/ADI-IG7760-42/move-to-wishlist')
          .set('Authorization', `Bearer ${token}`)
          .expect(404);

        expect(JSON.stringify(res.body)).toContain('PRODUCT_NOT_AVAILABLE');
        expect(mockCartService.moveItemToWishlist).not.toHaveBeenCalled();
      } finally {
        if (prevSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevSource;
      }
    });

    it('propagates 503 CATALOG_UNAVAILABLE in REAL mode when G6 catalog check fails', async () => {
      const prevSource = process.env.CATALOG_SOURCE;
      process.env.CATALOG_SOURCE = 'real';
      try {
        const token = makeValidToken(customerId);
        mockCartService.getActiveItemForCustomer.mockResolvedValue({ productId: productUuid });
        mockPricing.verifyProductEligibleForWishlist.mockRejectedValue(
          new ApiError(503, 'CATALOG_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.'),
        );

        const res = await request(app.getHttpServer())
          .post('/api/v1/carts/current/items/ADI-IG7760-42/move-to-wishlist')
          .set('Authorization', `Bearer ${token}`)
          .expect(503);

        expect(JSON.stringify(res.body)).toContain('CATALOG_UNAVAILABLE');
        expect(mockCartService.moveItemToWishlist).not.toHaveBeenCalled();
      } finally {
        if (prevSource === undefined) delete process.env.CATALOG_SOURCE;
        else process.env.CATALOG_SOURCE = prevSource;
      }
    });
  });
});
