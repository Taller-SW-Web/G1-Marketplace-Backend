import { HttpModule } from '@nestjs/axios';
import { Module, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ORDERS_PROVIDER } from './orders.types';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { MockOrdersProvider } from './providers/mock-orders.provider';
import { G5OrdersProvider } from './providers/g5-orders.provider';
import { G6CheckoutProvider } from '../checkout/external/g6-checkout.provider';
import { G6ReorderCommerceProvider } from './providers/g6-reorder-commerce.provider';
import { G2TrackingProvider } from './providers/g2-tracking.provider';
import { G7DispatchTokenProvider } from './providers/g7-dispatch-token.provider';
import { AuthGuard } from '../security/auth.guard';
import { G7IntegrationModule } from '../auth/g7-integration.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CartModule } from '../cart/cart.module';
import { ReorderService } from './reorder.service';
import { MockReorderCommerceProvider } from './providers/mock-reorder-commerce.provider';
import { REORDER_COMMERCE_PROVIDER } from './reorder.types';
import { OrderLineProductsService } from './order-line-products.service';
import { ReturnsController } from './returns/returns.controller';
import { PostventaReturnsGateway } from './returns/returns.gateway';
import { ReturnsService } from './returns/returns.service';
import { ReturnsGateway } from './returns/returns.types';

@Module({
  imports: [G7IntegrationModule, HttpModule, PrismaModule, CartModule],
  controllers: [OrdersController, ReturnsController],
  providers: [
    OrdersService,
    OrderLineProductsService,
    ReturnsService,
    { provide: ReturnsGateway, useClass: PostventaReturnsGateway },
    ReorderService,
    MockReorderCommerceProvider,
    MockOrdersProvider,
    G5OrdersProvider,
    G6CheckoutProvider,
    G6ReorderCommerceProvider,
    G7DispatchTokenProvider,
    G2TrackingProvider,
    AuthGuard,
    {
      provide: REORDER_COMMERCE_PROVIDER,
      inject: [ConfigService, MockReorderCommerceProvider, G6ReorderCommerceProvider],
      useFactory: (config: ConfigService, mockProvider: MockReorderCommerceProvider, g6Provider: G6ReorderCommerceProvider) => {
        const source = config.get<string>('REORDER_SOURCE', 'mock');
        if (source === 'mock') return mockProvider;
        if (source === 'g6') return g6Provider;
        return {
          checkSku: async () => {
            throw new ServiceUnavailableException({ error: { code: 'REORDER_UNAVAILABLE' } });
          },
        };
      },
    },
    {
      provide: ORDERS_PROVIDER,
      inject: [ConfigService, MockOrdersProvider, G5OrdersProvider],
      useFactory: (
        config: ConfigService,
        mockProvider: MockOrdersProvider,
        realProvider: G5OrdersProvider,
      ) => {
        const source = config.get<string>('ORDERS_SOURCE', 'unconfigured');
        const environment = config.get<string>('NODE_ENV', 'development');
        if (source === 'mock' && environment !== 'production') {
          return mockProvider;
        }
        if (source === 'real' && environment !== 'test' && config.get<string>('G5_SALES_INTEGRATION_APPROVED') === 'true' &&
            config.get<boolean>('USE_MOCKS', false) === false) return realProvider;

        return {
          listForCustomer: async () => {
            throw new ServiceUnavailableException({
              error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' },
            });
          },
          getForCustomer: async () => {
            throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
          },
        };
      },
    },
  ],
})
export class OrdersModule {}
