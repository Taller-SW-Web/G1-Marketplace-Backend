import assert from "node:assert/strict";
import * as http from "node:http";
import { once } from "node:events";
import { parseQuery } from "./query";
import { createProvider, createRealProvider, CONTRACT_SHA } from "./provider";
import type { CatalogEnvironment } from "./types";
import { catalogTestJwt } from "../../test/fixtures/g7-catalog-jwt";
const parse = (value: string) => parseQuery(new URLSearchParams(value));
const env: CatalogEnvironment = {
  CATALOG_SOURCE: "real",
  CATALOG_INTEGRATION_APPROVED: "true",
  PRODUCTOS_BASE_URL: "https://provider.example",
  PRODUCTOS_SERVICE_TOKEN: "synthetic-test-token",
  PRODUCTOS_CONTRACT_VERSION: "0.6.0-rc.1",
  PRODUCTOS_CONTRACT_SHA: CONTRACT_SHA,
  PRODUCTOS_MEDIA_HOSTS: "images.example",
};
const product: Record<string, unknown> = {
  product_id: "p1",
  name: "Zapatillas",
  slug: "zapatillas",
  categoria_id: "running",
  marca_id: "b1",
  images: ["https://images.example/p1.jpg"],
  catalog_version: 42,
  pricing_preparado: true,
  perfil_fisico: "private",
};
const pagePayload = (items: Record<string, unknown>[] = [product]) => ({
  items,
  pagina: 1,
  tamanio: 24,
  total: items.length,
});

test("real provider rejects a different contract revision or a non-origin base URL", () => {
  for (const overrides of [
    { PRODUCTOS_CONTRACT_SHA: "unreviewed-revision" },
    { PRODUCTOS_CONTRACT_VERSION: "0.5.0" },
    { PRODUCTOS_BASE_URL: "https://provider.example/api/v1" },
  ])
    assert.throws(() => createRealProvider({ ...env, ...overrides }), {
      code: "CATALOG_UNAVAILABLE",
    });
});

test("actual HTTP timeout aborts a slow local provider", async () => {
  const upstream = http.createServer((_req, res) => {
    const timer = setTimeout(() => {
      if (!res.destroyed) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(pagePayload()));
      }
    }, 250);
    timer.unref();
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  assert.ok(address && typeof address !== "string");
  const provider = createRealProvider({
    ...env,
    NODE_ENV: "development",
    PRODUCTOS_TIMEOUT_MS: "100",
    PRODUCTOS_BASE_URL: `http://127.0.0.1:${address.port}`,
  });
  try {
    await assert.rejects(provider.search(parse("q=polo"), "test-correlation"), {
      diagnostic: "PROVIDER_TIMEOUT", status: 503,
    });
  } finally {
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});

for (const length of [1, 121])
  test(`q length ${length} is rejected`, () =>
    assert.throws(() => parse(`q=${"a".repeat(length)}`), {
      code: "INVALID_SEARCH_QUERY",
    }));
for (const length of [2, 120])
  test(`q length ${length} is accepted`, () =>
    assert.equal(parse(`q=${"a".repeat(length)}`).q.length, length));
test("spaces normalize; empty q is catalog", () => {
  assert.equal(parse("q=++polo+++running++").q, "polo running");
  assert.equal(parse("q=+++").q, "");
});
for (const query of [
  "page=-1",
  "page=1.5",
  "page=1e2",
  "pageSize=0",
  "pageSize=49",
  "pageSize=999999999999999999999",
]) {
  test(`invalid pagination ${query}`, () =>
    assert.throws(() => parse(query), { code: "INVALID_PAGE" }));
}
test("pagination defaults and boundaries", () => {
  assert.equal(parse("").pageSize, 24);
  assert.equal(parse("pageSize=48&page=1").page, 1);
});
test("unknown/duplicate/admin criteria rejected", () => {
  for (const query of [
    "estado=INACTIVO",
    "q=polo&q=running",
    "categoryIds=a,b",
  ])
    assert.throws(() => parse(query));
});
test("unpublished sort never reaches provider", () =>
  assert.throws(() => parse("sort=PRICE_ASC"), { code: "INVALID_SORT" }));
test("mock requires explicit opt-in and is forbidden in production", () => {
  assert.equal(createProvider({}).source, "UNCONFIGURED");
  assert.throws(() =>
    createProvider({ CATALOG_SOURCE: "mock", NODE_ENV: "production" }),
  );
});
test("real mode requires approval, token and pinned contract", async () => {
  for (const key of [
    "CATALOG_INTEGRATION_APPROVED",
    "PRODUCTOS_SERVICE_TOKEN",
    "PRODUCTOS_CONTRACT_SHA",
  ]) {
    const config = { ...env };
    delete config[key];
    await assert.rejects(createProvider(config).search(parse("q=polo")), {
      code: "CATALOG_UNAVAILABLE",
    });
  }
});

test("client_credentials mode requires an explicit G7 endpoint and secret", async () => {
  const missingEndpoint = createProvider({
    ...env, PRODUCTOS_AUTH_MODE: "client-credentials", PRODUCTOS_CLIENT_SECRET: "synthetic-test-secret",
  });
  await assert.rejects(missingEndpoint.search(parse("q=polo")), {
    code: "CATALOG_UNAVAILABLE", diagnostic: "PROVIDER_CONFIG_MISSING", status: 503,
  });

  const missingSecret = createProvider({
    ...env, PRODUCTOS_AUTH_MODE: "client-credentials", G7_TOKEN_URL: "https://g7.example/api/v1/auth/token",
  });
  await assert.rejects(missingSecret.search(parse("q=polo")), {
    code: "CATALOG_UNAVAILABLE", diagnostic: "PROVIDER_NOT_APPROVED", status: 503,
  });
});

test("client_credentials mode obtains one scoped token and attaches it only to G6 reads", async () => {
  const g7TokenUrl = "https://g7.example/api/v1/auth/token";
  const issuedToken = catalogTestJwt();
  const requests: Array<{ url: URL; options: RequestInit }> = [];
  const provider = createRealProvider({
    ...env,
    NODE_ENV: "production",
    PRODUCTOS_AUTH_MODE: "client-credentials",
    G7_TOKEN_URL: g7TokenUrl,
    G7_APIM_SUBSCRIPTION_KEY: "synthetic-apim-key",
    PRODUCTOS_CLIENT_SECRET: "synthetic-test-secret",
  }, async (url, options) => {
    requests.push({ url, options });
    if (url.href === g7TokenUrl) return Response.json({
      accessToken: issuedToken,
      tokenType: "Bearer",
      expiresIn: 3600,
      scopes: ["catalogo:leer"],
    });
    return Response.json({ ...pagePayload(), pagina: 1 });
  });

  const results = await Promise.all([
    provider.search(parse("q=polo")),
    provider.search(parse("q=running")),
  ]);
  const tokenRequests = requests.filter(({ url }) => url.href === g7TokenUrl);
  const g6Requests = requests.filter(({ url }) => url.origin === "https://provider.example");

  expect(results).toHaveLength(2);
  expect(tokenRequests).toHaveLength(1);
  expect(g6Requests).toHaveLength(2);
  const tokenRequest = tokenRequests[0];
  expect(tokenRequest.options.method).toBe("POST");
  expect(new Headers(tokenRequest.options.headers).get("Content-Type")).toBe("application/x-www-form-urlencoded");
  expect(new Headers(tokenRequest.options.headers).get("Ocp-Apim-Subscription-Key")).toBe("synthetic-apim-key");
  const form = new URLSearchParams(String(tokenRequest.options.body));
  expect(form.get("grant_type")).toBe("client_credentials");
  expect(form.get("client_id")).toBe("modulo-marketplace");
  expect(form.get("client_secret")).toBe("synthetic-test-secret");
  expect(form.has("scope")).toBe(false);
  expect(form.has("aud")).toBe(false);
  expect(new Headers(tokenRequest.options.headers).has("Authorization")).toBe(false);
  for (const request of g6Requests) {
    expect(new Headers(request.options.headers).get("Authorization")).toBe(`Bearer ${issuedToken}`);
    expect(JSON.stringify(request.options)).not.toContain("synthetic-test-secret");
  }
  expect(JSON.stringify(results)).not.toContain(issuedToken);
});

test("service-token remains the default and does not request a G7 token", async () => {
  const requests: Array<{ url: URL; options: RequestInit }> = [];
  const provider = createRealProvider({
    ...env,
    G7_TOKEN_URL: "https://g7.example/api/v1/auth/token",
    PRODUCTOS_CLIENT_SECRET: "synthetic-test-secret",
  }, async (url, options) => {
    requests.push({ url, options });
    return Response.json(pagePayload());
  });

  await provider.search(parse("q=polo"));

  expect(requests).toHaveLength(1);
  expect(requests[0].url.origin).toBe("https://provider.example");
  expect(new Headers(requests[0].options.headers).get("Authorization")).toBe("Bearer synthetic-test-token");
});

test("client_credentials mode never falls back to a configured static token after G7 rejects", async () => {
  let g6Calls = 0;
  const provider = createRealProvider({
    ...env,
    PRODUCTOS_AUTH_MODE: "client-credentials",
    PRODUCTOS_SERVICE_TOKEN: "stale-static-token-must-not-be-used",
    G7_TOKEN_URL: "https://g7.example/api/v1/auth/token",
    G7_APIM_SUBSCRIPTION_KEY: "synthetic-apim-key",
    PRODUCTOS_CLIENT_SECRET: "synthetic-test-secret",
  }, async (url) => {
    if (url.hostname === "g7.example") return new Response(
      JSON.stringify({ detail: "synthetic-test-secret must not escape" }), { status: 401 },
    );
    g6Calls += 1;
    return Response.json(pagePayload());
  });

  let failure: unknown;
  try { await provider.search(parse("q=polo")); }
  catch (error) { failure = error; }
  expect(failure).toMatchObject({ diagnostic: "G7_TOKEN_REJECTED", status: 503 });
  expect(String(failure)).not.toContain("synthetic-test-secret");
  expect(String(failure)).not.toContain("stale-static-token-must-not-be-used");
  expect(g6Calls).toBe(0);
});

test("provider maps one-based page, canal, category and name order; projects public fields only", async () => {
  let seen!: { url: URL; options: RequestInit };
  const provider = createRealProvider(env, async (url, options) => {
    seen = { url, options };
    return Response.json({ ...pagePayload(), pagina: 2, total: 25 });
  });
  const result = await provider.search(
    parse("q=polo&page=1&categoryIds=running&sort=NAME_DESC"),
    "a891739e-640e-411f-a1c9-ef704593bbf2",
  );
  assert.equal(seen.url.searchParams.get("pagina"), "2");
  assert.equal(seen.url.searchParams.get("tamanio"), "24");
  assert.equal(seen.url.searchParams.get("canal"), "MARKETPLACE");
  assert.equal(seen.url.searchParams.get("categoriaId"), "running");
  assert.equal(seen.url.searchParams.get("orden"), "NOMBRE_DESC");
  assert.equal(new Headers(seen.options.headers).get("X-Correlation-Id"), "a891739e-640e-411f-a1c9-ef704593bbf2");
  assert.equal(
    new Headers(seen.options.headers).get("Authorization"),
    "Bearer synthetic-test-token",
  );
  assert.equal(result.page.number, 1);
  assert.deepEqual(Object.keys(result.data[0]).sort(), [
    "brandId",
    "categoryId",
    "image",
    "name",
    "productId",
    "slug",
  ]);
});
test("home includes only active categories and no invented featured products", async () => {
  const provider = createRealProvider(env, async () =>
    Response.json({
      categories: [
        { categoria_id: "active", name: "Running", status: "ACTIVA" },
        { categoria_id: "hidden", name: "Private", status: "INACTIVA" },
      ],
    }),
  );
  expect(await provider.home("id")).toEqual({
    categories: [{ categoryId: "active", name: "Running" }],
    featuredProducts: [],
  });
});
test("valid empty pages stay empty", async () => {
  const provider = createRealProvider(env, async () =>
    Response.json(pagePayload([])),
  );
  assert.equal((await provider.search(parse("q=zz"))).data.length, 0);
});
for (const status of [401, 403, 429, 500, 503])
  test(`provider ${status} becomes safe catalog 503, not empty or user logout`, async () => {
    const provider = createRealProvider(
      env,
      async () => new Response("secret upstream error", { status }),
    );
    await assert.rejects(provider.search(parse("q=polo")), {
      code: "CATALOG_UNAVAILABLE",
      status: 503,
    });
  });
test("timeout and invalid JSON are errors", async () => {
  const timeout = createRealProvider(env, async () => {
    throw new DOMException("token must not leak", "TimeoutError");
  });
  await assert.rejects(timeout.search(parse("q=polo")), {
    diagnostic: "PROVIDER_TIMEOUT",
  });
  const invalid = createRealProvider(env, async () => new Response("not json"));
  await assert.rejects(invalid.search(parse("q=polo")), {
    code: "CATALOG_UNAVAILABLE",
  });
});
test.each([
  { label: "omitted", images: undefined },
  { label: "empty", images: [] },
])("$label provider images preserve the card and pagination with image null", async ({ images }) => {
  const provider = createRealProvider(env, async () => Response.json(pagePayload([
    { ...product, product_id: "without-image", images }, product,
  ])));
  const result = await provider.search(parse("q=polo"));
  expect(result.data).toHaveLength(2);
  expect(result.data[0]).toMatchObject({ productId: "without-image", name: product.name, image: null });
  expect(result.data[1].image).toEqual({ url: "https://images.example/p1.jpg", alt: product.name });
  expect(result.page).toEqual({ number: 0, size: 24, totalElements: 2, totalPages: 1 });
});

for (const overrides of [
  { images: null },
  { images: "https://images.example/p1.jpg" },
  { images: [""] },
  { images: ["javascript:alert(1)"] },
  { images: ["https://user:pass@images.example/x"] },
  { images: ["http://images.example/x"] },
  { images: ["https://evil.example/x"] },
  { slug: "../admin" },
  { status: "INACTIVO" },
]) {
  test(`reject malformed/unsafe commercial card ${JSON.stringify(overrides)}`, async () => {
    const provider = createRealProvider(env, async () =>
      Response.json(pagePayload([{ ...product, ...overrides }])),
    );
    await assert.rejects(provider.search(parse("q=polo")), {
      code: "CATALOG_UNAVAILABLE",
    });
  });
}

test.each([undefined, 'stale-service-token'])('explicit demo mode omits Authorization even with token %s', async (token) => {
  const provider = createRealProvider({ ...env, PRODUCTOS_AUTH_MODE: 'demo-no-auth', PRODUCTOS_SERVICE_TOKEN: token },
    async (_url, options) => {
      expect(new Headers(options.headers).has('Authorization')).toBe(false);
      expect(new Headers(options.headers).get('X-Correlation-Id')).toBe('38fa15d6-5125-4f0e-903c-81a94dba0d36');
      return Response.json(pagePayload());
    });
  expect((await provider.search(parse('q=polo'), '38fa15d6-5125-4f0e-903c-81a94dba0d36')).data).toHaveLength(1);
});

test.each(['', 'anonymous'])('invalid authentication mode %s fails closed instead of bypassing token validation', (mode) => {
  expect(() => createRealProvider({ ...env, PRODUCTOS_AUTH_MODE: mode })).toThrow();
});
