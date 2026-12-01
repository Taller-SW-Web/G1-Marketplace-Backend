import {
  Controller,
  Get,
  Header,
  Headers,
  Query,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { httpMetricsRegistry } from './http-metrics.registry';

interface MetricsResponse {
  setHeader(name: string, value: string): unknown;
  send(body: unknown): unknown;
}

function safeTokenMatch(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

@Controller()
export class MetricsController {
  constructor(private readonly config: ConfigService) {}

  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  getMetrics(
    @Headers('x-metrics-token') metricsToken: string | undefined,
    @Query('format') format: string | undefined,
    @Headers('accept') accept: string | undefined,
    @Res() response: MetricsResponse,
  ): void {
    const expectedToken = this.config.get<string>('METRICS_API_KEY')?.trim();
    if (!expectedToken) {
      throw new ServiceUnavailableException({
        code: 'METRICS_AUTH_NOT_CONFIGURED',
        message: 'El acceso a /metrics requiere configurar METRICS_API_KEY en el entorno.',
      });
    }
    if (!safeTokenMatch(metricsToken?.trim(), expectedToken)) {
      throw new UnauthorizedException({
        code: 'METRICS_UNAUTHORIZED',
        message: 'Token X-Metrics-Token ausente o inválido.',
      });
    }

    const wantsPrometheus =
      format?.toLowerCase() === 'prometheus' ||
      (typeof accept === 'string' && accept.includes('text/plain') && !accept.includes('application/json'));

    if (wantsPrometheus) {
      response.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      response.send(httpMetricsRegistry.toPrometheusText());
      return;
    }

    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.send(httpMetricsRegistry.snapshot());
  }
}
