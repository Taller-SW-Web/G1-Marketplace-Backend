import { Module } from '@nestjs/common';
import { CsatModule } from './csat/csat.module';
import { ConfigModule } from '@nestjs/config';
import { CheckoutModule } from './checkout/checkout.module';
import { HealthModule } from './health/health.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { validateEnvironment as validateH3Environment } from './config/environment';
import { AuthModule } from './auth/auth.module';
import { CartModule } from './cart/cart.module';
import { CatalogModule } from './catalog/catalog.module';
import { ProductCommerceModule } from './catalog/product-commerce.module';
import { ProductDetailModule } from './catalog/product-detail.module';
import { DocsModule } from './docs/docs.module';
import { WishlistModule } from './wishlist/wishlist.module';
import { ShipmentWebhookModule } from './webhooks/ventas/shipment-webhook.module';
import { SecurityEventsModule } from './security-events/security-events.module';
import { ObservabilityModule } from './observability/observability.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateH3Environment,
    }),
    PrismaModule,
    HealthModule,
    ObservabilityModule,
    WishlistModule,
    CsatModule,
    AuthModule,
    OrdersModule,
    CartModule,
    CatalogModule,
    ProductDetailModule,
    ProductCommerceModule,
    CheckoutModule,
    DocsModule,
    ShipmentWebhookModule,
    SecurityEventsModule,
  ],
})
export class AppModule {}
