import { G5_FIXTURE_ENV, parseG5CheckoutFixture } from './checkout-g5-fixture';
import { isG7TokenPath, isValidG7ApimSubscriptionKey } from '../auth/g7-apim';

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  if (!['true', 'false'].includes(String(config.QA_DIAGNOSTIC_LOGS_ENABLED ?? 'false'))) {
    throw new Error('QA_DIAGNOSTIC_LOGS_ENABLED must be true or false');
  }
  for (const flag of [
    'WISHLIST_G6_APPROVED', 'WISHLIST_G6_QUANTITY_APPROVED',
    'CHECKOUT_G6_INTEGRATION_APPROVED', 'CHECKOUT_G6_PRICE_APPROVED', 'CHECKOUT_G6_QUANTITY_APPROVED',
    'CHECKOUT_G6_READONLY_APPROVED', 'CHECKOUT_G6_MULTILINE_ENABLED',
    'CSAT_ENABLED', 'CSAT_INTEGRATION_APPROVED', 'CSAT_PROMPT_APPROVED',
    'RETURNS_ENABLED', 'RETURNS_INTEGRATION_APPROVED',
  ]) {
    if (!['true', 'false'].includes(String(config[flag] ?? 'false'))) throw new Error(`${flag} must be true or false`);
  }
  if (config.WISHLIST_SOURCE !== undefined && !['sandbox', 'real'].includes(String(config.WISHLIST_SOURCE))) {
    throw new Error('WISHLIST_SOURCE must be sandbox or real');
  }
  const port = Number(config.PORT ?? 10000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  if (typeof config.DATABASE_URL !== 'string') throw new Error('DATABASE_URL is required');
  let database: URL;
  try { database = new URL(config.DATABASE_URL); }
  catch { throw new Error('DATABASE_URL must be a PostgreSQL URL'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !database.hostname || database.pathname.length < 2) {
    throw new Error('DATABASE_URL must use PostgreSQL with a host and database');
  }
  const flag = config.H3_SANDBOX_ENABLED ?? 'false';
  if (!['true', 'false'].includes(String(flag))) throw new Error('H3_SANDBOX_ENABLED must be true or false');
  const sandbox = String(flag) === 'true';
  if (sandbox && (config.WISHLIST_SOURCE === 'real' || config.CSAT_ENABLED === 'true')) {
    throw new Error('Real wishlist/CSAT cannot be combined with sandbox identity');
  }
  if (sandbox && !['development', 'test'].includes(String(config.NODE_ENV))) {
    throw new Error('H3 sandbox is only allowed in development or test');
  }
  if (sandbox && (typeof config.H3_JWT_SECRET !== 'string' || Buffer.byteLength(config.H3_JWT_SECRET) < 32)) {
    throw new Error('H3_JWT_SECRET requires at least 32 bytes');
  }
  // Keep the existing deployment variable as a compatible alias.
  const origins = String(config.CORS_ALLOWED_ORIGINS ?? config.CORS_ORIGINS ?? '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  for (const origin of origins) {
    let parsed: URL;
    try { parsed = new URL(origin); } catch { throw new Error('Invalid CORS origin'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) {
      throw new Error('CORS entries must be explicit HTTP(S) origins');
    }
  }
  const nodeEnv = String(config.NODE_ENV ?? 'development').toLowerCase();
  const securityEventsEnabled = String(config.SECURITY_EVENTS_ENABLED ?? 'false').toLowerCase();
  if (!['true', 'false'].includes(securityEventsEnabled)) {
    throw new Error('SECURITY_EVENTS_ENABLED must be true or false');
  }
  const securityEventsPrefetch = Number(config.SECURITY_EVENTS_PREFETCH ?? 1);
  if (!Number.isInteger(securityEventsPrefetch) || securityEventsPrefetch < 1 || securityEventsPrefetch > 100) {
    throw new Error('SECURITY_EVENTS_PREFETCH must be an integer between 1 and 100');
  }
  const securityEventsMaxRetries = Number(config.SECURITY_EVENTS_MAX_RETRIES ?? 3);
  const securityEventsBackoffBaseMs = Number(config.SECURITY_EVENTS_BACKOFF_BASE_MS ?? 1000);
  const securityEventsBackoffMaxMs = Number(config.SECURITY_EVENTS_BACKOFF_MAX_MS ?? 30000);
  if (!Number.isInteger(securityEventsMaxRetries) || securityEventsMaxRetries < 1 || securityEventsMaxRetries > 10) {
    throw new Error('SECURITY_EVENTS_MAX_RETRIES must be an integer between 1 and 10');
  }
  if (!Number.isInteger(securityEventsBackoffBaseMs) || securityEventsBackoffBaseMs < 1
    || securityEventsBackoffBaseMs > 300000) {
    throw new Error('SECURITY_EVENTS_BACKOFF_BASE_MS must be an integer between 1 and 300000');
  }
  if (!Number.isInteger(securityEventsBackoffMaxMs) || securityEventsBackoffMaxMs < securityEventsBackoffBaseMs
    || securityEventsBackoffMaxMs > 3600000) {
    throw new Error('SECURITY_EVENTS_BACKOFF_MAX_MS must be an integer between the base delay and 3600000');
  }
  if (securityEventsEnabled === 'true') {
    let rabbitUrl: URL;
    try {
      rabbitUrl = new URL(String(config.RABBITMQ_URL ?? ''));
    } catch {
      throw new Error('RABBITMQ_URL is required when SECURITY_EVENTS_ENABLED=true');
    }
    if (!['amqp:', 'amqps:'].includes(rabbitUrl.protocol) || !rabbitUrl.hostname
      || !rabbitUrl.username || !rabbitUrl.password || rabbitUrl.search || rabbitUrl.hash) {
      throw new Error('RABBITMQ_URL must be an authenticated AMQP(S) URL without query or fragment');
    }
    if (nodeEnv === 'production' && rabbitUrl.protocol !== 'amqps:') {
      throw new Error('RABBITMQ_URL must use TLS (amqps) in production');
    }
    for (const name of [
      'SECURITY_EVENTS_MAX_RETRIES',
      'SECURITY_EVENTS_BACKOFF_BASE_MS',
      'SECURITY_EVENTS_BACKOFF_MAX_MS',
    ]) {
      if (config[name] === undefined || String(config[name]).trim() === '') {
        throw new Error(`${name} must be explicitly configured when SECURITY_EVENTS_ENABLED=true`);
      }
    }
  }
  const authEnabled = String(config.AUTH_ENABLED ?? 'false');
  for (const name of ['G7_REGISTRATION_ENABLED', 'G7_RECOVERY_ENABLED', 'G7_INTROSPECTION_ENABLED']) {
    if (!['true', 'false'].includes(String(config[name] ?? 'false'))) throw new Error(`${name} must be true or false`);
    if (String(config[name]) === 'true' && authEnabled !== 'true') throw new Error(`${name} requires AUTH_ENABLED=true`);
  }
  if (!['true', 'false'].includes(authEnabled)) throw new Error('AUTH_ENABLED must be true or false');
  const usesG7ClientCredentials = config.PRODUCTOS_AUTH_MODE === 'client-credentials'
    || config.WISHLIST_COMMERCE_AUTH_MODE === 'client-credentials';
  if ((authEnabled === 'true' || usesG7ClientCredentials)
    && !isValidG7ApimSubscriptionKey(config.G7_APIM_SUBSCRIPTION_KEY)) {
    throw new Error('G7_APIM_SUBSCRIPTION_KEY is required for G7 requests');
  }
  if (String(config.G7_INTROSPECTION_ENABLED) === 'true') {
    if (typeof config.G7_SERVICE_CLIENT_ID !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(config.G7_SERVICE_CLIENT_ID)) {
      throw new Error('G7_SERVICE_CLIENT_ID is required for introspection');
    }
    if (typeof config.G7_SERVICE_CLIENT_SECRET !== 'string' || config.G7_SERVICE_CLIENT_SECRET.length < 32
      || config.G7_SERVICE_CLIENT_SECRET.length > 1024 || /[\r\n\0]/.test(config.G7_SERVICE_CLIENT_SECRET)) {
      throw new Error('G7_SERVICE_CLIENT_SECRET is required from the private secret manager');
    }
  }
  if (authEnabled === 'true') {
    if (String(config.H3_AUTH_MOCK) === 'true' || sandbox) throw new Error('G7 auth cannot be combined with mock identity');
    for (const name of ['G7_API_URL', 'G1_WEB_ORIGIN']) {
      let value: URL;
      try { value = new URL(String(config[name])); } catch { throw new Error(`${name} is required for G7 auth`); }
      if (value.username || value.password || value.search || value.hash
        || (value.protocol !== 'https:' && !(nodeEnv !== 'production' && value.protocol === 'http:'
          && ['localhost', '127.0.0.1'].includes(value.hostname)))) throw new Error(`${name} must use HTTPS (loopback allowed outside production)`);
      if (name === 'G1_WEB_ORIGIN' && value.origin !== config[name]) throw new Error('G1_WEB_ORIGIN must be an exact origin');
    }
    const key = String(config.AUTH_SESSION_KEY ?? '');
    if (!/^[A-Za-z0-9+/]{43}=$/.test(key) || Buffer.from(key, 'base64').length !== 32) {
      throw new Error('AUTH_SESSION_KEY requires 32 random bytes encoded as base64');
    }
  }
  if (config.PRODUCTOS_AUTH_MODE === 'public-read-only' &&
      (config.CATALOG_SOURCE !== 'real' || config.BFF_MODE !== 'real' || config.CATALOG_INTEGRATION_APPROVED !== 'true')) {
    throw new Error('public-read-only requires explicit REAL catalog/detail and integration approval');
  }
  const useMocks = String(config.USE_MOCKS ?? 'false').toLowerCase();
  if (!['true', 'false'].includes(useMocks)) throw new Error('USE_MOCKS must be true or false');
  if (useMocks === 'true' && nodeEnv === 'production') throw new Error('USE_MOCKS cannot be enabled in production');
  const addressSource = String(config.CHECKOUT_ADDRESS_SOURCE ?? 'fixture');
  if (!['fixture', 'prism', 'g7'].includes(addressSource)) throw new Error('Invalid CHECKOUT_ADDRESS_SOURCE');
  if (addressSource === 'prism' && useMocks !== 'true') throw new Error('Prism addresses require USE_MOCKS=true');
  if (addressSource === 'g7' && (authEnabled !== 'true' || useMocks === 'true')) {
    throw new Error('G7 addresses require AUTH_ENABLED=true and USE_MOCKS=false');
  }
  const httpTimeoutMs = Number(config.HTTP_TIMEOUT_MS ?? 3000);
  if (!Number.isInteger(httpTimeoutMs) || httpTimeoutMs < 1 || httpTimeoutMs > 30000) {
    throw new Error('HTTP_TIMEOUT_MS must be an integer between 1 and 30000');
  }
  if (authEnabled === 'true' && httpTimeoutMs > 5000) throw new Error('G7 session flow requires HTTP_TIMEOUT_MS <= 5000');
  const salesTimeouts = {
    G5_SALES_TIMEOUT_MS: Number(config.G5_SALES_TIMEOUT_MS ?? 30_000),
    G7_SERVICE_TOKEN_TIMEOUT_MS: Number(config.G7_SERVICE_TOKEN_TIMEOUT_MS ?? 15_000),
  };
  for (const [name, value] of Object.entries(salesTimeouts)) {
    if (!Number.isInteger(value) || value < 100 || value > 60_000) {
      throw new Error(`${name} must be an integer between 100 and 60000`);
    }
  }
  const checkoutSalesSource = String(config.CHECKOUT_SALES_SOURCE ?? 'mock');
  if (!['mock', 'g5'].includes(checkoutSalesSource)) throw new Error('CHECKOUT_SALES_SOURCE must be mock or g5');
  const checkoutCommerceSource = String(config.CHECKOUT_COMMERCE_SOURCE ?? 'mock');
  if (!['mock', 'g6', 'g6-checkout'].includes(checkoutCommerceSource)) {
    throw new Error('CHECKOUT_COMMERCE_SOURCE must be mock, g6 or g6-checkout');
  }
  const g2ShippingQuotesApproved = String(config.G2_SHIPPING_QUOTES_INTEGRATION_APPROVED ?? 'false');
  const g2ShippingQuotesTimeoutMs = Number(config.G2_SHIPPING_QUOTES_TIMEOUT_MS ?? 5000);
  if (!['true', 'false'].includes(g2ShippingQuotesApproved)) {
    throw new Error('G2_SHIPPING_QUOTES_INTEGRATION_APPROVED must be true or false');
  }
  if (!Number.isInteger(g2ShippingQuotesTimeoutMs) || g2ShippingQuotesTimeoutMs < 100 || g2ShippingQuotesTimeoutMs > 30_000) {
    throw new Error('G2_SHIPPING_QUOTES_TIMEOUT_MS must be an integer between 100 and 30000');
  }
  const g5Approved = String(config.G5_SALES_INTEGRATION_APPROVED ?? 'false');
  const g5ProductFallback = String(config.G5_CONTRACT_PRODUCT_FALLBACK_ENABLED ?? 'false');
  if (!['true', 'false'].includes(g5Approved) || !['true', 'false'].includes(g5ProductFallback)) {
    throw new Error('G5 integration flags must be true or false');
  }
  if (g5ProductFallback === 'true' && checkoutSalesSource !== 'g5') {
    throw new Error('G5 contract product fallback requires CHECKOUT_SALES_SOURCE=g5');
  }
  const g5TestFixture = checkoutCommerceSource === 'g6-checkout' ? undefined : parseG5CheckoutFixture(config[G5_FIXTURE_ENV]);
  if (g5TestFixture && (checkoutSalesSource !== 'g5' || g5ProductFallback === 'true')) {
    throw new Error(`${G5_FIXTURE_ENV} requires G5 checkout without the contract product fallback`);
  }
  if (checkoutSalesSource === 'g5') {
    if (authEnabled !== 'true' || useMocks === 'true' || g5Approved !== 'true' || addressSource !== 'g7') {
      throw new Error('G5 checkout requires AUTH_ENABLED=true, USE_MOCKS=false, G7 addresses and explicit approval');
    }
    if (typeof config.G7_SERVICE_CLIENT_ID !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/u.test(config.G7_SERVICE_CLIENT_ID) ||
        typeof config.G7_SERVICE_CLIENT_SECRET !== 'string' || config.G7_SERVICE_CLIENT_SECRET.length < 32 ||
        config.G7_SERVICE_CLIENT_SECRET.length > 1024 || /[\r\n\0]/u.test(config.G7_SERVICE_CLIENT_SECRET)) {
      throw new Error('G7 service credentials are required from the private secret manager');
    }
    let salesUrl: URL;
    try { salesUrl = new URL(String(config.VENTAS_BASE_URL)); } catch { throw new Error('VENTAS_BASE_URL is required for G5 checkout'); }
    if (salesUrl.protocol !== 'https:' || salesUrl.username || salesUrl.password || salesUrl.pathname !== '/' ||
        salesUrl.search || salesUrl.hash) throw new Error('VENTAS_BASE_URL must be an HTTPS origin');
  }
  const checkoutG6Source = String(config.CHECKOUT_G6_SOURCE ?? 'mock');
  if (!['mock', 'real'].includes(checkoutG6Source)) throw new Error('CHECKOUT_G6_SOURCE must be mock or real');
  const checkoutG6ReadOnlyApproved = String(config.CHECKOUT_G6_READONLY_APPROVED ?? 'false');
  const checkoutG6MultilineEnabled = String(config.CHECKOUT_G6_MULTILINE_ENABLED ?? 'false');
  if (checkoutG6MultilineEnabled === 'true' && (checkoutCommerceSource !== 'g6-checkout' || useMocks === 'true')) {
    throw new Error('CHECKOUT_G6_MULTILINE_ENABLED requires g6-checkout with USE_MOCKS=false');
  }
  if (['g6', 'g6-checkout'].includes(checkoutCommerceSource) && (nodeEnv === 'production' || useMocks !== 'true')) {
    if ((checkoutCommerceSource === 'g6' && checkoutG6ReadOnlyApproved !== 'true') ||
        (checkoutCommerceSource === 'g6-checkout' && String(config.CHECKOUT_G6_INTEGRATION_APPROVED ?? 'false') !== 'true') ||
        String(config.PRODUCTOS_PRICE_INTEGRATION_APPROVED ?? 'false') !== 'true' ||
        String(config.PRODUCTOS_AVAILABILITY_INTEGRATION_APPROVED ?? 'false') !== 'true') {
      throw new Error('G6 checkout requires explicit checkout, price and availability approvals');
    }
    if (
      config.PRODUCTOS_COMMERCE_CONTRACT_VERSION !== '0.7.0-rc.3' ||
      config.PRODUCTOS_COMMERCE_CONTRACT_BLOB !== 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a'
    ) {
      throw new Error('G6 read-only checkout requires the pinned 0.7.0-rc.3 commerce contract');
    }
    if (checkoutG6MultilineEnabled !== 'true' &&
        (!String(config.CHECKOUT_G6_SKU ?? '').trim() || !String(config.CHECKOUT_G6_PRODUCT_ID ?? '').trim())) {
      throw new Error('Single-SKU G6 checkout requires CHECKOUT_G6_SKU and CHECKOUT_G6_PRODUCT_ID');
    }
    let productosUrl: URL;
    try { productosUrl = new URL(String(config.PRODUCTOS_BASE_URL ?? '')); }
    catch { throw new Error('PRODUCTOS_BASE_URL is required for G6 read-only checkout'); }
    if (productosUrl.protocol !== 'https:' || productosUrl.username || productosUrl.password ||
        productosUrl.pathname !== '/' || productosUrl.search || productosUrl.hash) {
      throw new Error('PRODUCTOS_BASE_URL must be an HTTPS origin for G6 read-only checkout');
    }
    let g7TokenUrl: URL;
    try { g7TokenUrl = new URL(String(config.G7_TOKEN_URL ?? '')); }
    catch { throw new Error('G7_TOKEN_URL is required for G6 read-only checkout'); }
    if (g7TokenUrl.protocol !== 'https:' || g7TokenUrl.username || g7TokenUrl.password ||
        !isG7TokenPath(g7TokenUrl.pathname) || g7TokenUrl.search || g7TokenUrl.hash) {
      throw new Error('G7_TOKEN_URL must target the G7 token endpoint over HTTPS');
    }
    if (String(config.PRODUCTOS_AUTH_MODE ?? '') !== 'client-credentials' ||
        typeof config.PRODUCTOS_CLIENT_SECRET !== 'string' || config.PRODUCTOS_CLIENT_SECRET.length < 32 ||
        config.PRODUCTOS_CLIENT_SECRET.length > 1024 || /[\r\n\0]/u.test(config.PRODUCTOS_CLIENT_SECRET)) {
      throw new Error('G6 read-only checkout requires client-credentials and PRODUCTOS_CLIENT_SECRET');
    }
    const readOnlyTimeout = Number(config.PRODUCTOS_TIMEOUT_MS ?? 5000);
    if (!Number.isInteger(readOnlyTimeout) || readOnlyTimeout < 100 || readOnlyTimeout > 30000) {
      throw new Error('PRODUCTOS_TIMEOUT_MS must be between 100 and 30000 for G6 read-only checkout');
    }
  }
  const checkoutG6Flags = {
    CHECKOUT_G6_INTEGRATION_APPROVED: String(config.CHECKOUT_G6_INTEGRATION_APPROVED ?? 'false'),
    CHECKOUT_G6_PRICE_APPROVED: String(config.CHECKOUT_G6_PRICE_APPROVED ?? 'false'),
    CHECKOUT_G6_QUANTITY_APPROVED: String(config.CHECKOUT_G6_QUANTITY_APPROVED ?? 'false'),
  };
  for (const flag of ['PRODUCTOS_PROMOTIONS_INTEGRATION_APPROVED', 'PRODUCTOS_PROMOTIONS_SCOPE_APPROVED']) {
    if (!['true', 'false'].includes(String(config[flag] ?? 'false'))) throw new Error(`${flag} must be true or false`);
  }
  if (checkoutCommerceSource === 'g6-checkout') {
    if (checkoutSalesSource !== 'g5' || checkoutG6Source !== 'real') {
      throw new Error('G6 checkout requires G5 sales and real G6 price/quantity');
    }
    if (config.CATALOG_INTEGRATION_APPROVED !== 'true' ||
        config.PRODUCTOS_PROMOTIONS_INTEGRATION_APPROVED !== 'true' ||
        config.PRODUCTOS_PROMOTIONS_SCOPE_APPROVED !== 'true') {
      throw new Error('G6 checkout requires explicit promotion integration and scope approvals');
    }
  }
  if (g2ShippingQuotesApproved === 'true' && checkoutCommerceSource !== 'g6-checkout') {
    throw new Error('G2 shipping quote approval requires CHECKOUT_COMMERCE_SOURCE=g6-checkout');
  }
  if (checkoutCommerceSource === 'g6-checkout' && useMocks !== 'true') {
    if (g2ShippingQuotesApproved !== 'true') {
      throw new Error('Real G6 checkout requires explicit G2 shipping quote approval');
    }
    const g7ServiceClientId = config.G7_SERVICE_CLIENT_ID;
    const g7ServiceClientSecret = config.G7_SERVICE_CLIENT_SECRET;
    if (typeof g7ServiceClientId !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/u.test(g7ServiceClientId) ||
        typeof g7ServiceClientSecret !== 'string' || g7ServiceClientSecret.length < 32 ||
        g7ServiceClientSecret.length > 1024 || /[\r\n\0]/u.test(g7ServiceClientSecret)) {
      throw new Error('G2 shipping quotes require the existing G7 service credentials with the approved quote grant');
    }
    let dispatchUrl: URL;
    try { dispatchUrl = new URL(String(config.G2_DISPATCH_API_URL ?? '')); }
    catch { throw new Error('G2_DISPATCH_API_URL is required for real G6 shipping quotes'); }
    const localDispatch = nodeEnv !== 'production' && dispatchUrl.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(dispatchUrl.hostname);
    if ((dispatchUrl.protocol !== 'https:' && !localDispatch) || dispatchUrl.username || dispatchUrl.password ||
        dispatchUrl.pathname.replace(/\/$/u, '') !== '/api/v1' || dispatchUrl.search || dispatchUrl.hash) {
      throw new Error('G2_DISPATCH_API_URL must be an HTTPS /api/v1 base URL');
    }
  }
  if (checkoutG6Source === 'real') {
    if (useMocks === 'true' || Object.values(checkoutG6Flags).some((value) => value !== 'true')) {
      throw new Error('G6 checkout requires USE_MOCKS=false and explicit approval for pricing and quantity verification');
    }
    if (config.CHECKOUT_G6_CONTRACT_VERSION !== '0.7.0-rc.3' ||
        config.CHECKOUT_G6_CONTRACT_BLOB !== 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a') {
      throw new Error('G6 checkout requires the pinned 0.7.0-rc.3 contract');
    }
    let productosUrl: URL;
    try { productosUrl = new URL(String(config.PRODUCTOS_BASE_URL ?? '')); }
    catch { throw new Error('PRODUCTOS_BASE_URL is required for G6 checkout'); }
    const localProductos = nodeEnv !== 'production' && productosUrl.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(productosUrl.hostname);
    if ((productosUrl.protocol !== 'https:' && !localProductos) || productosUrl.username || productosUrl.password ||
        productosUrl.pathname !== '/' || productosUrl.search || productosUrl.hash) {
      throw new Error('PRODUCTOS_BASE_URL must be an HTTPS origin for G6 checkout');
    }
    let g7TokenUrl: URL;
    try { g7TokenUrl = new URL(String(config.G7_TOKEN_URL ?? '')); }
    catch { throw new Error('G7_TOKEN_URL is required for G6 checkout'); }
    const localTokenIssuer = nodeEnv !== 'production' && g7TokenUrl.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(g7TokenUrl.hostname);
    if ((g7TokenUrl.protocol !== 'https:' && !localTokenIssuer) || g7TokenUrl.username || g7TokenUrl.password ||
        !isG7TokenPath(g7TokenUrl.pathname) || g7TokenUrl.search || g7TokenUrl.hash) {
      throw new Error('G7_TOKEN_URL must target the G7 token endpoint over HTTPS');
    }
    if (String(config.WISHLIST_COMMERCE_AUTH_MODE ?? 'client-credentials') !== 'client-credentials' ||
        typeof config.PRODUCTOS_CLIENT_SECRET !== 'string' || config.PRODUCTOS_CLIENT_SECRET.length < 32 ||
        config.PRODUCTOS_CLIENT_SECRET.length > 1024 || /[\r\n\0]/u.test(config.PRODUCTOS_CLIENT_SECRET)) {
      throw new Error('G6 checkout requires private client-credentials configuration');
    }
    if (!isValidG7ApimSubscriptionKey(config.G7_APIM_SUBSCRIPTION_KEY)) {
      throw new Error('G7_APIM_SUBSCRIPTION_KEY is required for G6 checkout');
    }
    const productosTimeout = Number(config.PRODUCTOS_TIMEOUT_MS ?? 3000);
    if (!Number.isInteger(productosTimeout) || productosTimeout < 100 || productosTimeout > 5000) {
      throw new Error('PRODUCTOS_TIMEOUT_MS must be between 100 and 5000 for G6 checkout');
    }
  }
  const catalogCacheTtlMs = Number(config.CATALOG_CACHE_TTL_MS ?? 0);
  if (!Number.isInteger(catalogCacheTtlMs) || catalogCacheTtlMs < 0 || catalogCacheTtlMs > 300000 ||
      (catalogCacheTtlMs > 0 && catalogCacheTtlMs < 1000)) {
    throw new Error('CATALOG_CACHE_TTL_MS must be 0 (disabled) or an integer from 1000 to 300000');
  }
  const ordersSource = String(config.ORDERS_SOURCE ?? 'unconfigured');
  if (!['mock', 'real', 'unconfigured'].includes(ordersSource)) throw new Error('ORDERS_SOURCE must be mock, real or unconfigured');
  if (ordersSource === 'mock' && nodeEnv === 'production') throw new Error('ORDERS_SOURCE=mock is not allowed in production');
  if (ordersSource === 'real') {
    if (nodeEnv === 'test' || useMocks === 'true' || config.G5_SALES_INTEGRATION_APPROVED !== 'true' || authEnabled !== 'true') {
      throw new Error('ORDERS_SOURCE=real requires production authentication, USE_MOCKS=false and explicit G5 approval');
    }
    let salesUrl: URL;
    try { salesUrl = new URL(String(config.VENTAS_BASE_URL)); } catch { throw new Error('VENTAS_BASE_URL is required for real orders'); }
    if (salesUrl.protocol !== 'https:' || salesUrl.username || salesUrl.password || salesUrl.pathname !== '/' || salesUrl.search || salesUrl.hash) {
      throw new Error('VENTAS_BASE_URL must be an HTTPS origin without credentials or path');
    }
  }
  const reorderEnabled = String(config.REORDER_ENABLED ?? 'false').toLowerCase();
  const reorderSource = String(config.REORDER_SOURCE ?? 'mock');
  const reorderG6Flags = {
    REORDER_G6_INTEGRATION_APPROVED: String(config.REORDER_G6_INTEGRATION_APPROVED ?? 'false'),
    REORDER_G6_PRICE_APPROVED: String(config.REORDER_G6_PRICE_APPROVED ?? 'false'),
    REORDER_G6_QUANTITY_APPROVED: String(config.REORDER_G6_QUANTITY_APPROVED ?? 'false'),
  };
  if (!['true', 'false'].includes(reorderEnabled)) throw new Error('REORDER_ENABLED must be true or false');
  if (!['mock', 'g6'].includes(reorderSource)) throw new Error('REORDER_SOURCE must be mock or g6');
  if (Object.values(reorderG6Flags).some((value) => !['true', 'false'].includes(value))) {
    throw new Error('REORDER_G6 approval flags must be true or false');
  }
  if (reorderSource === 'mock') {
    if (Object.values(reorderG6Flags).some((value) => value === 'true')) {
      throw new Error('REORDER_G6 approvals require REORDER_SOURCE=g6');
    }
    if (reorderEnabled === 'true' && (nodeEnv !== 'test' || ordersSource !== 'mock')) {
      throw new Error('REORDER_SOURCE=mock is only enabled for tests with ORDERS_SOURCE=mock');
    }
  } else {
    if (nodeEnv === 'test' || reorderEnabled !== 'true' || ordersSource !== 'real' || useMocks === 'true' ||
        authEnabled !== 'true' || g5Approved !== 'true' || Object.values(reorderG6Flags).some((value) => value !== 'true')) {
      throw new Error('G6 reorder requires real G5 orders/auth, USE_MOCKS=false, REORDER_ENABLED and separate F-031 approvals');
    }
    if (config.REORDER_G6_CONTRACT_VERSION !== '0.7.0-rc.3' ||
        config.REORDER_G6_CONTRACT_BLOB !== 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a') {
      throw new Error('G6 reorder requires the pinned 0.7.0-rc.3 commerce contract');
    }
    if (String(config.WISHLIST_COMMERCE_AUTH_MODE ?? 'client-credentials') !== 'client-credentials' ||
        typeof config.PRODUCTOS_CLIENT_SECRET !== 'string' || config.PRODUCTOS_CLIENT_SECRET.length < 32 ||
        config.PRODUCTOS_CLIENT_SECRET.length > 1024 || /[\r\n\0]/u.test(config.PRODUCTOS_CLIENT_SECRET)) {
      throw new Error('G6 reorder requires a dedicated G7 client-credentials grant');
    }
    let productosUrl: URL;
    try { productosUrl = new URL(String(config.PRODUCTOS_BASE_URL ?? '')); }
    catch { throw new Error('PRODUCTOS_BASE_URL is required for G6 reorder'); }
    if (productosUrl.protocol !== 'https:' || productosUrl.username || productosUrl.password ||
        productosUrl.pathname !== '/' || productosUrl.search || productosUrl.hash) {
      throw new Error('PRODUCTOS_BASE_URL must be an HTTPS origin for G6 reorder');
    }
    let tokenUrl: URL;
    try { tokenUrl = new URL(String(config.G7_TOKEN_URL ?? '')); }
    catch { throw new Error('G7_TOKEN_URL is required for G6 reorder'); }
    if (tokenUrl.protocol !== 'https:' || tokenUrl.username || tokenUrl.password ||
        !isG7TokenPath(tokenUrl.pathname) || tokenUrl.search || tokenUrl.hash) {
      throw new Error('G7_TOKEN_URL must target G7 client-credentials over HTTPS');
    }
    const reorderG6Timeout = Number(config.PRODUCTOS_TIMEOUT_MS ?? 3000);
    if (!Number.isInteger(reorderG6Timeout) || reorderG6Timeout < 100 || reorderG6Timeout > 5000) {
      throw new Error('PRODUCTOS_TIMEOUT_MS must be between 100 and 5000 for G6 reorder');
    }
  }
  const ordersTrackingSource = String(config.ORDERS_TRACKING_SOURCE ?? 'g5-inbox');
  const g2TrackingApproved = String(config.G2_TRACKING_INTEGRATION_APPROVED ?? 'false');
  const g2TrackingTimeoutMs = Number(config.G2_TRACKING_TIMEOUT_MS ?? 5000);
  if (!['g5-inbox', 'g2'].includes(ordersTrackingSource)) throw new Error('ORDERS_TRACKING_SOURCE must be g5-inbox or g2');
  if (!['true', 'false'].includes(g2TrackingApproved)) throw new Error('G2_TRACKING_INTEGRATION_APPROVED must be true or false');
  if (!Number.isInteger(g2TrackingTimeoutMs) || g2TrackingTimeoutMs < 100 || g2TrackingTimeoutMs > 30_000) {
    throw new Error('G2_TRACKING_TIMEOUT_MS must be an integer between 100 and 30000');
  }
  if (ordersTrackingSource === 'g2') {
    if (g2TrackingApproved !== 'true' || ordersSource !== 'real' || useMocks === 'true' || authEnabled !== 'true' || nodeEnv === 'test') {
      throw new Error('G2 tracking requires ORDERS_SOURCE=real, AUTH_ENABLED=true, USE_MOCKS=false and explicit G2 approval');
    }
    const clientId = config.G7_DISPATCH_CLIENT_ID;
    const clientSecret = config.G7_DISPATCH_CLIENT_SECRET;
    if (typeof clientId !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/u.test(clientId) ||
        typeof clientSecret !== 'string' || clientSecret.length < 32 || clientSecret.length > 1024 || /[\r\n\0]/u.test(clientSecret)) {
      throw new Error('G2 tracking requires dedicated G7 dispatch client credentials from the private secret manager');
    }
    let dispatchUrl: URL;
    try { dispatchUrl = new URL(String(config.G2_DISPATCH_API_URL ?? '')); }
    catch { throw new Error('G2_DISPATCH_API_URL is required for G2 tracking'); }
    const localDispatch = nodeEnv !== 'production' && dispatchUrl.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(dispatchUrl.hostname);
    if ((dispatchUrl.protocol !== 'https:' && !localDispatch) || dispatchUrl.username || dispatchUrl.password ||
        dispatchUrl.pathname.replace(/\/$/u, '') !== '/api/v1' || dispatchUrl.search || dispatchUrl.hash) {
      throw new Error('G2_DISPATCH_API_URL must be an HTTPS /api/v1 base URL');
    }
  } else if (g2TrackingApproved === 'true') {
    throw new Error('G2 tracking approval requires ORDERS_TRACKING_SOURCE=g2');
  }
  return {
    ...config, PORT: port, H3_SANDBOX_ENABLED: sandbox, CORS_ORIGINS: origins, AUTH_ENABLED: authEnabled,
    QA_DIAGNOSTIC_LOGS_ENABLED: String(config.QA_DIAGNOSTIC_LOGS_ENABLED ?? 'false') === 'true',
    NODE_ENV: nodeEnv, USE_MOCKS: useMocks === 'true', HTTP_TIMEOUT_MS: httpTimeoutMs, ...salesTimeouts,
    SECURITY_EVENTS_ENABLED: securityEventsEnabled === 'true',
    SECURITY_EVENTS_PREFETCH: securityEventsPrefetch,
    SECURITY_EVENTS_MAX_RETRIES: securityEventsMaxRetries,
    SECURITY_EVENTS_BACKOFF_BASE_MS: securityEventsBackoffBaseMs,
    SECURITY_EVENTS_BACKOFF_MAX_MS: securityEventsBackoffMaxMs,
    CHECKOUT_SALES_SOURCE: checkoutSalesSource, G5_SALES_INTEGRATION_APPROVED: g5Approved,
    CHECKOUT_G6_SOURCE: checkoutG6Source, CHECKOUT_COMMERCE_SOURCE: checkoutCommerceSource,
    CHECKOUT_G6_READONLY_APPROVED: checkoutG6ReadOnlyApproved, ...checkoutG6Flags,
    CHECKOUT_G6_MULTILINE_ENABLED: checkoutG6MultilineEnabled,
    G5_CONTRACT_PRODUCT_FALLBACK_ENABLED: g5ProductFallback,
    ORDERS_SOURCE: ordersSource,
    REORDER_ENABLED: reorderEnabled === 'true',
    REORDER_SOURCE: reorderSource,
    ...reorderG6Flags,
    ORDERS_TRACKING_SOURCE: ordersTrackingSource,
    G2_TRACKING_INTEGRATION_APPROVED: g2TrackingApproved,
    G2_TRACKING_TIMEOUT_MS: g2TrackingTimeoutMs,
    G2_SHIPPING_QUOTES_INTEGRATION_APPROVED: g2ShippingQuotesApproved,
    G2_SHIPPING_QUOTES_TIMEOUT_MS: g2ShippingQuotesTimeoutMs,
    CATALOG_CACHE_TTL_MS: catalogCacheTtlMs,
    AUTH_ISSUER: config.AUTH_ISSUER ?? (authEnabled === 'true' ? `${String(config.G7_API_URL).replace(/\/$/, '')}/auth` : nodeEnv === 'production' ? '' : 'http://127.0.0.1:4010'),
    AUTH_JWKS_URL: config.AUTH_JWKS_URL ?? (authEnabled === 'true' ? `${String(config.G7_API_URL).replace(/\/$/, '')}/auth/.well-known/jwks.json` : nodeEnv === 'production' ? '' : 'http://127.0.0.1:4010/jwks'),
  };
}
