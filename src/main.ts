import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './http/configure-app';
import { captureExceptionToSentry } from './observability/sentry-reporter';

process.on('unhandledRejection', (reason) => {
  void captureExceptionToSentry(reason, { route: 'process.unhandledRejection' });
});

process.on('uncaughtExceptionMonitor', (error) => {
  void captureExceptionToSentry(error, { route: 'process.uncaughtException' });
});

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  configureApp(app);
  app.enableShutdownHooks();

  const port = config.get<number>('PORT', 10000);
  await app.listen(port, '0.0.0.0');
  console.log(`Marketplace NestJS API listening on port ${port}`);
}

void bootstrap();
