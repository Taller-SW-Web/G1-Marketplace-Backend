import 'reflect-metadata';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { validateTestDatabase } from './test-database';
import { configureApp } from '../src/http/configure-app';
import { OrdersModule } from '../src/orders/orders.module';
import { OrdersService } from '../src/orders/orders.service';
import { REORDER_COMMERCE_PROVIDER } from '../src/orders/reorder.types';
import { AuthGuard } from '../src/security/auth.guard';
import { PrismaService } from '../src/prisma/prisma.service';

const customerA = '11111111-1111-4111-8111-111111111111';
const customerB = '22222222-2222-4222-8222-222222222222';
const sessionA = 'a'.repeat(43);
const sessionB = 'b'.repeat(43);
const orderA = 'PED-F031-CONTRACT-001';
const orderB = 'PED-F031-CONTRACT-002';
const testSku = 'F031-CONTRACT-SKU';
const customers = [customerA, customerB];

async function clearFixtureData(prisma: PrismaService): Promise<void> {
  await prisma.cartReorderOperation.deleteMany({ where: { customerId: { in: customers } } });
  await prisma.cartItem.deleteMany({ where: { cart: { customerId: { in: customers } } } });
  await prisma.cart.deleteMany({ where: { customerId: { in: customers } } });
}

async function start(): Promise<void> {
  if (process.env.NODE_ENV !== 'test' || process.env.F031_REORDER_CONTRACT_TEST_SERVER !== 'true'
    || process.env.H3_ALLOW_TEST_DATABASE_WRITES !== 'true') {
    throw new Error('This synthetic server can run only as an explicitly enabled test process');
  }
  const testDatabaseUrl = validateTestDatabase({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL });
  if (process.env.DATABASE_URL !== testDatabaseUrl) {
    throw new Error('DATABASE_URL must point to the isolated TEST_DATABASE_URL');
  }
  const port = Number(process.env.PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid test port');

  const testOrders = {
    async getOrderForReorder(customerId: string, orderId: string) {
      const owner = orderId === orderA || orderId === orderB ? customerA : undefined;
      if (!owner || owner !== customerId) {
        throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
      }
      return {
        orderId,
        state: 'PAGADO',
        total: { amount: 25, currency: 'PEN' },
        createdAt: '2026-12-01T12:00:00.000Z',
        lines: [{ sku: testSku, description: 'synthetic F-031 contract fixture', quantity: 1 }],
      };
    },
  };
  const testCommerce = {
    async checkSku() {
      return { status: 'AVAILABLE' as const, maxAdditionalQuantity: 10,
        quote: { amount: 25, currency: 'PEN', version: 1 } };
    },
  };
  const testGuard = {
    canActivate(context: { switchToHttp(): { getRequest(): { headers: Record<string, string>; user?: { sub: string } } } }) {
      const request = context.switchToHttp().getRequest();
      const cookie = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
        .find((part) => part.startsWith('g1_session=') || part.startsWith('__Host-g1_session='));
      const value = cookie?.slice(cookie.indexOf('=') + 1);
      const sub = value === sessionA ? customerA : value === sessionB ? customerB : undefined;
      if (!sub) throw new UnauthorizedException({ error: { code: 'UNAUTHENTICATED' } });

      // This test-only adapter models the approved identity boundary. It does not
      // assert that a deployed opaque G1 session is exchanged for a Marketplace JWT.
      request.user = { sub };
      request.headers.authorization = `Bearer synthetic-f031-${sub === customerA ? 'a' : 'b'}`;
      return true;
    },
  };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      ignoreEnvVars: true,
      load: [() => ({ NODE_ENV: 'test', ORDERS_SOURCE: 'mock', REORDER_SOURCE: 'mock',
        REORDER_ENABLED: true, CORS_ORIGINS: [] })],
    }), OrdersModule],
  })
    .overrideGuard(AuthGuard).useValue(testGuard)
    .overrideProvider(OrdersService).useValue(testOrders)
    .overrideProvider(REORDER_COMMERCE_PROVIDER).useValue(testCommerce)
    .compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  await prisma.$connect();
  await clearFixtureData(prisma);
  await app.listen(port, '127.0.0.1');
  console.log(`F-031 synthetic contract API listening on http://127.0.0.1:${port}`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try { await clearFixtureData(prisma); } finally { await app.close(); }
  };
  process.once('SIGINT', () => { void stop().finally(() => process.exit(0)); });
  process.once('SIGTERM', () => { void stop().finally(() => process.exit(0)); });
}

void start().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
